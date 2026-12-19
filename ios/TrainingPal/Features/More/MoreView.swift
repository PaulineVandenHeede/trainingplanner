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
                NavigationLink(Loc.t("settings", language: training.language)) { SettingsView() }
            }
            .tpScreen()
            .navigationTitle(Loc.t("more", language: training.language))
            .task {
                await health.refreshIfConnected()
            }
        }
    }
}
