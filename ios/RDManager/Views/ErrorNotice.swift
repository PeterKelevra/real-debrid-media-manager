import SwiftUI

/// Aviso de error discreto, sin rojo. Si el dispositivo no tiene conexión, muestra siempre el aviso de
/// "sin conexión" (con su icono) en lugar del texto del error.
struct ErrorNotice: View {
    enum Style { case full, inline }

    /// Texto del error (se ignora si no hay conexión)
    var message: String? = nil
    var style: Style = .inline
    /// Texto de qué hace falta la conexión para, p. ej. "para explorar el catálogo"
    var need: String = "Esta sección necesita conexión a internet."
    /// Sobre fondo negro (reproductor)
    var onDark = false
    var retry: (() -> Void)? = nil

    @ObservedObject private var network = Network.shared

    private var offline: Bool { !network.online || message == "Sin conexión a internet" }
    private var icon: String { offline ? "wifi.slash" : "exclamationmark.circle" }
    private var title: String { offline ? "Sin conexión" : "Algo no ha ido bien" }
    private var detail: String { offline ? need : (message ?? "") }
    private var secondary: Color { onDark ? .white.opacity(0.7) : Theme.textSecondary }

    var body: some View {
        switch style {
        case .inline:
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: icon)
                Text(offline ? "Sin conexión. \(need)" : detail)
            }
            .font(.footnote)
            .foregroundStyle(secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
        case .full:
            VStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 40, weight: .light))
                    .foregroundStyle(secondary)
                Text(title)
                    .font(.headline)
                    .foregroundStyle(onDark ? .white : .primary)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(secondary)
                    .multilineTextAlignment(.center)
                if let retry {
                    Button("Reintentar", action: retry)
                        .buttonStyle(AppButtonStyle(color: Theme.accent, fullWidth: false, outline: true))
                        .padding(.top, 4)
                }
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 40)
            .frame(maxWidth: .infinity)
        }
    }
}

/// Franja fina para las pantallas que siguen funcionando sin conexión, pero con menos contenido.
struct OfflineBanner: View {
    let text: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "wifi.slash")
            Text(text)
            Spacer(minLength: 0)
        }
        .font(.footnote)
        .foregroundStyle(Theme.textSecondary)
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
    }
}
