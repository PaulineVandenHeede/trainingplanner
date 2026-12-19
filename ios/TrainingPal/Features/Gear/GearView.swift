import SwiftUI

struct GearView: View {
    @Environment(TrainingStore.self) private var training

    var body: some View {
        List(training.gear) { item in
            VStack(alignment: .leading, spacing: 4) {
                Text(item.name ?? "Gear").font(.headline)
                Text([item.brand, item.type].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .overlay {
            if training.gear.isEmpty {
                ContentUnavailableView("No gear", systemImage: "bag", description: Text("Gear saved on the website appears here."))
            }
        }
        .navigationTitle("Gear")
    }
}
