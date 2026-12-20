import Foundation
import HealthKit

@MainActor
@Observable
final class HealthStore {
    var summary = "Apple Health is not connected yet."
    var workouts: [HealthWorkout] = []
    var recovery: RecoveryScore?
    var connected = UserDefaults.standard.bool(forKey: "apple-health-connected")

    private let store = HKHealthStore()

    func requestAccess() async {
        guard HKHealthStore.isHealthDataAvailable() else {
            summary = "Apple Health is not available on this device."
            return
        }
        do {
            try await store.requestAuthorization(toShare: [], read: readTypes)
            if healthAccessDenied() {
                connected = false
                UserDefaults.standard.set(false, forKey: "apple-health-connected")
                workouts = []
                recovery = nil
                summary = "Apple Health permission was not granted."
                return
            }
            connected = true
            UserDefaults.standard.set(true, forKey: "apple-health-connected")
            await refreshRecentWorkouts()
            await refreshRecovery()
        } catch {
            connected = false
            UserDefaults.standard.set(false, forKey: "apple-health-connected")
            summary = error.localizedDescription
        }
    }

    func refreshIfConnected() async {
        guard connected else {
            recovery = nil
            return
        }
        await refreshRecentWorkouts()
        await refreshRecovery()
    }

    func refreshRecentWorkouts() async {
        guard HKHealthStore.isHealthDataAvailable() else { return }
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
        let samples: [HKWorkout] = await withCheckedContinuation { continuation in
            let query = HKSampleQuery(
                sampleType: .workoutType(),
                predicate: nil,
                limit: 20,
                sortDescriptors: [sort]
            ) { _, results, _ in
                continuation.resume(returning: (results as? [HKWorkout]) ?? [])
            }
            store.execute(query)
        }
        workouts = samples.map { workout in
            HealthWorkout(
                id: workout.uuid.uuidString,
                name: workout.workoutActivityType.name,
                start: workout.startDate,
                minutes: Int((workout.duration / 60).rounded()),
                kilometers: workout.totalDistance?.doubleValue(for: .meterUnit(with: .kilo))
            )
        }
        summary = workouts.isEmpty
            ? "No Health workouts yet, or permission was not granted."
            : "\(workouts.count) recent Health workouts."
    }

    func refreshRecovery() async {
        guard HKHealthStore.isHealthDataAvailable() else {
            recovery = nil
            return
        }
        let calendar = Calendar.current
        let now = Date()
        let startOfToday = calendar.startOfDay(for: now)
        let sleepStart = calendar.date(byAdding: .hour, value: -6, to: startOfToday) ?? startOfToday
        let sleepEnd = calendar.date(byAdding: .hour, value: 12, to: startOfToday) ?? now
        let baselineStart = calendar.date(byAdding: .day, value: -14, to: startOfToday) ?? startOfToday

        async let sleepHours = overnightSleepHours(from: sleepStart, to: sleepEnd)
        async let hrvTonight = averageQuantity(.heartRateVariabilitySDNN, unit: .secondUnit(with: .milli), from: sleepStart, to: now)
        async let hrvBaseline = averageQuantity(.heartRateVariabilitySDNN, unit: .secondUnit(with: .milli), from: baselineStart, to: sleepStart)
        async let resting = latestQuantity(.restingHeartRate, unit: HKUnit.count().unitDivided(by: .minute()), from: baselineStart, to: now)
        async let restingBaseline = averageQuantity(.restingHeartRate, unit: HKUnit.count().unitDivided(by: .minute()), from: baselineStart, to: startOfToday)

        recovery = RecoveryScore.make(
            sleepHours: await sleepHours,
            hrv: await hrvTonight,
            hrvBaseline: await hrvBaseline,
            restingHr: await resting,
            restingBaseline: await restingBaseline
        )
    }

    private func healthAccessDenied() -> Bool {
        let statuses = readTypes.map { store.authorizationStatus(for: $0) }
        if statuses.contains(.sharingDenied) && !statuses.contains(.sharingAuthorized) {
            return true
        }
        return store.authorizationStatus(for: HKObjectType.workoutType()) == .sharingDenied
    }

    private var readTypes: Set<HKSampleType> {
        var types: Set<HKSampleType> = [HKObjectType.workoutType()]
        if let sleep = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
            types.insert(sleep)
        }
        for identifier: HKQuantityTypeIdentifier in [.heartRateVariabilitySDNN, .restingHeartRate] {
            if let type = HKObjectType.quantityType(forIdentifier: identifier) {
                types.insert(type)
            }
        }
        return types
    }

    private func overnightSleepHours(from start: Date, to end: Date) async -> Double? {
        guard let sleepType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        let samples: [HKCategorySample] = await withCheckedContinuation { continuation in
            let query = HKSampleQuery(sampleType: sleepType, predicate: predicate, limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, results, _ in
                continuation.resume(returning: (results as? [HKCategorySample]) ?? [])
            }
            store.execute(query)
        }
        let asleep: Set<Int> = [
            HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue,
            HKCategoryValueSleepAnalysis.asleepCore.rawValue,
            HKCategoryValueSleepAnalysis.asleepDeep.rawValue,
            HKCategoryValueSleepAnalysis.asleepREM.rawValue,
        ]
        let intervals = samples
            .filter { asleep.contains($0.value) }
            .map { (max($0.startDate, start), min($0.endDate, end)) }
            .filter { $0.1 > $0.0 }
            .sorted { $0.0 < $1.0 }
        guard !intervals.isEmpty else { return nil }
        var merged: [(Date, Date)] = []
        for interval in intervals {
            if let last = merged.last, interval.0 <= last.1 {
                merged[merged.count - 1].1 = max(last.1, interval.1)
            } else {
                merged.append(interval)
            }
        }
        let seconds = merged.reduce(0.0) { $0 + $1.1.timeIntervalSince($1.0) }
        return seconds > 0 ? seconds / 3600 : nil
    }

    private func averageQuantity(_ identifier: HKQuantityTypeIdentifier, unit: HKUnit, from start: Date, to end: Date) async -> Double? {
        guard let type = HKObjectType.quantityType(forIdentifier: identifier) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(quantityType: type, quantitySamplePredicate: predicate, options: .discreteAverage) { _, stats, _ in
                continuation.resume(returning: stats?.averageQuantity()?.doubleValue(for: unit))
            }
            store.execute(query)
        }
    }

    private func latestQuantity(_ identifier: HKQuantityTypeIdentifier, unit: HKUnit, from start: Date, to end: Date) async -> Double? {
        guard let type = HKObjectType.quantityType(forIdentifier: identifier) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
        return await withCheckedContinuation { continuation in
            let query = HKSampleQuery(sampleType: type, predicate: predicate, limit: 1, sortDescriptors: [sort]) { _, results, _ in
                let sample = (results as? [HKQuantitySample])?.first
                continuation.resume(returning: sample?.quantity.doubleValue(for: unit))
            }
            store.execute(query)
        }
    }
}

