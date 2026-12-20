import SwiftUI

struct SetupConnectView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @Environment(HealthStore.self) private var health
    @AppStorage("authLanguage") private var language = "en"
    @State private var username = ""
    @State private var units = "metric"
    @State private var garminKey = ""
    @State private var stravaPasscode = ""
    @State private var shareWithCoach = true
    @State private var connecting = false
    @State private var busy = false
    @State private var localError: String?

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(dutch ? "Stap 1 van 2" : "Step 1 of 2")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.muted)
                    BrandHeader()
                    Text(dutch ? "Koppel je training, of ga verder en doe het later." : "Connect your training, or continue and do this later.")
                        .font(.subheadline)
                        .foregroundStyle(Theme.muted)

                    TPField(title: dutch ? "Naam" : "Name", text: $username)
                    Picker(dutch ? "Eenheden" : "Units", selection: $units) {
                        Text(dutch ? "Metrisch" : "Metric").tag("metric")
                        Text(dutch ? "Imperiaal" : "Imperial").tag("imperial")
                    }
                    .pickerStyle(.segmented)

                    Text(dutch ? "Optioneel koppelen" : "Optional connections")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.muted)

                    connectCard(
                        title: "Garmin",
                        status: training.garmin.connected ? (dutch ? "Gekoppeld" : "Connected") : (dutch ? "Niet gekoppeld" : "Not connected")
                    ) {
                        if !training.garmin.connected {
                            SecureField(dutch ? "Persoonlijke API-sleutel" : "Personal API key", text: $garminKey)
                            Button(dutch ? "Garmin koppelen" : "Connect Garmin") {
                                Task { await training.connectGarmin(apiKey: garminKey) }
                            }
                            .disabled(garminKey.isEmpty)
                        }
                    }

                    connectCard(
                        title: "Strava",
                        status: training.strava.connected ? (dutch ? "Gekoppeld" : "Connected") : (dutch ? "Niet gekoppeld" : "Not connected")
                    ) {
                        if !training.strava.connected {
                            SecureField(dutch ? "Koppelcode" : "Connect passcode", text: $stravaPasscode)
                            Toggle(dutch ? "Strava delen met de coach" : "Share Strava with the coach", isOn: $shareWithCoach)
                            Button(connecting ? (dutch ? "Strava openen…" : "Opening Strava…") : (dutch ? "Strava koppelen" : "Connect Strava")) {
                                Task { await connectStrava() }
                            }
                            .disabled(stravaPasscode.isEmpty || connecting)
                        }
                    }

                    connectCard(
                        title: "Apple Health",
                        status: health.connected ? (dutch ? "Gekoppeld" : "Connected") : (dutch ? "Niet gekoppeld" : "Not connected")
                    ) {
                        if !health.connected {
                            Button(dutch ? "Apple Health koppelen" : "Connect Apple Health") {
                                Task {
                                    await health.requestAccess()
                                    await training.recoverSession()
                                }
                            }
                        } else {
                            Text(health.summary)
                                .font(.caption)
                                .foregroundStyle(Theme.muted)
                        }
                    }

                    if let text = localError ?? training.errorMessage {
                        Text(text)
                            .font(.footnote)
                            .foregroundStyle(Theme.accent)
                    }

                    Button(dutch ? "Verder" : "Continue") {
                        Task { await finish() }
                    }
                    .buttonStyle(TPPrimaryButton(enabled: !busy))
                    .disabled(busy)
                }
                .padding(24)
                .background(Theme.surface)
                .overlay(
                    RoundedRectangle(cornerRadius: 20)
                        .stroke(Theme.line, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 20))
                .padding(16)
            }
        }
        .task {
            username = training.profile?.username ?? ""
            units = training.profile?.units == "imperial" ? "imperial" : "metric"
            await training.refreshConnections()
            await health.refreshIfConnected()
        }
    }

    private var dutch: Bool { language == "nl" }

    private func connectCard<Content: View>(title: String, status: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.headline).foregroundStyle(Theme.text)
                Spacer()
                Text(status).font(.caption).foregroundStyle(Theme.muted)
            }
            content()
        }
        .padding(12)
        .background(Theme.background)
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private func finish() async {
        localError = nil
        busy = true
        defer { busy = false }
        let name = username.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty {
            guard let userId = session.userId else { return }
            await training.saveProfile(username: name, units: units, language: language, userId: userId)
            if training.errorMessage != nil { return }
        }
        training.markConnectStepDone()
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
