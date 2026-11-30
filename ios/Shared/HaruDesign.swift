import SwiftUI
import UIKit

enum HaruDesign {
    static let paper = adaptive(light: 0xF4F6F8, dark: 0x11171D)
    static let surface = adaptive(light: 0xFFFFFF, dark: 0x1B242D)
    static let ink = adaptive(light: 0x18232C, dark: 0xF0F5F9)
    static let muted = adaptive(light: 0x526473, dark: 0xB3C4D0)
    static let accent = adaptive(light: 0x15786A, dark: 0x94E2CD)

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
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
