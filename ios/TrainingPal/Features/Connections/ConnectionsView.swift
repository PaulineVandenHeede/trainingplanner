import SwiftUI

struct ConnectionsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @State private var garminKey = ""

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
            }
            Section("Strava") {
                Text(training.strava.connected ? "Connected" : "Not connected")
                if let last = training.strava.lastSyncAt {
                    Text("Last sync \(last)").font(.caption).foregroundStyle(.secondary)
                }
                Text("Connect Strava on the website for now. The iPhone app can sync an account that is already connected.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Button("Sync Strava") {
                    Task {
                        await training.syncStrava()
                        if let userId = session.userId {
                            await training.load(userId: userId)
                        }
                    }
                }
                .disabled(!training.strava.connected)
            }
        }
        .navigationTitle("Connections")
        .task { await training.refreshConnections() }
    }
}
