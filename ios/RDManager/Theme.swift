import SwiftUI

/// Colores de la app web (Tailwind): fondo #0b0d12, acento esmeralda y degradado del logo.
enum Theme {
    static let background = Color(red: 0x0b / 255, green: 0x0d / 255, blue: 0x12 / 255)
    static let card = Color(red: 0x18 / 255, green: 0x18 / 255, blue: 0x1b / 255)
    static let accent = Color(red: 0x10 / 255, green: 0xb9 / 255, blue: 0x81 / 255)
    static let logoStart = Color(red: 0x22 / 255, green: 0xc5 / 255, blue: 0x5e / 255)
    static let logoEnd = Color(red: 0x0e / 255, green: 0xa5 / 255, blue: 0xe9 / 255)
    static let textSecondary = Color(red: 0xa1 / 255, green: 0xa1 / 255, blue: 0xaa / 255)
    /// Color de los botones sin marcar de la barra inferior: blanco desde iOS 26, gris en los anteriores
    static var tabInactive: Color {
        if #available(iOS 26, *) { return .white }
        return Color(white: 0.6)
    }
}

extension View {
    /// Aplica el tema oscuro de la app a una pantalla.
    func themed() -> some View {
        self
            .preferredColorScheme(.dark)
            .tint(Theme.accent)
            .scrollContentBackground(.hidden)
            .background(Theme.background.ignoresSafeArea())
    }
}

extension String {
    /// Para nombres de torrents y archivos sin espacios (A.Movie.2026.1080p...): permite partir la línea
    /// después de cada separador en vez de cortar por letra. No cambia el texto que se ve.
    var wrapFriendly: String {
        var out = ""
        for ch in self {
            out.append(ch)
            if ch == "." || ch == "_" || ch == "-" || ch == "/" { out.append("\u{200B}") }
        }
        return out
    }
}
