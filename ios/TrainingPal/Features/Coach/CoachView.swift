import SwiftUI

struct CoachView: View {
    @Environment(TrainingStore.self) private var training
    @State private var draft = ""

    var body: some View {
        VStack(spacing: 0) {
            List {
                if training.plan == nil {
                    Text("Create a plan before chatting with the coach.")
                        .foregroundStyle(.secondary)
                }
                ForEach(training.changes.filter { $0.status == "pending" }) { change in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(change.summary ?? "Pending change").font(.headline)
                        if change.type == "adapt" {
                            HStack {
                                Button("Apply") { Task { await training.applyAdaptation(change) } }
                                Button("Dismiss") { Task { await training.dismissChange(change) } }
                            }
                        }
                    }
                }
                ForEach(training.coachMessages) { message in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(message.role == "user" ? "You" : "Coach")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Text(message.content)
                    }
                }
                if training.coachBusy {
                    ProgressView("Coach is working…")
                }
                if let error = training.errorMessage {
                    Text(error).foregroundStyle(.red)
                }
                if let notice = training.notice {
                    Text(notice).font(.footnote).foregroundStyle(.secondary)
                }
            }
            HStack {
                TextField("Ask the coach", text: $draft, axis: .vertical)
                    .textFieldStyle(.roundedBorder)
                Button("Send") {
                    let text = draft
                    draft = ""
                    Task { await training.sendCoachChat(text) }
                }
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || training.coachBusy)
            }
            .padding()
        }
        .tpScreen()
        .navigationTitle("Coach")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Review plan") {
                    Task { await training.requestCoachReview() }
                }
                .disabled(training.coachBusy || training.plan == nil)
            }
        }
    }
}
