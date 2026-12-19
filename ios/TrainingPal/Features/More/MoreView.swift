import SwiftUI

struct MoreView: View {
    @Environment(HealthStore.self) private var health
    @Environment(TrainingStore.self) private var training

    var body: some View {
        NavigationStack {
            List {
                NavigationLink(Loc.t("coach", language: training.language)) { CoachView() }
                NavigationLink(Loc.t("progress", language: training.language)) { ProgressDashboard() }
                NavigationLink(Loc.t("recap", language: training.language)) { RecapView() }
                NavigationLink(Loc.t("events", language: training.language)) { EventsView() }
                NavigationLink(Loc.t("gear", language: training.language)) { GearView() }
                NavigationLink(Loc.t("connections", language: training.language)) { ConnectionsView() }
                NavigationLink(Loc.t("health", language: training.language)) { HealthView() }
                NavigationLink(Loc.t("settings", language: training.language)) { SettingsView() }
            }
            .tpScreen()
            .navigationTitle(Loc.t("more", language: training.language))
            .task {
                await health.refreshRecentWorkouts()
                await health.refreshRecovery()
            }
        }
    }
}

struct HealthView: View {
    @Environment(HealthStore.self) private var health
    @Environment(TrainingStore.self) private var training

    var body: some View {
        List {
            if let recovery = health.recovery {
                Section("Recovery") {
                    Text("\(recovery.score) · \(recovery.dayLabel)")
                        .font(.headline)
                    if let sleep = recovery.sleepText { Text("Sleep \(sleep)") }
                    if let hrv = recovery.hrvText { Text("HRV \(hrv)") }
                    if let resting = recovery.restingText { Text("Resting HR \(resting)") }
                }
            }
            Section {
                Text(health.summary)
                Button("Allow Apple Health") {
                    Task { await health.requestAccess() }
                }
                Button("Add recent Health workouts") {
                    Task { await training.importHealthWorkouts(health.workouts) }
                }
                .disabled(health.workouts.isEmpty)
            }
            Section("Recent workouts") {
                ForEach(health.workouts) { workout in
                    VStack(alignment: .leading) {
                        Text(workout.name).font(.headline)
                        Text("\(workout.start.formatted(date: .abbreviated, time: .shortened)) · \(workout.minutes) min")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            if let notice = training.notice {
                Text(notice).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .tpScreen()
        .navigationTitle("Apple Health")
    }
}
