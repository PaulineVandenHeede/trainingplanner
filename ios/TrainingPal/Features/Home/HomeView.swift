import SwiftUI

struct HomeView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @Environment(HealthStore.self) private var health
    @State private var showCreate = false
    @State private var showLog = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    hero
                    if training.isLoading {
                        ProgressView("Loading your training…")
                            .tint(Theme.accent)
                    }
                    if let error = training.errorMessage {
                        Text(error).foregroundStyle(Theme.accent)
                    }
                    if let notice = training.notice {
                        Text(notice).foregroundStyle(Theme.muted)
                    }
                    todayCard
                    if let recovery = displayedRecovery {
                        recoveryScoreCard(recovery)
                    } else if let latest = training.wellness.first {
                        recoveryCard(latest)
                    }
                    if let plan = training.plan {
                        weekCard(plan)
                        planCard(plan)
                    }
                    healthCard
                }
                .padding(16)
            }
            .tpScreen()
            .navigationTitle(training.profile?.username?.isEmpty == false ? training.profile!.username! : "Home")
            .navigationBarTitleDisplayMode(.inline)
            .task {
                await health.refreshRecovery()
            }
            .refreshable {
                if let userId = session.userId {
                    await training.load(userId: userId)
                }
                await health.refreshRecentWorkouts()
                await health.refreshRecovery()
            }
            .sheet(isPresented: $showCreate) {
                NavigationStack { CreatePlanView() }
            }
            .sheet(isPresented: $showLog) {
                NavigationStack { LogActivityView() }
            }
        }
    }

    private var hero: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text("TODAY")
                    .font(.caption2.weight(.semibold))
                    .tracking(1.1)
                    .foregroundStyle(Theme.muted)
                Text(training.plan?.eventName ?? "Training Pal")
                    .font(.system(size: 24, weight: .bold))
                    .tracking(-0.4)
                    .foregroundStyle(Theme.text)
            }
            Spacer()
            if let days = daysUntilGoal {
                VStack(alignment: .trailing, spacing: 2) {
                    Text("\(days)")
                        .font(.system(size: 30, weight: .bold))
                        .foregroundStyle(Theme.accent)
                    Text(days == 1 ? "day to go" : "days to go")
                        .font(.caption)
                        .foregroundStyle(Theme.muted)
                }
            }
        }
    }

    private var daysUntilGoal: Int? {
        guard let raw = training.plan?.eventDate,
              let date = PlanCalendar.dayFormatter.date(from: String(raw.prefix(10))) else { return nil }
        let days = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: Date()), to: date).day
        guard let days, days >= 0 else { return nil }
        return days
    }

    private var todayCard: some View {
        TPCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("Today")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Theme.muted)
                if let day = training.todaySession() {
                    HStack(alignment: .top, spacing: 10) {
                        Capsule()
                            .fill(Theme.kindColor(day.kind))
                            .frame(width: 4)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(day.label.isEmpty ? day.kind.capitalized : day.label)
                                .font(.headline)
                                .foregroundStyle(Theme.text)
                            if let km = day.km {
                                Text(String(format: "%.1f km", km))
                                    .foregroundStyle(Theme.muted)
                            }
                        }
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
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.text)
                    }
                } else if training.plan == nil {
                    Text("No active plan yet.")
                        .foregroundStyle(Theme.muted)
                    Button("Create a plan") { showCreate = true }
                        .buttonStyle(TPPrimaryButton())
                } else {
                    Text("No planned session for today.")
                        .foregroundStyle(Theme.muted)
                }
                Button("Log session") { showLog = true }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.accent)
            }
        }
        .overlay(alignment: .leading) {
            Rectangle()
                .fill(Theme.accent)
                .frame(width: 4)
                .clipShape(RoundedRectangle(cornerRadius: 2))
        }
    }

    private func weekCard(_ plan: PlanRow) -> some View {
        TPCard {
            VStack(alignment: .leading, spacing: 0) {
                Text("This week")
                    .font(.headline)
                    .foregroundStyle(Theme.text)
                    .padding(.bottom, 8)
                ForEach(weekDays(plan), id: \.date) { item in
                    let today = item.date == PlanCalendar.todayYMD()
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(weekdayLabel(item.date))
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(today ? Theme.swim : Theme.text)
                            Text(String(item.date.suffix(5)))
                                .font(.caption)
                                .foregroundStyle(Theme.muted)
                        }
                        .frame(width: 52, alignment: .leading)
                        Circle()
                            .fill(Theme.kindColor(item.day.kind))
                            .frame(width: 8, height: 8)
                        Text(training.busy(on: item.date) != nil ? "Busy" : (item.day.label.isEmpty ? item.day.kind.capitalized : item.day.label))
                            .foregroundStyle(Theme.text)
                        Spacer()
                        if let km = item.day.km {
                            Text(String(format: "%.1f", km))
                                .font(.subheadline.monospacedDigit())
                                .foregroundStyle(Theme.muted)
                        }
                    }
                    .padding(.vertical, 9)
                    .padding(.horizontal, today ? 6 : 0)
                    .background(today ? Theme.swim.opacity(0.10) : Color.clear)
                    .overlay(alignment: .leading) {
                        if today {
                            Rectangle().fill(Theme.swim).frame(width: 4)
                        }
                    }
                    if item.date != weekDays(plan).last?.date {
                        Divider().overlay(Theme.line)
                    }
                }
            }
        }
    }

    private func planCard(_ plan: PlanRow) -> some View {
        TPCard {
            VStack(alignment: .leading, spacing: 8) {
                Text("Plan")
                    .font(.headline)
                labeled("Goal", plan.eventName ?? "Training plan")
                if let date = plan.eventDate {
                    labeled("Event date", String(date.prefix(10)))
                }
            }
        }
    }

    private var displayedRecovery: RecoveryScore? {
        if let healthRecovery = health.recovery { return healthRecovery }
        let today = PlanCalendar.todayYMD()
        let row = training.wellness.first { $0.day == today } ?? training.wellness.first
        return row.flatMap(RecoveryScore.fromGarmin)
    }

    private func recoveryScoreCard(_ recovery: RecoveryScore) -> some View {
        TPCard {
            HStack(spacing: 12) {
                Text("\(recovery.score)")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(recoveryColor(recovery.band))
                    .frame(width: 54, height: 54)
                    .background(recoveryColor(recovery.band).opacity(0.12))
                    .overlay(Circle().stroke(recoveryColor(recovery.band), lineWidth: 3))
                    .clipShape(Circle())
                VStack(alignment: .leading, spacing: 4) {
                    Text("Recovery · \(recovery.dayLabel)")
                        .font(.headline)
                        .foregroundStyle(Theme.text)
                    Text("\(recovery.actionLabel) · \(recovery.source)")
                        .font(.caption)
                        .foregroundStyle(Theme.muted)
                    HStack(spacing: 12) {
                        if let sleep = recovery.sleepText { metric("Sleep", sleep) }
                        if let hrv = recovery.hrvText { metric("HRV", hrv) }
                        if let resting = recovery.restingText { metric("Resting HR", resting) }
                    }
                }
                Spacer(minLength: 0)
            }
        }
    }

    private func recoveryCard(_ latest: WellnessDay) -> some View {
        TPCard {
            VStack(alignment: .leading, spacing: 8) {
                Text("Recovery")
                    .font(.headline)
                if let sleep = latest.sleepScore {
                    labeled("Sleep", "\(sleep)")
                }
                if let hr = latest.restingHr {
                    labeled("Resting HR", "\(hr)")
                }
            }
        }
    }

    private func metric(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title.uppercased())
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Theme.muted)
            Text(value)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Theme.text)
        }
    }

    private func recoveryColor(_ band: String) -> Color {
        switch band {
        case "green": return Theme.run
        case "amber": return Theme.quality
        default: return Color(red: 217 / 255, green: 83 / 255, blue: 79 / 255)
        }
    }

    private var healthCard: some View {
        TPCard {
            VStack(alignment: .leading, spacing: 8) {
                Text("Apple Health")
                    .font(.headline)
                Text(health.summary)
                    .foregroundStyle(Theme.muted)
                Button("Allow Apple Health") {
                    Task {
                        await health.requestAccess()
                        await health.refreshRecovery()
                    }
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.accent)
            }
        }
    }

    private func labeled(_ title: String, _ value: String) -> some View {
        HStack {
            Text(title).foregroundStyle(Theme.muted)
            Spacer()
            Text(value).foregroundStyle(Theme.text)
        }
        .font(.subheadline)
    }

    private func weekdayLabel(_ ymd: String) -> String {
        guard let date = PlanCalendar.dayFormatter.date(from: ymd) else { return ymd }
        let index = (Calendar.current.component(.weekday, from: date) + 5) % 7
        return PlanCalendar.weekdayNames[index]
    }

    private func weekDays(_ plan: PlanRow) -> [(date: String, day: PlanDay)] {
        guard let today = PlanCalendar.day(on: PlanCalendar.todayYMD(), plan: plan) else { return [] }
        return plan.weeks[today.weekIndex].days.enumerated().compactMap { index, day in
            guard let date = PlanCalendar.ymd(plan: plan, weekIndex: today.weekIndex, dayIndex: index) else { return nil }
            return (date, day)
        }
    }
}
