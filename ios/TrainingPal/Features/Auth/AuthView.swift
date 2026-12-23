import SwiftUI

struct AuthView: View {
    @Environment(SessionStore.self) private var session
    @AppStorage("authLanguage") private var language = "en"
    @Namespace private var tabThumb
    @State private var mode: Mode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var confirm = ""
    @State private var passwordFocused = false
    @State private var localError: String?
    @State private var busy = false

    private enum Mode {
        case signIn, signUp, reset
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                HStack(spacing: 6) {
                    languageButton("EN", code: "en")
                    Text("|").foregroundStyle(Theme.line)
                    languageButton("NL", code: "nl")
                }
                .font(.caption.weight(.semibold))
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 4)
            .background(Theme.background)
            .zIndex(1)

            GeometryReader { geo in
                ScrollView {
                    VStack(spacing: 0) {
                        Spacer(minLength: 24)
                        VStack(alignment: .leading, spacing: 16) {
                            BrandHeader()
                            if !lead.isEmpty {
                                Text(lead)
                                    .font(.subheadline)
                                    .foregroundStyle(Theme.muted)
                            }

                            if mode != .reset {
                                HStack(spacing: 4) {
                                    authTab(dutch ? "Inloggen" : "Sign in", selected: mode == .signIn) {
                                        switchMode(.signIn)
                                    }
                                    authTab(dutch ? "Account aanmaken" : "Create account", selected: mode == .signUp) {
                                        switchMode(.signUp)
                                    }
                                }
                                .padding(4)
                                .background(Theme.background)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12)
                                        .stroke(Theme.line, lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                            }

                            TPField(title: dutch ? "E-mail" : "Email", text: $email, keyboard: .emailAddress)
                                .textContentType(.username)
                            if mode != .reset {
                                TPField(
                                    title: dutch ? "Wachtwoord" : "Password",
                                    text: $password,
                                    secure: true,
                                    onFocusChange: { passwordFocused = $0 }
                                )
                                .textContentType(mode == .signUp ? .newPassword : .password)
                            }
                            if mode == .signUp && passwordFocused && !password.isEmpty {
                                passwordRules
                            }
                            if mode == .signUp && !password.isEmpty {
                                TPField(title: dutch ? "Bevestig wachtwoord" : "Confirm password", text: $confirm, secure: true)
                                    .textContentType(.newPassword)
                            }

                            if let text = localError ?? session.message {
                                Text(text)
                                    .font(.footnote)
                                    .foregroundStyle(textLooksOK(text) ? Theme.run : Theme.accent)
                            }

                            Button(primaryTitle) {
                                Task { await submit() }
                            }
                            .buttonStyle(TPPrimaryButton(enabled: !primaryDisabled))
                            .disabled(primaryDisabled)

                            HStack(spacing: 16) {
                                if mode == .signIn {
                                    Button(dutch ? "Wachtwoord vergeten?" : "Forgot password?") {
                                        switchMode(.reset)
                                    }
                                    if awaitingConfirm {
                                        Button(dutch ? "Bevestigingsmail opnieuw sturen" : "Resend confirmation email") {
                                            Task { await session.resendConfirmation(email: email) }
                                        }
                                    }
                                } else {
                                    Button(dutch ? "Terug naar inloggen" : "Back to sign in") {
                                        switchMode(.signIn)
                                    }
                                }
                            }
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.muted)
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 24)
                        .padding(.top, 24)
                        .padding(.bottom, 16)
                        .background(Theme.surface)
                        .overlay(
                            RoundedRectangle(cornerRadius: 20)
                                .stroke(Theme.line, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 20))
                        .padding(.horizontal, 16)
                        Spacer(minLength: 24)
                    }
                    .frame(minHeight: geo.size.height)
                }
                .scrollDismissesKeyboard(.interactively)
            }
        }
        .background(Theme.background.ignoresSafeArea())
        .onChange(of: password) { _, newValue in
            if newValue.isEmpty { confirm = "" }
        }
    }

    private var dutch: Bool { language == "nl" }

    private var awaitingConfirm: Bool {
        let text = (localError ?? session.message ?? "").lowercased()
        return text.contains("confirm") || text.contains("bevestig")
    }

    private var lead: String {
        switch mode {
        case .signIn: return ""
        case .signUp: return ""
        case .reset: return dutch ? "We sturen een resetlink als dit account bestaat." : "We’ll send a reset link if that account exists."
        }
    }

    private var primaryTitle: String {
        switch mode {
        case .signIn: return dutch ? "Inloggen" : "Sign in"
        case .signUp: return dutch ? "Account aanmaken" : "Create account"
        case .reset: return dutch ? "Resetlink sturen" : "Send reset link"
        }
    }

    private var primaryDisabled: Bool {
        if busy { return true }
        if email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return true }
        switch mode {
        case .signIn: return password.isEmpty
        case .signUp: return password.isEmpty || confirm.isEmpty
        case .reset: return false
        }
    }

    private var passwordRules: some View {
        VStack(alignment: .leading, spacing: 4) {
            rule(dutch ? "Minimaal 12 tekens" : "Minimum 12 characters", ok: password.count >= 12)
            rule(dutch ? "Kleine letter" : "Lowercase letter", ok: password.rangeOfCharacter(from: .lowercaseLetters) != nil)
            rule(dutch ? "Hoofdletter" : "Uppercase letter", ok: password.rangeOfCharacter(from: .uppercaseLetters) != nil)
            rule(dutch ? "Cijfer" : "Number", ok: password.rangeOfCharacter(from: .decimalDigits) != nil)
            rule(dutch ? "Symbool" : "Symbol", ok: password.rangeOfCharacter(from: CharacterSet.alphanumerics.union(.whitespaces).inverted) != nil)
        }
        .font(.caption)
    }

    private func rule(_ title: String, ok: Bool) -> some View {
        HStack(spacing: 6) {
            Circle()
                .fill(ok ? Theme.run : Theme.line)
                .frame(width: 6, height: 6)
            Text(title)
                .foregroundStyle(ok || password.isEmpty ? Theme.muted : Theme.accent)
        }
    }

    private func authTab(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 10)
                .foregroundStyle(selected ? Theme.text : Theme.muted)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 9)
                            .fill(Theme.surface)
                            .matchedGeometryEffect(id: "auth-tab", in: tabThumb)
                    }
                }
        }
        .buttonStyle(.plain)
    }

    private func languageButton(_ title: String, code: String) -> some View {
        Button {
            language = code
        } label: {
            Text(title)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .foregroundStyle(language == code ? Theme.text : Theme.muted)
        .buttonStyle(.plain)
        .accessibilityLabel(code == "nl" ? "Nederlands" : "English")
        .accessibilityAddTraits(language == code ? .isSelected : [])
    }

    private func switchMode(_ next: Mode) {
        withAnimation(.easeInOut(duration: 0.22)) {
            mode = next
            localError = nil
            if next != .signUp { confirm = "" }
        }
    }

    private func textLooksOK(_ text: String) -> Bool {
        text.localizedCaseInsensitiveContains("reset") || text.localizedCaseInsensitiveContains("confirm") || text.localizedCaseInsensitiveContains("created")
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
            if password.count > 72 {
                localError = dutch ? "Wachtwoord is te lang." : "Password too long."
                return
            }
            if let problem = PasswordRules.problems(password: password, confirm: confirm, email: trimmed) {
                localError = problem
                return
            }
            let signedIn = await session.signUp(email: trimmed, password: password)
            if !signedIn {
                mode = .signIn
            }
        case .reset:
            await session.sendReset(email: trimmed)
        }
    }
}
