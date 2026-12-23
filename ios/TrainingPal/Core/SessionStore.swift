import Foundation
import Supabase

@MainActor
@Observable
final class SessionStore {
    var session: Session?
    var isLoading = true
    var message: String?

    private let client: SupabaseClient
    private var listenTask: Task<Void, Never>?

    init(client: SupabaseClient) {
        self.client = client
    }

    var isSignedIn: Bool { session != nil }
    var userId: UUID? { session?.user.id }
    var email: String { session?.user.email ?? pendingConfirmEmail }
    private var pendingConfirmEmail = ""
    var needsEmailConfirm: Bool {
        guard let user = session?.user else { return false }
        return user.emailConfirmedAt == nil && user.confirmedAt == nil
    }

    func start() {
        listenTask?.cancel()
        listenTask = Task { [weak self] in
            guard let self else { return }
            for await (_, session) in await self.client.auth.authStateChanges {
                await MainActor.run {
                    self.session = session
                    self.isLoading = false
                }
            }
        }
        Task {
            do {
                let current = try await client.auth.session
                session = current
            } catch {
                session = nil
            }
            isLoading = false
        }
    }

    func signIn(email: String, password: String) async {
        message = nil
        do {
            _ = try await client.auth.signIn(email: email, password: password)
            session = try await client.auth.session
        } catch {
            message = friendlyAuthMessage(error)
        }
    }

    func signUp(email: String, password: String) async -> Bool {
        message = nil
        do {
            let result = try await client.auth.signUp(
                email: email,
                password: password,
                redirectTo: AppConfig.signupRedirect
            )
            pendingConfirmEmail = email
            if let session = result.session {
                self.session = session
                return true
            }
            // Confirmation can be pending while a session is still issued.
            // Sign in immediately so the user can open the app and see the banner.
            do {
                _ = try await client.auth.signIn(email: email, password: password)
                session = try await client.auth.session
                return session != nil
            } catch {
                pendingConfirmEmail = email
                message = "Account created. Confirm your email, then sign in."
                return false
            }
        } catch {
            message = friendlyAuthMessage(error)
            return false
        }
    }

    func refreshSession() async {
        do {
            session = try await client.auth.refreshSession()
        } catch {
            do {
                session = try await client.auth.session
            } catch {
                // Keep the current session if refresh fails.
            }
        }
    }

    func resendConfirmation(email override: String? = nil) async {
        let address = (override ?? email).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !address.isEmpty else { return }
        message = nil
        do {
            try await client.auth.resend(email: address, type: .signup, emailRedirectTo: AppConfig.signupRedirect)
            message = "Confirmation email sent. Check your inbox."
        } catch {
            message = error.localizedDescription
        }
    }

    private func friendlyAuthMessage(_ error: Error) -> String {
        let text = error.localizedDescription
        if text.localizedCaseInsensitiveContains("confirm") {
            return "Confirm your email when you can. If sign-in is blocked, tap the link in that message, then try again."
        }
        return text
    }

    func sendReset(email: String) async {
        message = nil
        do {
            try await client.auth.resetPasswordForEmail(email, redirectTo: AppConfig.siteURL)
            message = "If an account exists for that email, a reset link is on its way."
        } catch {
            message = error.localizedDescription
        }
    }

    func signOut() async {
        message = nil
        do {
            try await client.auth.signOut()
            session = nil
        } catch {
            message = error.localizedDescription
        }
    }
}
