import Charts
import SwiftUI

struct ProgressDashboard: View {
    @Environment(TrainingStore.self) private var training

    var body: some View {
        List {
            Section("This block") {
                if let plan = training.plan, let start = plan.startDate {
                    Text("Started \(String(start.prefix(10)))")
                    if let event = plan.eventDate {
                        Text("Goal \(String(event.prefix(10)))")
                    }
                } else {
                    Text("Create a plan to see progress against it.")
                        .foregroundStyle(.secondary)
                }
            }
            Section("Logged distance") {
                Chart(weeklyPoints) { point in
                    BarMark(
                        x: .value("Week", point.label),
                        y: .value("Km", point.km)
                    )
                }
                .frame(height: 180)
            }
            Section("Coach report") {
                if let report = training.progressReport, !report.isEmpty {
                    Text(report)
                } else {
                    Text("Ask the coach for a progress report.")
                        .foregroundStyle(.secondary)
                }
                Button("Get progress report") {
                    Task { await training.requestProgressReport() }
                }
                .disabled(training.coachBusy || training.plan == nil)
            }
            if let error = training.errorMessage {
                Text(error).foregroundStyle(.red)
            }
        }
        .tpScreen()
        .navigationTitle("Progress")
    }

    private var weeklyPoints: [WeekPoint] {
        let calendar = Calendar(identifier: .gregorian)
        var buckets: [String: Double] = [:]
        for activity in training.activities {
            let raw = String(activity.startedAt.prefix(10))
            guard let date = PlanCalendar.dayFormatter.date(from: raw) else { continue }
            let weekStart = calendar.dateInterval(of: .weekOfYear, for: date)?.start ?? date
            let key = PlanCalendar.dayFormatter.string(from: weekStart)
            let type = (activity.activityType ?? "").lowercased()
            let km: Double
            if type.contains("swim") {
                km = (activity.distance ?? 0) / 1000
            } else {
                km = activity.distance ?? 0
            }
            buckets[key, default: 0] += km
        }
        return buckets.keys.sorted().suffix(8).map { WeekPoint(label: String($0.suffix(5)), km: buckets[$0] ?? 0) }
    }
}

private struct WeekPoint: Identifiable {
    var label: String
    var km: Double
    var id: String { label }
}

struct RecapView: View {
    @Environment(TrainingStore.self) private var training

    var body: some View {
        let summary = recapText
        List {
            Section("This month") {
                Text(summary)
            }
            ShareLink(item: summary) {
                Label("Share recap", systemImage: "square.and.arrow.up")
            }
        }
        .tpScreen()
        .navigationTitle("Recap")
    }

    private var recapText: String {
        let month = PlanCalendar.todayYMD().prefix(7)
        let rows = training.activities.filter { $0.startedAt.hasPrefix(month) }
        let km = rows.reduce(0.0) { sum, activity in
            let type = (activity.activityType ?? "").lowercased()
            if type.contains("swim") { return sum + (activity.distance ?? 0) / 1000 }
            return sum + (activity.distance ?? 0)
        }
        let name = training.profile?.username ?? "Athlete"
        return "\(name) · \(month)\n\(rows.count) sessions · \(String(format: "%.1f", km)) km logged in Training Pal."
    }
}
