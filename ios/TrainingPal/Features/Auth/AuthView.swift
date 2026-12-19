import SwiftUI

struct AuthView: View {
    @Environment(SessionStore.self) private var session
    @State private var mode: Mode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var confirm = ""
    @State private var localError: String?
    @State private var busy = false

    private enum Mode {
        case signIn, signUp, reset
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Training Pal")
                        .font(.largeTitle.bold())
                    Text("Sign in with the same account as the website.")
                        .foregroundStyle(.secondary)
                }
                Section {
                    TextField("Email", text: $email)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                    if mode != .reset {
                        SecureField("Password", text: $password)
                            .textContentType(mode == .signUp ? .newPassword : .password)
                    }
                    if mode == .signUp {
                        SecureField("Confirm password", text: $confirm)
                            .textContentType(.newPassword)
                    }
                }
                if let text = localError ?? session.message {
                    Section {
                        Text(text).foregroundStyle(.secondary)
                    }
                }
                Section {
                    Button(primaryTitle) {
                        Task { await submit() }
                    }
                    .disabled(busy || email.isEmpty)
                    if mode == .signIn {
                        Button("Create account") { mode = .signUp; localError = nil }
                        Button("Forgot password") { mode = .reset; localError = nil }
                    } else {
                        Button("Back to sign in") { mode = .signIn; localError = nil }
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var primaryTitle: String {
        switch mode {
        case .signIn: return "Sign in"
        case .signUp: return "Create account"
        case .reset: return "Send reset link"
        }
    }

    private func submit() async {
        localError = nil
        busy = true
        defer { busy = false }
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        switch mode {
        case .signIn:
            await session.signIn(email: trimmed, password: password)
        case .signUp:
            if let problem = PasswordRules.problems(password: password, confirm: confirm, email: trimmed) {
                localError = problem
                return
            }
            _ = await session.signUp(email: trimmed, password: password)
        case .reset:
            await session.sendReset(email: trimmed)
        }
    }
}
