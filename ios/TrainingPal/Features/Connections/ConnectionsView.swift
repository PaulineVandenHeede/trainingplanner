import SwiftUI

struct ConnectionsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @Environment(HealthStore.self) private var health
    @State private var garminKey = ""
    @State private var stravaPasscode = ""
    @State private var shareWithCoach = true
    @State private var connecting = false

    var body: some View {
        Form {
            if let notice = training.notice {
                Text(notice)
            }
            if let error = training.errorMessage {
                Text(error).foregroundStyle(.red)
            }
            Section("Garmin Connect") {
                Text(training.garmin.connected ? "Connected" : "Not connected")
                if let last = training.garmin.lastSyncAt {
                    Text("Last sync \(last)").font(.caption).foregroundStyle(.secondary)
                }
                if let error = training.garmin.lastError {
                    Text(error).font(.caption).foregroundStyle(.secondary)
                }
                SecureField("Personal API key", text: $garminKey)
                Button("Save Garmin key") {
                    Task { await training.connectGarmin(apiKey: garminKey) }
                }
                .disabled(garminKey.isEmpty)
                Button("Sync Garmin") {
                    Task {
                        await training.syncGarmin()
                        if let userId = session.userId {
                            await training.load(userId: userId)
                        }
                    }
                }
                .disabled(!training.garmin.connected)
                if training.garmin.connected {
                    Button("Disconnect Garmin", role: .destructive) {
                        Task { await training.disconnectGarmin() }
                    }
                }
            }
            Section("Strava") {
                Text(training.strava.connected ? "Connected" : "Not connected")
                if let last = training.strava.lastSyncAt {
                    Text("Last sync \(last)").font(.caption).foregroundStyle(.secondary)
                }
                if !training.strava.connected {
                    SecureField("Connect passcode", text: $stravaPasscode)
                    Toggle("Share Strava with the coach", isOn: $shareWithCoach)
                    Button(connecting ? "Opening Strava…" : "Connect Strava") {
                        Task { await connectStrava() }
                    }
                    .disabled(stravaPasscode.isEmpty || connecting)
                }
                Button("Sync Strava") {
                    Task {
                        await training.syncStrava()
                        if let userId = session.userId {
                            await training.load(userId: userId)
                        }
                    }
                }
                .disabled(!training.strava.connected)
                if training.strava.connected {
                    Button("Disconnect Strava", role: .destructive) {
                        Task { await training.disconnectStrava() }
                    }
                }
            }
            Section("Apple Health") {
                Text(health.connected ? "Connected" : "Not connected")
                Text(health.summary)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if let recovery = health.recovery {
                    Text("Recovery \(recovery.score) · \(recovery.dayLabel)")
                        .font(.caption)
                }
                Button(health.connected ? "Refresh Apple Health" : "Connect Apple Health") {
                    Task {
                        await health.requestAccess()
                        await training.recoverSession()
                    }
                }
                Button("Add recent Health workouts") {
                    Task { await training.importHealthWorkouts(health.workouts) }
                }
                .disabled(!health.connected || health.workouts.isEmpty)
            }
        }
        .tpScreen()
        .navigationTitle("Connections")
        .task {
            await training.refreshConnections()
            await health.refreshIfConnected()
        }
    }

    private func connectStrava() async {
        connecting = true
        defer { connecting = false }
        do {
            let url = try await training.stravaConnectURL(passcode: stravaPasscode, shareWithCoach: shareWithCoach)
            let callback = try await StravaAuth.shared.start(url: url)
            let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
            if let error = items.first(where: { $0.name == "error" })?.value {
                training.errorMessage = error
                return
            }
            let code = items.first(where: { $0.name == "code" })?.value ?? ""
            let state = items.first(where: { $0.name == "state" })?.value ?? ""
            guard !code.isEmpty, !state.isEmpty else {
                training.errorMessage = "Strava did not return an authorization code."
                return
            }
            await training.finishStravaConnect(code: code, state: state)
            if let userId = session.userId {
                await training.load(userId: userId)
            }
        } catch {
            training.errorMessage = error.localizedDescription
        }
    }
}
