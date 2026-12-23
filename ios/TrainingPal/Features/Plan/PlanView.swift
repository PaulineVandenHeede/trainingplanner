import SwiftUI
import UIKit

struct PlanView: View {
    @Environment(TrainingStore.self) private var training
    @State private var showCreate = false
    @State private var confirmRemove = false

    var body: some View {
        NavigationStack {
            Group {
                if let plan = training.plan {
                    List {
                        if let notes = plan.notes, !notes.isEmpty {
                            Section("Notes") { Text(notes).font(.footnote).foregroundStyle(Theme.muted) }
                        }
                        ForEach(Array(plan.weeks.enumerated()), id: \.offset) { weekIndex, week in
                            Section(weekTitle(week)) {
                                ForEach(Array(week.days.enumerated()), id: \.offset) { dayIndex, day in
                                    let date = PlanCalendar.ymd(plan: plan, weekIndex: weekIndex, dayIndex: dayIndex) ?? ""
                                    NavigationLink {
                                        PlanDayView(weekIndex: weekIndex, dayIndex: dayIndex, date: date, day: day)
                                    } label: {
                                        dayRow(day, date: date)
                                    }
                                    .listRowBackground(Theme.surface)
                                }
                            }
                        }
                        Section {
                            Button("Remove plan", role: .destructive) { confirmRemove = true }
                        }
                        .listRowBackground(Theme.surface)
                    }
                    .listStyle(.insetGrouped)
                } else {
                    ContentUnavailableView {
                        Label("No plan", systemImage: "calendar")
                    } description: {
                        Text("Create a plan here. It uses the same generator as the website.")
                    } actions: {
                        Button("Create a plan") { showCreate = true }
                    }
                }
            }
            .tpScreen()
            .navigationTitle("Plan")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("New plan") { showCreate = true }
                }
            }
            .sheet(isPresented: $showCreate) {
                NavigationStack { CreatePlanView() }
            }
            .confirmationDialog("Remove this plan?", isPresented: $confirmRemove, titleVisibility: .visible) {
                Button("Remove plan", role: .destructive) {
                    Task { await training.removePlan() }
                }
            }
        }
    }

    private func dayRow(_ day: PlanDay, date: String) -> some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 2)
                .fill(Theme.kindColor(day.kind))
                .frame(width: 4, height: 36)
            VStack(alignment: .leading, spacing: 4) {
                Text(date).font(.caption).foregroundStyle(Theme.muted)
                if training.busy(on: date) != nil {
                    Text("Busy").font(.headline).foregroundStyle(Theme.text)
                } else {
                    Text(day.label.isEmpty ? day.kind.capitalized : SessionEstimate.displayLabel(for: day, paces: training.plan?.paces ?? [], language: training.language))
                        .foregroundStyle(Theme.text)
                }
                if let km = SessionEstimate.effectiveKm(for: day, paces: training.plan?.paces ?? []) ?? day.km {
                    Text(String(format: "%.1f km", km))
                        .font(.caption)
                        .foregroundStyle(Theme.muted)
                }
                let match = training.dayMatch(on: date)
                if match.done {
                    Text("Matched")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Theme.run)
                }
                ForEach(match.matched) { activity in
                    Text(activity.title?.isEmpty == false ? activity.title! : (activity.activityType ?? "Activity"))
                        .font(.caption)
                        .foregroundStyle(Theme.muted)
                }
            }
        }
    }

    private func weekTitle(_ week: PlanWeek) -> String {
        let number = week.wk.map { "Week \($0)" } ?? "Week"
        if let focus = week.focus, !focus.isEmpty { return "\(number) · \(focus)" }
        if let phase = week.phase, !phase.isEmpty { return "\(number) · \(phase)" }
        return number
    }
}

struct PlanDayView: View {
    @Environment(TrainingStore.self) private var training
    let weekIndex: Int
    let dayIndex: Int
    let date: String
    let day: PlanDay

    @State private var kind = "run"
    @State private var label = ""
    @State private var km = ""
    @State private var busyReason = ""
    @State private var moveTo = 0
    @State private var shareURL: URL?
    @State private var message: String?

