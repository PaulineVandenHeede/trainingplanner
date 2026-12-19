import Foundation

enum AppConfig {
    static let supabaseURL = URL(string: "https://nwdxrkowrfkzilxlnhrl.supabase.co")!
    /// Public anon/publishable key. Same value the website ships in config.js.
    static let supabaseAnonKey = "sb_publishable_0qFp4HmFybAQeuO697WDbA_V5YQg2d7"
    static let siteURL = URL(string: "https://health.paulinevandenheede.com")!
    static let signupRedirect = URL(string: "https://health.paulinevandenheede.com/setup")!
}
