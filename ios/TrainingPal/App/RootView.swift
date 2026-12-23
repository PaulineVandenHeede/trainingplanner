import SwiftUI

struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training

    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("authLanguage") private var language = "en"

    var body: some View {
        VStack(spacing: 0) {
            if session.isSignedIn && session.needsEmailConfirm {
                emailConfirmBanner
            }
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
        }
        .task(id: session.userId) {
            if let userId = session.userId {
                async let refreshed: Void = session.refreshSession()
                await training.load(userId: userId)
                await refreshed
            } else {
                training.reset()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await session.refreshSession() }
            }
        }
    }

    private var emailConfirmBanner: some View {
        HStack(alignment: .top, spacing: 12) {
            Text((training.language ?? language) == "nl"
                 ? "Bevestig je e-mail wanneer je kunt. Je kunt Training Pal intussen blijven gebruiken."
                 : "Confirm your email when you can. You can keep using Training Pal in the meantime.")
                .font(.footnote)
                .foregroundStyle(Theme.text)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button((training.language ?? language) == "nl" ? "Opnieuw sturen" : "Resend") {
                Task { await session.resendConfirmation() }
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.accent)
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(Theme.surface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.line).frame(height: 1)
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
