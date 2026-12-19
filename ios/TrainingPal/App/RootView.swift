import SwiftUI

struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training

    var body: some View {
        Group {
            if session.isLoading {
                ProgressView("Loading…")
            } else if session.isSignedIn {
                MainTabView()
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
    var body: some View {
        TabView {
            HomeView()
                .tabItem { Label("Home", systemImage: "house") }
            PlanView()
                .tabItem { Label("Plan", systemImage: "calendar") }
            ActivitiesView()
                .tabItem { Label("Activities", systemImage: "figure.run") }
            MoreView()
                .tabItem { Label("More", systemImage: "ellipsis.circle") }
        }
    }
}
