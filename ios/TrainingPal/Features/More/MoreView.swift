import SwiftUI

struct MoreView: View {
    @Environment(HealthStore.self) private var health

    var body: some View {
        NavigationStack {
            List {
                NavigationLink("Events") { EventsView() }
                NavigationLink("Gear") { GearView() }
                NavigationLink("Connections") { ConnectionsView() }
                NavigationLink("Apple Health") { HealthView() }
                NavigationLink("Settings") { SettingsView() }
                Section {
                    Text("Plan creation, coach, progress charts, and Strava connect still live on the website while those screens are built here.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("More")
            .task { await health.refreshRecentWorkouts() }
        }
    }
}

struct HealthView: View {
    @Environment(HealthStore.self) private var health

    var body: some View {
        List {
            Section {
                Text(health.summary)
                Button("Allow Apple Health") {
                    Task { await health.requestAccess() }
                }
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
        }
        .navigationTitle("Apple Health")
    }
}
