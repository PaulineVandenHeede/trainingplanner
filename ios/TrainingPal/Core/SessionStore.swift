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
    var email: String { session?.user.email ?? "" }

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
            message = error.localizedDescription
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
            if let session = result.session {
                self.session = session
                return true
            }
            message = "Account created. Check your email to confirm, then sign in."
            return false
        } catch {
            message = error.localizedDescription
            return false
        }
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
