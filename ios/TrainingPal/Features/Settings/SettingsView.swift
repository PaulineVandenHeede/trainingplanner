import SwiftUI

struct SettingsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @State private var username = ""
    @State private var units = "metric"
    @State private var language = "en"
    @State private var confirmDelete = false

    var body: some View {
        Form {
            Section("Account") {
                Text(session.email)
                TextField("Username", text: $username)
                Picker("Units", selection: $units) {
                    Text("Metric").tag("metric")
                    Text("Imperial").tag("imperial")
                }
                Picker("Language", selection: $language) {
                    Text("English").tag("en")
                    Text("Nederlands").tag("nl")
                }
                Button("Save") {
                    Task {
                        guard let userId = session.userId else { return }
                        await training.saveProfile(username: username, units: units, language: language, userId: userId)
                    }
                }
            }
            if let notice = training.notice {
                Text(notice)
            }
            Section("Privacy") {
                Link("Privacy policy", destination: AppConfig.privacyURL)
            }
            Section {
                Button("Sign out", role: .destructive) {
                    Task { await session.signOut() }
                }
                Button("Delete account", role: .destructive) {
                    confirmDelete = true
                }
            }
        }
        .tpScreen()
        .navigationTitle("Settings")
        .onAppear {
            username = training.profile?.username ?? ""
            units = training.profile?.units == "imperial" ? "imperial" : "metric"
            language = training.profile?.language == "nl" ? "nl" : "en"
        }
        .confirmationDialog("Delete this account?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Schedule deletion", role: .destructive) {
                Task { await training.requestAccountDeletion() }
            }
        } message: {
            Text("You can cancel by signing in again within 30 days.")
        }
    }
}
