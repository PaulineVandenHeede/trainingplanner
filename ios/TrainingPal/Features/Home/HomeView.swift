import SwiftUI

struct HomeView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @Environment(HealthStore.self) private var health
    @State private var showCreate = false
    @State private var showLog = false

    var body: some View {
        NavigationStack {
            List {
                if training.isLoading {
                    ProgressView("Loading your training…")
                }
                if let error = training.errorMessage {
                    Text(error).foregroundStyle(.red)
                }
                if let notice = training.notice {
                    Text(notice).foregroundStyle(.secondary)
                }
                Section("Today") {
                    if let day = training.todaySession() {
                        Text(day.label.isEmpty ? day.kind.capitalized : day.label)
                            .font(.headline)
                        if let km = day.km {
                            Text(String(format: "%.1f km", km))
                                .foregroundStyle(.secondary)
                        }
                        if !day.isRest {
                            Button("Send to Apple Watch") {
                                Task {
                                    do {
                                        try await WatchScheduler.schedule(day: day, on: Date())
                                        training.notice = "Scheduled on Apple Watch."
                                    } catch {
                                        training.errorMessage = error.localizedDescription
                                    }
                                }
                            }
                        }
                    } else if training.plan == nil {
                        Text("No active plan yet.")
                            .foregroundStyle(.secondary)
                        Button("Create a plan") { showCreate = true }
                    } else {
                        Text("No planned session for today.")
                            .foregroundStyle(.secondary)
                    }
                    Button("Log session") { showLog = true }
                }
                if let plan = training.plan {
                    Section("This week") {
                        ForEach(weekDays(plan), id: \.date) { item in
                            HStack {
                                Text(item.date.suffix(5))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .frame(width: 44, alignment: .leading)
                                Text(training.busy(on: item.date) != nil ? "Busy" : (item.day.label.isEmpty ? item.day.kind.capitalized : item.day.label))
                            }
                        }
                    }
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
            .sheet(isPresented: $showCreate) {
                NavigationStack { CreatePlanView() }
            }
            .sheet(isPresented: $showLog) {
                NavigationStack { LogActivityView() }
            }
        }
    }

    private func weekDays(_ plan: PlanRow) -> [(date: String, day: PlanDay)] {
        guard let today = PlanCalendar.day(on: PlanCalendar.todayYMD(), plan: plan) else { return [] }
        return plan.weeks[today.weekIndex].days.enumerated().compactMap { index, day in
            guard let date = PlanCalendar.ymd(plan: plan, weekIndex: today.weekIndex, dayIndex: index) else { return nil }
            return (date, day)
        }
    }
}
