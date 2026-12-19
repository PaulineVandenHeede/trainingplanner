import SwiftUI

struct HomeView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @Environment(HealthStore.self) private var health

    var body: some View {
        NavigationStack {
            List {
                if training.isLoading {
                    ProgressView("Loading your training…")
                }
                if let error = training.errorMessage {
                    Text(error).foregroundStyle(.red)
                }
                Section("Today") {
                    if let day = training.todaySession() {
                        Text(day.label.isEmpty ? day.kind.capitalized : day.label)
                            .font(.headline)
                        if let km = day.km {
                            Text(String(format: "%.1f km", km))
                                .foregroundStyle(.secondary)
                        }
                    } else if training.plan == nil {
                        Text("No active plan yet. Create one on the website, then pull to refresh.")
                            .foregroundStyle(.secondary)
                    } else {
                        Text("No planned session for today.")
                            .foregroundStyle(.secondary)
                    }
                }
                if let plan = training.plan {
                    Section("Plan") {
                        LabeledContent("Goal", value: plan.eventName ?? "Training plan")
                        if let date = plan.eventDate {
                            LabeledContent("Event date", value: String(date.prefix(10)))
                        }
                    }
                }
                if let latest = training.wellness.first {
                    Section("Recovery") {
                        if let sleep = latest.sleepScore {
                            LabeledContent("Sleep", value: "\(sleep)")
                        }
                        if let hr = latest.restingHr {
                            LabeledContent("Resting HR", value: "\(hr)")
                        }
                    }
                }
                Section("Apple Health") {
                    Text(health.summary)
                        .foregroundStyle(.secondary)
                    Button("Allow Apple Health") {
                        Task { await health.requestAccess() }
                    }
                }
            }
            .navigationTitle(training.profile?.username?.isEmpty == false ? training.profile!.username! : "Home")
            .refreshable {
                if let userId = session.userId {
                    await training.load(userId: userId)
                }
                await health.refreshRecentWorkouts()
            }
        }
    }
}
