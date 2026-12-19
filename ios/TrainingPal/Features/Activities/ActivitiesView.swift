import SwiftUI

struct ActivitiesView: View {
    @Environment(TrainingStore.self) private var training
    @State private var showLog = false

    var body: some View {
        NavigationStack {
            List {
                ForEach(training.activities) { activity in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(activity.title?.isEmpty == false ? activity.title! : (activity.activityType ?? "Activity"))
                                .font(.headline)
                            Spacer()
                            Text(matchLabel(activity))
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(matchColor(activity))
                        }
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
                    .swipeActions {
                        Button("Delete", role: .destructive) {
                            Task { await training.deleteActivity(activity) }
                        }
                    }
                }
            }
            .overlay {
                if training.activities.isEmpty && !training.isLoading {
                    ContentUnavailableView("No activities", systemImage: "figure.run", description: Text("Log a session, or sync Garmin, Strava, or Apple Health."))
                }
            }
            .tpScreen()
            .navigationTitle("Activities")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Log") { showLog = true }
                }
            }
            .sheet(isPresented: $showLog) {
                NavigationStack { LogActivityView() }
            }
        }
    }

    private func matchLabel(_ activity: ActivityRow) -> String {
        if let claim = training.activityClaim(activity) {
            return claim.planDate == PlanMatcher.day(of: activity) ? "Matched" : "Matched · \(claim.planDate)"
        }
        if training.plan == nil { return "" }
        return PlanMatcher.isQuietExtra(activity) ? "Recovery" : "Extra"
    }

    private func matchColor(_ activity: ActivityRow) -> Color {
        if training.activityClaim(activity) != nil { return Theme.run }
        return PlanMatcher.isQuietExtra(activity) ? Theme.muted : Theme.accent
    }

    private func distanceLabel(_ activity: ActivityRow, _ distance: Double) -> String {
        let type = (activity.activityType ?? "").lowercased()
        if type.contains("swim") {
            return "\(Int(distance.rounded())) m"
        }
        return String(format: "%.1f km", distance)
    }
}

struct LogActivityView: View {
    @Environment(TrainingStore.self) private var training
    @Environment(\.dismiss) private var dismiss
    @State private var family = "run"
    @State private var date = Date()
    @State private var distance = ""
    @State private var duration = ""
    @State private var hr = ""

    var body: some View {
        Form {
            Picker("Sport", selection: $family) {
                Text("Run").tag("run")
                Text("Ride").tag("bike")
                Text("Swim").tag("swim")
                Text("Walk").tag("walk")
                Text("Strength").tag("strength")
            }
            DatePicker("Date", selection: $date, displayedComponents: .date)
            if family != "strength" {
                TextField(family == "swim" ? "Distance (m)" : "Distance (km)", text: $distance)
                    .keyboardType(.decimalPad)
            }
            TextField("Time (minutes or hh:mm:ss)", text: $duration)
            TextField("Average heart rate", text: $hr)
                .keyboardType(.numberPad)
            if let error = training.errorMessage {
                Text(error).foregroundStyle(.red)
            }
            Button("Save") {
                Task {
                    await training.logActivity(
                        family: family,
                        date: PlanCalendar.dayFormatter.string(from: date),
                        distance: Double(distance.replacingOccurrences(of: ",", with: ".")),
                        duration: duration,
                        hr: Int(hr)
                    )
                    if training.errorMessage == nil { dismiss() }
                }
            }
        }
        .tpScreen()
        .navigationTitle("Log session")
    }
}
