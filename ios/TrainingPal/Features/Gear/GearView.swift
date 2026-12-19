import SwiftUI

struct GearView: View {
    @Environment(TrainingStore.self) private var training
    @State private var adding = false

    var body: some View {
        List {
            ForEach(training.gear) { item in
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.name ?? "Gear").font(.headline)
                    Text([item.type, item.retired == true ? "Retired" : nil].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .swipeActions {
                    Button(item.retired == true ? "Restore" : "Retire") {
                        Task { await training.setGearRetired(item, retired: item.retired != true) }
                    }
                }
            }
        }
        .overlay {
            if training.gear.isEmpty {
                ContentUnavailableView("No gear", systemImage: "bag", description: Text("Add shoes, a bike, or strength gear."))
            }
        }
        .tpScreen()
        .navigationTitle("Gear")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Add") { adding = true }
            }
        }
        .sheet(isPresented: $adding) {
            NavigationStack { AddGearView() }
        }
    }
}

struct AddGearView: View {
    @Environment(TrainingStore.self) private var training
    @Environment(\.dismiss) private var dismiss
    @State private var type = "shoes"
    @State private var name = ""
    @State private var note = ""
    @State private var maxKm = "700"

    private let types = ["shoes", "bike", "swimsuit", "wetsuit", "kettlebell", "dumbbells", "barbell", "bands", "pullup", "gym"]

    var body: some View {
        Form {
            Picker("Type", selection: $type) {
                ForEach(types, id: \.self) { Text($0.capitalized).tag($0) }
            }
            TextField("Name", text: $name)
            TextField("Note", text: $note)
            if type == "shoes" {
                TextField("Lifespan km", text: $maxKm).keyboardType(.decimalPad)
            }
            if let error = training.errorMessage {
                Text(error).foregroundStyle(.red)
            }
            Button("Save") {
                Task {
                    await training.addGear(
                        type: type,
                        name: name,
                        note: note,
                        maxKm: Double(maxKm.replacingOccurrences(of: ",", with: "."))
                    )
                    if training.errorMessage == nil { dismiss() }
                }
            }
        }
        .tpScreen()
        .navigationTitle("Add gear")
    }
}
