import SwiftUI

struct PlanView: View {
    @Environment(TrainingStore.self) private var training

    var body: some View {
        NavigationStack {
            Group {
                if let plan = training.plan {
                    List(plan.weeks) { week in
                        Section(weekTitle(week)) {
                            ForEach(Array(week.days.enumerated()), id: \.offset) { index, day in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(weekday(index))
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                    Text(day.label.isEmpty ? day.kind.capitalized : day.label)
                                    if let km = day.km {
                                        Text(String(format: "%.1f km", km))
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }
                } else {
                    ContentUnavailableView(
                        "No plan",
                        systemImage: "calendar",
                        description: Text("Create a plan on the website. It will show up here.")
                    )
                }
            }
            .navigationTitle("Plan")
        }
    }

    private func weekTitle(_ week: PlanWeek) -> String {
        let number = week.wk.map { "Week \($0)" } ?? "Week"
        if let focus = week.focus, !focus.isEmpty { return "\(number) · \(focus)" }
        if let phase = week.phase, !phase.isEmpty { return "\(number) · \(phase)" }
        return number
    }

    private func weekday(_ index: Int) -> String {
        let names = ["Day 1", "Day 2", "Day 3", "Day 4", "Day 5", "Day 6", "Day 7"]
        return names.indices.contains(index) ? names[index] : "Day"
    }
}
