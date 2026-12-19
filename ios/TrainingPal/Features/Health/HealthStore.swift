import Foundation
import HealthKit

@MainActor
@Observable
final class HealthStore {
    var summary = "Apple Health is not connected yet."
    var workouts: [HealthWorkout] = []

    private let store = HKHealthStore()

    func requestAccess() async {
        guard HKHealthStore.isHealthDataAvailable() else {
            summary = "Apple Health is not available on this device."
            return
        }
        let types: Set<HKSampleType> = [HKObjectType.workoutType()]
        do {
            try await store.requestAuthorization(toShare: [], read: types)
            await refreshRecentWorkouts()
        } catch {
            summary = error.localizedDescription
        }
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
}

struct HealthWorkout: Identifiable, Hashable {
    var id: String
    var name: String
    var start: Date
    var minutes: Int
    var kilometers: Double?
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
