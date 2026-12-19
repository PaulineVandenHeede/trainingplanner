import SwiftUI

struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training

    var body: some View {
        Group {
            if session.isLoading {
                ZStack {
                    Theme.background.ignoresSafeArea()
                    ProgressView("Loading…")
                        .tint(Theme.accent)
                }
            } else if session.isSignedIn {
                if !training.hasLoaded {
                    ZStack {
                        Theme.background.ignoresSafeArea()
                        ProgressView("Loading…")
                            .tint(Theme.accent)
                    }
                } else if training.shouldShowConnectStep {
                    SetupConnectView()
                } else {
                    MainTabView()
                }
            } else {
                AuthView()
            }
        }
        .task(id: session.userId) {
            if let userId = session.userId {
                await training.load(userId: userId)
            } else {
                training.reset()
            }
        }
    }
}

struct MainTabView: View {
    @Environment(TrainingStore.self) private var training

    var body: some View {
        TabView {
            HomeView()
                .tabItem { Label(Loc.t("home", language: training.language), systemImage: "house") }
            PlanView()
                .tabItem { Label(Loc.t("plan", language: training.language), systemImage: "calendar") }
            ActivitiesView()
                .tabItem { Label(Loc.t("activities", language: training.language), systemImage: "figure.run") }
            NavigationStack { CoachView() }
                .tabItem { Label(Loc.t("coach", language: training.language), systemImage: "bubble.left.and.bubble.right") }
            MoreView()
                .tabItem { Label(Loc.t("more", language: training.language), systemImage: "ellipsis.circle") }
        }
        .toolbarBackground(Theme.surface, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .tint(Theme.text)
    }
}
