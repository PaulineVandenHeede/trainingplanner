import Foundation

enum PasswordRules {
    static func problems(password: String, confirm: String, email: String) -> String? {
        if password.count < 12 { return "Use at least 12 characters." }
        if password.count > 72 { return "Password too long." }
        if password.rangeOfCharacter(from: .lowercaseLetters) == nil { return "Add a lowercase letter." }
        if password.rangeOfCharacter(from: .uppercaseLetters) == nil { return "Add an uppercase letter." }
        if password.rangeOfCharacter(from: .decimalDigits) == nil { return "Add a number." }
        if password.rangeOfCharacter(from: CharacterSet.alphanumerics.union(.whitespaces).inverted) == nil {
            return "Add a symbol."
        }
        if password != password.trimmingCharacters(in: .whitespacesAndNewlines) {
            return "Remove spaces at the start or end."
        }
        let normalized = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !normalized.isEmpty && password.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == normalized {
            return "Password cannot be your email."
        }
        if password != confirm { return "Passwords do not match." }
        return nil
    }
}
