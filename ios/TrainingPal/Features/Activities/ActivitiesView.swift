import SwiftUI

struct ActivitiesView: View {
    @Environment(TrainingStore.self) private var training

    var body: some View {
        NavigationStack {
            List(training.activities) { activity in
                VStack(alignment: .leading, spacing: 4) {
                    Text(activity.title?.isEmpty == false ? activity.title! : (activity.activityType ?? "Activity"))
                        .font(.headline)
                    Text(activity.startedAt.replacingOccurrences(of: "T", with: " ").prefix(16))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    HStack {
                        if let distance = activity.distance {
                            Text(distanceLabel(activity, distance))
                        }
                        if let pace = activity.avgPace, !pace.isEmpty {
                            Text(pace)
                        }
                        if let hr = activity.avgHr {
                            Text("\(hr) bpm")
                        }
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
            }
            .overlay {
                if training.activities.isEmpty && !training.isLoading {
                    ContentUnavailableView("No activities", systemImage: "figure.run", description: Text("Sync Garmin or Strava, or log a session on the website."))
                }
            }
            .navigationTitle("Activities")
        }
    }

    private func distanceLabel(_ activity: ActivityRow, _ distance: Double) -> String {
        let type = (activity.activityType ?? "").lowercased()
        if type.contains("swim") {
            return "\(Int(distance.rounded())) m"
        }
        return String(format: "%.1f km", distance)
    }
}
