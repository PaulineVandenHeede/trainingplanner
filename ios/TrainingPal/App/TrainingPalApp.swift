import SwiftUI
import Supabase

@main
struct TrainingPalApp: App {
    @State private var session: SessionStore
    @State private var training: TrainingStore
    @State private var health = HealthStore()

    private let client: SupabaseClient

    init() {
        let client = SupabaseClient(
            supabaseURL: AppConfig.supabaseURL,
            supabaseKey: AppConfig.supabaseAnonKey
        )
        self.client = client
        _session = State(initialValue: SessionStore(client: client))
        _training = State(initialValue: TrainingStore(client: client))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(training)
                .environment(health)
                .tint(Color(red: 0.894, green: 0.341, blue: 0.180))
                .task { session.start() }
        }
    }
}
