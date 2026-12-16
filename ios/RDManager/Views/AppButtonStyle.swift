import SwiftUI

/// Estilo común de los botones de acción: misma altura (40) y mismo radio (12) en todas las pantallas.
struct AppButtonStyle: ButtonStyle {
    var color: Color = Theme.accent
    /// Relleno de color sólido (acción principal) en lugar de color suave
    var prominent = false
    /// Ocupa todo el ancho disponible (por defecto); false para botones pequeños junto a otros textos
    var fullWidth = true
    /// Solo texto y borde de color, sin relleno (acciones secundarias, para no saturar de color)
    var outline = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .foregroundStyle(prominent ? Color.black : color)
            .padding(.horizontal, fullWidth ? 12 : 8)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 40)
            .background(prominent ? color : color.opacity(outline ? 0 : 0.15), in: RoundedRectangle(cornerRadius: 12))
            .overlay {
                if outline {
                    RoundedRectangle(cornerRadius: 12).strokeBorder(color.opacity(0.6), lineWidth: 1)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: 12))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
