import SwiftUI

struct CreatePlanView: View {
    @Environment(TrainingStore.self) private var training
    @Environment(\.dismiss) private var dismiss

    @State private var goalType = "race"
    @State private var sport = "run"
    @State private var preset = "10k"
    @State private var eventName = ""
    @State private var eventDate = Calendar.current.date(byAdding: .day, value: 70, to: Date()) ?? Date()
    @State private var weeklyKm = 30.0
    @State private var experience = "intermediate"
    @State private var runDays: Set<Int> = [1, 3, 5, 6]
    @State private var strengthDays: Set<Int> = [2, 4]
    @State private var longDay = 6
    @State private var includeStrength = true
    @State private var fitnessWeeks = 12
    @State private var program = "standard"
    @State private var customRun = ""
    @State private var customSwim = ""
    @State private var customBike = ""
    @State private var timeGoal = "10k-50"
    @State private var busy = false

    private let sports = ["run", "swim", "bike", "triathlon", "duathlon", "aquathlon", "walk", "ski"]
    private let presets: [String: [(String, String)]] = [
        "run": [("5k", "5K"), ("10k", "10K"), ("10mi", "10 miles"), ("half", "Half marathon"), ("marathon", "Marathon"), ("custom", "Custom")],
        "swim": [("750", "750 m"), ("1500", "1.5 km"), ("3800", "3.8 km"), ("custom", "Custom")],
        "bike": [("40", "40 km"), ("90", "90 km"), ("180", "180 km"), ("custom", "Custom")],
        "triathlon": [("sprint", "Sprint"), ("kwart", "Olympic"), ("halve", "70.3"), ("volledige", "Ironman"), ("custom", "Custom")],
        "duathlon": [("sprint", "Sprint"), ("standard", "Standard"), ("custom", "Custom")],
        "aquathlon": [("sprint", "Sprint"), ("standard", "Standard"), ("custom", "Custom")],
        "walk": [("10", "10 km"), ("20", "20 km"), ("30", "30 km"), ("custom", "Custom")],
        "ski": [("half", "Half day"), ("full", "Full day"), ("custom", "Custom")],
    ]

    var body: some View {
        Form {
            Picker("Goal", selection: $goalType) {
                Text("Race").tag("race")
                Text("Time goal").tag("time")
                Text("Fitness").tag("fitness")
            }
            Picker("Sport", selection: $sport) {
                ForEach(sports, id: \.self) { Text($0.capitalized).tag($0) }
            }
            .onChange(of: sport) { _, newSport in
                preset = presets[newSport]?.first?.0 ?? "custom"
            }
            if goalType != "fitness" {
                Picker("Distance", selection: $preset) {
                    ForEach(presets[sport] ?? [], id: \.0) { item in
                        Text(item.1).tag(item.0)
                    }
                }
            }
            if goalType == "race" {
                TextField("Event name", text: $eventName)
                DatePicker("Event date", selection: $eventDate, displayedComponents: .date)
            }
            if goalType == "time" {
                TextField("Time goal id", text: $timeGoal)
                Text("Examples: 5k-25, 10k-50, half-145, marathon-400")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            if goalType == "fitness" {
                Stepper("Weeks: \(fitnessWeeks)", value: $fitnessWeeks, in: 4...32)
                if sport == "run" {
                    Picker("Program", selection: $program) {
                        Text("General fitness").tag("standard")
                        Text("Start to Run").tag("start_to_run")
                    }
                }
            }
            if preset == "custom" {
                TextField("Run km", text: $customRun).keyboardType(.decimalPad)
                TextField("Swim m", text: $customSwim).keyboardType(.decimalPad)
                TextField("Bike km", text: $customBike).keyboardType(.decimalPad)
            }
            Stepper(value: $weeklyKm, in: 5...200, step: 1) {
                Text("Weekly km: \(Int(weeklyKm))")
            }
            Picker("Experience", selection: $experience) {
                Text("Beginner").tag("beginner")
                Text("Intermediate").tag("intermediate")
                Text("Advanced").tag("advanced")
            }
            Section("Training days") {
                weekdayPicker("Run / main days", selection: $runDays)
                Toggle("Strength", isOn: $includeStrength)
                if includeStrength {
                    weekdayPicker("Strength days", selection: $strengthDays)
                }
                Picker("Long day", selection: $longDay) {
                    ForEach(0..<7, id: \.self) { index in
                        Text(PlanCalendar.weekdayNames[index]).tag(index)
                    }
                }
            }
            if let error = training.errorMessage {
                Text(error).foregroundStyle(.red)
            }
            Button(busy ? "Creating…" : "Create plan") {
                Task { await create() }
            }
            .disabled(busy || runDays.isEmpty)
        }
        .tpScreen()
        .navigationTitle("Create plan")
    }

    private func weekdayPicker(_ title: String, selection: Binding<Set<Int>>) -> some View {
        VStack(alignment: .leading) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            HStack {
                ForEach(0..<7, id: \.self) { index in
                    let on = selection.wrappedValue.contains(index)
                    Button(PlanCalendar.weekdayNames[index]) {
                        if on { selection.wrappedValue.remove(index) } else { selection.wrappedValue.insert(index) }
                    }
                    .buttonStyle(.bordered)
                    .tint(on ? Color.accentColor : Color.secondary)
                }
            }
        }
    }

    private func create() async {
        busy = true
        defer { busy = false }
        let ymd = PlanCalendar.dayFormatter.string(from: eventDate)
        var input: [String: Any] = [
            "goalType": goalType,
            "sport": sport,
            "preset": preset,
            "eventName": eventName,
            "eventDate": ymd,
            "weeklyKm": weeklyKm,
            "runDays": runDays.count,
            "runWeekdays": Array(runDays).sorted(),
            "strengthWeekdays": includeStrength ? Array(strengthDays).sorted() : [],
            "swimWeekdays": sport == "swim" || sport == "triathlon" || sport == "aquathlon" ? Array(runDays).sorted() : [],
            "bikeWeekdays": sport == "bike" || sport == "triathlon" || sport == "duathlon" || sport == "ski" ? Array(runDays).sorted() : [],
            "busyWeekdays": [],
            "longWeekday": longDay,
            "strength": includeStrength,
            "experience": experience,
            "eventKind": "race",
            "fitnessWeeks": fitnessWeeks,
            "program": program,
            "timeGoal": timeGoal,
            "custom": [
                "run": customRun,
                "swim": customSwim,
                "bike": customBike,
            ],
            "otherEvents": training.events.compactMap { event -> [String: Any]? in
                guard let name = event.name, let date = event.date else { return nil }
                return ["name": name, "date": date, "end_date": event.endDate ?? date, "sport": event.sport ?? sport, "kind": event.kind ?? "race", "km": event.km ?? 0]
            },
            "legs": [],
        ]
        if goalType == "fitness" {
            input["eventName"] = eventName
        }
        await training.createPlan(input: input)
        if training.errorMessage == nil {
            dismiss()
        }
    }
}
