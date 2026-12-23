import SwiftUI

struct EventsView: View {
    @Environment(TrainingStore.self) private var training
    @State private var editing: EventRow?
    @State private var creating = false

    var body: some View {
        List {
            ForEach(training.events) { event in
                Button {
                    editing = event
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(event.name ?? "Event").font(.headline).foregroundStyle(.primary)
                        Text([event.date, event.sport, event.kind].compactMap { $0 }.joined(separator: " · "))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .swipeActions {
                    Button("Delete", role: .destructive) {
                        Task { await training.deleteEvent(event) }
                    }
                }
            }
        }
        .overlay {
            if training.events.isEmpty {
                ContentUnavailableView("No events", systemImage: "flag", description: Text("Add a race, camp, or holiday."))
            }
        }
        .tpScreen()
        .navigationTitle("Events")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Add") { creating = true }
            }
        }
        .sheet(isPresented: $creating) {
            NavigationStack { EventEditor(event: nil) }
        }
        .sheet(item: $editing) { event in
            NavigationStack { EventEditor(event: event) }
        }
    }
}

struct EventEditor: View {
    @Environment(TrainingStore.self) private var training
    @Environment(\.dismiss) private var dismiss
    var event: EventRow?

    @State private var name = ""
    @State private var date = Date()
    @State private var endDate = Date()
    @State private var sport = "run"
    @State private var kind = "race"
    @State private var km = ""
    @State private var location = ""

    var body: some View {
        Form {
            TextField("Name", text: $name)
            DatePicker("Start", selection: $date, displayedComponents: .date)
            DatePicker("End", selection: $endDate, displayedComponents: .date)
            Picker("Sport", selection: $sport) {
                ForEach(["run", "swim", "bike", "triathlon", "duathlon", "aquathlon", "walk", "ski"], id: \.self) {
                    Text($0.capitalized).tag($0)
                }
            }
            Picker("Kind", selection: $kind) {
                Text("Race").tag("race")
                Text("Stage").tag("stage")
                Text("Camp").tag("camp")
                Text("Holiday").tag("holiday")
            }
            TextField("Distance km", text: $km).keyboardType(.decimalPad)
            TextField("Location", text: $location)
            if let error = training.errorMessage {
                Text(error).foregroundStyle(.red)
            }
            Button("Save") {
                Task {
                    await training.saveEvent(
                        id: event?.id,
                        name: name,
                        date: PlanCalendar.dayFormatter.string(from: date),
                        endDate: PlanCalendar.dayFormatter.string(from: endDate),
                        sport: sport,
                        kind: kind,
                        km: Double(km.replacingOccurrences(of: ",", with: ".")) ?? 0,
                        location: location
                    )
                    if training.errorMessage == nil { dismiss() }
                }
            }
        }
        .tpScreen()
        .navigationTitle(event == nil ? "Add event" : "Edit event")
        .onAppear {
            guard let event else { return }
            name = event.name ?? ""
            date = event.date.flatMap { PlanCalendar.dayFormatter.date(from: String($0.prefix(10))) } ?? Date()
            endDate = (event.endDate ?? event.date).flatMap { PlanCalendar.dayFormatter.date(from: String($0.prefix(10))) } ?? date
            sport = event.sport ?? "run"
            kind = event.kind ?? "race"
            km = event.km.map { String($0) } ?? ""
            location = event.location ?? ""
        }
    }
}