struct HealthWorkout: Identifiable, Hashable {
    var id: String
    var name: String
    var start: Date
    var minutes: Int
    var kilometers: Double?
}

struct RecoveryScore: Hashable {
    var score: Int
    var band: String
    var sleepText: String?
    var hrvText: String?
    var restingText: String?
    var source: String

    var dayLabel: String {
        switch band {
        case "green": return "Green day"
        case "amber": return "Amber day"
        default: return "Red day"
        }
    }

    var actionLabel: String {
        switch band {
        case "green": return "Go"
        case "amber": return "Caution"
        default: return "Ease"
        }
    }

    static func band(for score: Int) -> String {
        if score >= 80 { return "green" }
        if score >= 60 { return "amber" }
        return "red"
    }

    static func make(
        sleepHours: Double?,
        hrv: Double?,
        hrvBaseline: Double?,
        restingHr: Double?,
        restingBaseline: Double?
    ) -> RecoveryScore? {
        var parts: [(score: Double, weight: Double)] = []
        var sleepText: String?
        var hrvText: String?
        var restingText: String?

        if let sleepHours, sleepHours > 0 {
            let score = max(0, min(100, (sleepHours / 8) * 100))
            sleepText = String(format: "%.1f h", sleepHours)
            parts.append((score, 0.34))
        }
        if let hrv, hrv > 0 {
            var score = 85.0
            if let hrvBaseline, hrvBaseline > 0 {
                if hrv < hrvBaseline {
                    score = max(20, 100 * (hrv / hrvBaseline))
                } else {
                    score = 100
                }
            }
            hrvText = "\(Int(hrv.rounded())) ms"
            parts.append((score, 0.30))
        }
        if let restingHr, restingHr > 0 {
            var score = 80.0
            if let restingBaseline, restingBaseline > 0 {
                let delta = restingHr - restingBaseline
                score = max(20, min(100, 100 - max(0, delta) * 8))
            }
            restingText = "\(Int(restingHr.rounded())) bpm"
            parts.append((score, 0.24))
        }
        guard !parts.isEmpty else { return nil }
        let weight = parts.reduce(0) { $0 + $1.weight }
        let score = Int((parts.reduce(0) { $0 + $1.score * $1.weight } / weight).rounded())
        return RecoveryScore(
            score: score,
            band: band(for: score),
            sleepText: sleepText,
            hrvText: hrvText,
            restingText: restingText,
            source: "Apple Health"
        )
    }

    static func fromGarmin(_ day: WellnessDay) -> RecoveryScore? {
        var parts: [(score: Double, weight: Double)] = []
        var sleepText: String?
        if let sleep = day.sleepScore, sleep > 0 {
            sleepText = "\(sleep)"
            parts.append((Double(sleep), 0.34))
        } else if let seconds = day.sleepSec, seconds > 0 {
            let hours = Double(seconds) / 3600
            let score = max(0, min(100, (hours / 8) * 100))
            sleepText = String(format: "%.1f h", hours)
            parts.append((score, 0.34))
        }
        if let hrv = day.hrvNight, hrv > 0 {
            var score = 85.0
            if let low = day.hrvLow, let high = day.hrvHigh, low > 0, high > low {
                if hrv < low { score = max(20, 100 * (hrv / low)) }
                else if hrv > high { score = 88 }
                else { score = 100 }
            }
            parts.append((score, 0.30))
        }
        if let battery = day.batteryMorning ?? day.batteryLatest, (0...100).contains(battery) {
            parts.append((Double(battery), 0.24))
        }
        if let stress = day.stressAvg, (0...100).contains(stress) {
            parts.append((Double(100 - stress), 0.12))
        }
        guard !parts.isEmpty else { return nil }
        let weight = parts.reduce(0) { $0 + $1.weight }
        let score = Int((parts.reduce(0) { $0 + $1.score * $1.weight } / weight).rounded())
        return RecoveryScore(
            score: score,
            band: band(for: score),
            sleepText: sleepText,
            hrvText: day.hrvNight.map { "\(Int($0.rounded())) ms" },
            restingText: day.restingHr.map { "\($0) bpm" },
            source: "Garmin"
        )
    }
}

private extension HKWorkoutActivityType {
    var name: String {
        switch self {
        case .running: return "Run"
        case .cycling: return "Ride"
        case .swimming: return "Swim"
        case .walking: return "Walk"
        case .traditionalStrengthTraining: return "Strength"
        default: return "Workout"
        }
    }
}
