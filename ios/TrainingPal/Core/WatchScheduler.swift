import Foundation
import HealthKit
import WorkoutKit

enum WatchScheduler {
    static func schedule(day: PlanDay, on date: Date) async throws {
        guard !day.isRest else {
            throw AppError.message("Rest days are not sent to Apple Watch.")
        }
        guard WorkoutScheduler.isSupported else {
            throw AppError.message("This device cannot schedule workouts to Apple Watch.")
        }
        let state = await WorkoutScheduler.shared.authorizationState
        if state != .authorized {
            let next = await WorkoutScheduler.shared.requestAuthorization()
            if next != .authorized {
                throw AppError.message("Allow Workout scheduling to send this session to Apple Watch.")
            }
        }
        let workout = makeWorkout(day)
        let plan = WorkoutPlan(.custom(workout))
        let components = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        await WorkoutScheduler.shared.schedule(plan, at: components)
    }

    private static func makeWorkout(_ day: PlanDay) -> CustomWorkout {
        let activity = activityType(day)
        let location: HKWorkoutSessionLocationType = day.kind == "swim" ? .indoor : .outdoor
        let goal: WorkoutGoal
        if let km = day.km, km > 0, day.kind != "strength" {
            if day.kind == "swim" {
                goal = .distance(km * 1000, .meters)
            } else {
                goal = .distance(km, .kilometers)
            }
        } else if let hours = day.hours, hours > 0 {
            goal = .time(hours * 3600, .seconds)
        } else {
            goal = .open
        }
        let step = WorkoutStep(goal: goal)
        let block = IntervalBlock(steps: [IntervalStep(.work, step: step)], iterations: 1)
        return CustomWorkout(
            activity: activity,
            location: location,
            displayName: day.label.isEmpty ? day.kind.capitalized : day.label,
            warmup: nil,
            blocks: [block],
            cooldown: nil
        )
    }

    private static func activityType(_ day: PlanDay) -> HKWorkoutActivityType {
        switch day.kind {
        case "swim", "walkswim": return .swimming
        case "bike", "ebike": return .cycling
        case "walk", "walkrun": return .walking
        case "ski": return .crossCountrySkiing
        case "strength": return .traditionalStrengthTraining
        default: return .running
        }
    }
}
