import SwiftUI
import UIKit

enum Theme {
    static let background = Color(light: 0xF6F5F1, dark: 0x141416)
    static let surface = Color(light: 0xFFFFFF, dark: 0x1D1D20)
    static let text = Color(light: 0x1D1D1F, dark: 0xF2F2F2)
    static let muted = Color(light: 0x6E6E73, dark: 0x9A9AA1)
    static let line = Color(light: 0xE6E4DE, dark: 0x2D2D31)
    static let accent = Color(red: 228 / 255, green: 87 / 255, blue: 46 / 255)
    static let run = Color(red: 79 / 255, green: 157 / 255, blue: 105 / 255)
    static let swim = Color(red: 58 / 255, green: 143 / 255, blue: 214 / 255)
    static let bike = Color(red: 142 / 255, green: 107 / 255, blue: 191 / 255)
    static let quality = Color(red: 224 / 255, green: 160 / 255, blue: 48 / 255)
    static let long = Color(red: 47 / 255, green: 111 / 255, blue: 143 / 255)
    static let strength = Color(red: 196 / 255, green: 122 / 255, blue: 74 / 255)
    static let rest = Color(light: 0xC8C6BF, dark: 0x4A4A4F)
    static let radius: CGFloat = 14

    static func kindColor(_ kind: String) -> Color {
        switch kind {
        case "run", "walk", "walkrun": return run
        case "quality": return quality
        case "long": return long
        case "swim", "walkswim": return swim
        case "bike", "ebike", "ski": return bike
        case "strength": return strength
        case "race", "event": return accent
        default: return rest
        }
    }
}

extension Color {
    init(light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(
                red: CGFloat((value >> 16) & 0xFF) / 255,
                green: CGFloat((value >> 8) & 0xFF) / 255,
                blue: CGFloat(value & 0xFF) / 255,
                alpha: 1
            )
        })
    }
}

struct TPScreen: ViewModifier {
    func body(content: Content) -> some View {
        content
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .background(Theme.background.ignoresSafeArea())
            .toolbarBackground(Theme.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .tint(Theme.accent)
    }
}

extension View {
    func tpScreen() -> some View {
        modifier(TPScreen())
    }
}

struct TPCard<Content: View>: View {
    var content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface)
            .overlay(
                RoundedRectangle(cornerRadius: Theme.radius)
                    .stroke(Theme.line, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Theme.radius))
    }
}

struct TPPrimaryButton: ButtonStyle {
    var enabled = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
            .background(Theme.text.opacity(configuration.isPressed || !enabled ? 0.7 : 1))
            .foregroundStyle(Theme.background)
            .clipShape(Capsule())
    }
}

struct TPField: View {
    var title: String
    @Binding var text: String
    var secure = false
    var keyboard: UIKeyboardType = .default
    var onFocusChange: ((Bool) -> Void)? = nil
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(Theme.muted)
            Group {
                if secure {
                    SecureField("", text: $text)
                        .focused($focused)
                } else {
                    TextField("", text: $text)
                        .keyboardType(keyboard)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focused)
                }
            }
            .font(.body)
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(Theme.background)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(Theme.line, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .onChange(of: focused) { _, isFocused in
            onFocusChange?(isFocused)
        }
    }
}

struct BrandHeader: View {
    var body: some View {
        HStack(spacing: 12) {
            Image("BrandMark")
                .resizable()
                .scaledToFill()
                .frame(width: 36, height: 36)
                .clipShape(RoundedRectangle(cornerRadius: 10))
            Text("Training Pal")
                .font(.system(size: 28, weight: .bold))
                .tracking(-0.6)
                .foregroundStyle(Theme.text)
            Spacer(minLength: 0)
        }
    }
}
