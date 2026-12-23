import SwiftUI

struct HomeView: View {
    @Environment(SessionStore.self) private var session
    @Environment(TrainingStore.self) private var training
    @Environment(HealthStore.self) private var health
    @State private var showCreate = false
    @State private var showLog = false
    @AppStorage("tp-home-zone") private var homeZone = "today"
    @State private var viewedWeek: Int?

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
                    if training.plan != nil {
                        zoneToggle
                    }
                    if showingWeek, let plan = training.plan {
                        weekZone(plan)
                    } else {
                        todayCard
                        if let recovery = displayedRecovery {
                            recoveryScoreCard(recovery)
                        } else if let latest = training.wellness.first {
                            recoveryCard(latest)
                        }
                    }
                }
                .padding(16)
            }
            .tpScreen()
            .navigationTitle(training.profile?.username?.isEmpty == false ? training.profile!.username! : "Home")
            .navigationBarTitleDisplayMode(.inline)
            .task {
                await health.refreshIfConnected()
            }
            .refreshable {
                if let userId = session.userId {
                    await training.load(userId: userId)
                }
                await health.refreshIfConnected()
            }
            .sheet(isPresented: $showCreate) {
                NavigationStack { CreatePlanView() }
            }
            .sheet(isPresented: $showLog) {
                NavigationStack { LogActivityView() }
            }
        }
    }

    private var showingWeek: Bool { homeZone == "week" && training.plan != nil }

    private var zoneToggle: some View {
        HStack(spacing: 4) {
            zoneButton("Today", zone: "today")
            zoneButton("Week", zone: "week")
        }
        .padding(4)
        .background(Theme.background)
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(Theme.line, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private func zoneButton(_ title: String, zone: String) -> some View {
        Button {
            homeZone = zone
        } label: {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 10)
                .foregroundStyle(homeZone == zone ? Theme.text : Theme.muted)
                .background(homeZone == zone ? Theme.surface : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: 9))
        }
        .buttonStyle(.plain)
    }

    private func weekZone(_ plan: PlanRow) -> some View {
        let current = currentWeekIndex(plan)
        let shown = min(max(viewedWeek ?? current, 0), max(plan.weeks.count - 1, 0))
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Button("Previous") { viewedWeek = max(shown - 1, 0) }
                    .disabled(shown <= 0)
                Spacer()
                if shown != current {
                    Button("This week") { viewedWeek = nil }
                }
                Spacer()
                Button("Next") { viewedWeek = min(shown + 1, plan.weeks.count - 1) }
                    .disabled(shown >= plan.weeks.count - 1)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Theme.text)
            weekCard(plan, weekIndex: shown, title: weekTitle(shown, current: current))
            planCard(plan)
        }
    }

    private func weekTitle(_ index: Int, current: Int) -> String {
        if index == current { return "This week" }
        if index == current + 1 { return "Next week" }
        if index == current - 1 { return "Last week" }
        return "Week \(index + 1)"
    }

    private func currentWeekIndex(_ plan: PlanRow) -> Int {
        PlanCalendar.day(on: PlanCalendar.todayYMD(), plan: plan)?.weekIndex ?? 0
    }

    private var hero: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text(showingWeek ? "WEEK" : "TODAY")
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
                    let match = training.dayMatch(on: PlanCalendar.todayYMD())
                    HStack(alignment: .top, spacing: 10) {
                        Capsule()
                            .fill(Theme.kindColor(day.kind))
                            .frame(width: 4)
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(day.label.isEmpty ? day.kind.capitalized : SessionEstimate.displayLabel(for: day, paces: training.plan?.paces ?? [], language: training.language))
                                    .font(.headline)
                                    .foregroundStyle(Theme.text)
                                if match.done {
                                    Text("Matched")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(Theme.run)
                                }
                            }
                            if let km = SessionEstimate.effectiveKm(for: day, paces: training.plan?.paces ?? []) ?? day.km {
                                Text(String(format: "%.1f km", km))
                                    .foregroundStyle(Theme.muted)
                            }
                        }
                    }
                    ForEach(match.matched) { activity in
                        matchedActivityLine(activity, planDate: PlanCalendar.todayYMD())
                    }
                    if let split = match.splitNote {
                        Text(split)
                            .font(.caption)
                            .foregroundStyle(Theme.muted)
                    }
                    ForEach(match.unmatched) { activity in
                        unmatchedActivityLine(activity, date: PlanCalendar.todayYMD())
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

    private func weekCard(_ plan: PlanRow, weekIndex: Int, title: String) -> some View {
        TPCard {
            VStack(alignment: .leading, spacing: 0) {
                Text(title)
                    .font(.headline)
                    .foregroundStyle(Theme.text)
                    .padding(.bottom, 8)
                ForEach(weekDays(plan, weekIndex: weekIndex), id: \.date) { item in
                    let today = item.date == PlanCalendar.todayYMD()
                    let match = training.dayMatch(on: item.date)
                    VStack(alignment: .leading, spacing: 4) {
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
                        Text(training.busy(on: item.date) != nil ? "Busy" : (item.day.label.isEmpty ? item.day.kind.capitalized : SessionEstimate.displayLabel(for: item.day, paces: training.plan?.paces ?? [], language: training.language)))
                            .foregroundStyle(Theme.text)
                        Spacer()
                        if match.done {
                            Text("✓")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.run)
                        }
                        if let km = SessionEstimate.effectiveKm(for: item.day, paces: training.plan?.paces ?? []) ?? item.day.km {
                            Text(String(format: "%.1f", km))
                                .font(.subheadline.monospacedDigit())
                                .foregroundStyle(Theme.muted)
                        }
                    }
                    ForEach(shownActivities(match, date: item.date)) { activity in
                        if match.matched.contains(where: { $0.id == activity.id }) || training.activityClaim(activity)?.planDate == item.date {
                            matchedActivityLine(activity, planDate: item.date)
                        } else {
                            unmatchedActivityLine(activity, date: item.date)
                        }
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
                    if item.date != weekDays(plan, weekIndex: weekIndex).last?.date {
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
        if health.connected, let healthRecovery = health.recovery { return healthRecovery }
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

    private func shownActivities(_ match: PlanDayMatch, date: String) -> [ActivityRow] {
        var seen = Set<String>()
        var rows: [ActivityRow] = []
        for activity in training.activities where PlanMatcher.day(of: activity) == date || match.matched.contains(where: { $0.id == activity.id }) {
            if seen.insert(activity.id).inserted { rows.append(activity) }
        }
        for activity in match.matched where seen.insert(activity.id).inserted {
            rows.append(activity)
        }
        return rows
    }

    private func matchedActivityLine(_ activity: ActivityRow, planDate: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("Matched")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Theme.run)
            Text(activitySummary(activity))
                .font(.caption)
                .foregroundStyle(Theme.text)
            if PlanMatcher.day(of: activity) != planDate {
                Text("Logged \(PlanMatcher.day(of: activity))")
                    .font(.caption2)
                    .foregroundStyle(Theme.muted)
            }
        }
    }

    private func unmatchedActivityLine(_ activity: ActivityRow, date: String) -> some View {
        let quiet = PlanMatcher.isQuietExtra(activity)
        let reason = PlanMatcher.unmatchedReason(
            for: activity,
            date: date,
            plan: training.plan,
            activities: training.activities,
            busyDates: training.busyDates
        )
        return VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(quiet ? "Recovery" : "Extra")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(quiet ? Theme.muted : Theme.accent)
                Text(activitySummary(activity))
                    .font(.caption)
                    .foregroundStyle(Theme.text)
            }
            if !reason.isEmpty {
                Text(reason)
                    .font(.caption2)
                    .foregroundStyle(Theme.muted)
            }
        }
    }

    private func activitySummary(_ activity: ActivityRow) -> String {
        var parts = [activity.title?.isEmpty == false ? activity.title! : (activity.activityType ?? "Activity")]
        if let distance = activity.distance {
            let type = PlanMatcher.category(of: activity)
            parts.append(type == "swim" ? "\(Int(distance.rounded())) m" : String(format: "%.1f km", distance))
        }
        if let pace = activity.avgPace, !pace.isEmpty { parts.append(pace) }
        return parts.joined(separator: " · ")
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

    private func weekDays(_ plan: PlanRow, weekIndex: Int) -> [(date: String, day: PlanDay)] {
        guard plan.weeks.indices.contains(weekIndex) else { return [] }
        return plan.weeks[weekIndex].days.enumerated().compactMap { index, day in
            guard let date = PlanCalendar.ymd(plan: plan, weekIndex: weekIndex, dayIndex: index) else { return nil }
            return (date, day)
        }
    }
}