    var body: some View {
        Form {
            Section(date) {
                Text(day.label.isEmpty ? day.kind.capitalized : SessionEstimate.displayLabel(for: day, paces: training.plan?.paces ?? [], language: training.language)).font(.headline)
                let match = training.dayMatch(on: date)
                if match.done {
                    Text("Matched")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.run)
                }
                ForEach(match.matched) { activity in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(activity.title?.isEmpty == false ? activity.title! : (activity.activityType ?? "Activity"))
                        Text(activity.startedAt.replacingOccurrences(of: "T", with: " ").prefix(16))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                if let split = match.splitNote {
                    Text(split)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                ForEach(match.unmatched) { activity in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(PlanMatcher.isQuietExtra(activity) ? "Recovery" : "Extra") · \(activity.title ?? activity.activityType ?? "Activity")")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        let reason = PlanMatcher.unmatchedReason(
                            for: activity,
                            date: date,
                            plan: training.plan,
                            activities: training.activities,
                            busyDates: training.busyDates
                        )
                        if !reason.isEmpty {
                            Text(reason)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                if let busy = training.busy(on: date) {
                    Text(busy.reason?.isEmpty == false ? busy.reason! : "Busy")
                    Button("Clear busy day") {
                        Task { await training.clearBusy(date: date) }
                    }
                }
            }
            Section("Edit session") {
                TextField("Kind", text: $kind)
                TextField("Label", text: $label)
                TextField("Km", text: $km).keyboardType(.decimalPad)
                Button("Save session") {
                    Task {
                        await training.updateDay(
                            weekIndex: weekIndex,
                            dayIndex: dayIndex,
                            kind: kind,
                            label: label,
                            km: Double(km.replacingOccurrences(of: ",", with: "."))
                        )
                    }
                }
            }
            Section("Busy") {
                TextField("Reason", text: $busyReason)
                Button("Mark busy") {
                    Task { await training.markBusy(date: date, reason: busyReason) }
                }
            }
            Section("Move within this week") {
                Picker("Move to", selection: $moveTo) {
                    ForEach(0..<7, id: \.self) { index in
                        Text(PlanCalendar.weekdayNames[index]).tag(index)
                    }
                }
                Button("Move session") {
                    Task { await training.moveSession(fromWeek: weekIndex, fromDay: dayIndex, toDay: moveTo) }
                }
            }
            if !day.isRest {
                Section("Watch and Garmin") {
                    Button("Send to Apple Watch") {
                        Task { await sendToWatch() }
                    }
                    Button("Share Garmin FIT file") {
                        shareGarmin()
                    }
                }
            }
            if let message {
                Text(message).foregroundStyle(.secondary)
            }
            if let error = training.errorMessage {
                Text(error).foregroundStyle(.red)
            }
        }
        .tpScreen()
        .navigationTitle(PlanCalendar.weekdayNames.indices.contains(dayIndex) ? PlanCalendar.weekdayNames[dayIndex] : "Day")
        .onAppear {
            kind = day.kind
            label = day.label
            km = day.km.map { String($0) } ?? ""
            moveTo = dayIndex
        }
        .sheet(item: Binding(
            get: { shareURL.map { ShareFile(url: $0) } },
            set: { shareURL = $0?.url }
        )) { file in
            ShareSheet(url: file.url)
        }
    }

    private func sendToWatch() async {
        let when = PlanCalendar.dayFormatter.date(from: date) ?? Date()
        do {
            try await WatchScheduler.schedule(day: day, on: when)
            message = "Scheduled on Apple Watch."
        } catch {
            message = error.localizedDescription
        }
    }

    private func shareGarmin() {
        do {
            let data = try WorkoutFileExport.garminFIT(kind: day.kind, label: day.label, km: day.km, hours: day.hours)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("training-pal.fit")
            try data.write(to: url)
            shareURL = url
        } catch {
            message = error.localizedDescription
        }
    }
}

private struct ShareFile: Identifiable {
    var url: URL
    var id: String { url.absoluteString }
}

private struct ShareSheet: UIViewControllerRepresentable {
    var url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
