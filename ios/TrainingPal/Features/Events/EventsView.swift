import SwiftUI

struct EventsView: View {
    @Environment(TrainingStore.self) private var training

    var body: some View {
        List(training.events) { event in
            VStack(alignment: .leading, spacing: 4) {
                Text(event.name ?? "Event").font(.headline)
                Text([event.date, event.sport, event.kind].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .overlay {
            if training.events.isEmpty {
                ContentUnavailableView("No events", systemImage: "flag", description: Text("Events saved on the website appear here."))
            }
        }
        .navigationTitle("Events")
    }
}
