import SwiftUI

/// Selector Películas / Series en la barra de navegación: un botón que muestra el tipo actual
/// y, al pulsarlo, cambia al otro.
struct MediaTypeToolbarMenu: View {
    @Binding var selection: MediaType

    var body: some View {
        Button {
            selection = selection == .movie ? .series : .movie
        } label: {
            HStack(spacing: 6) {
                Image(systemName: selection == .movie ? "film" : "tv")
                Text(selection.label)
            }
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 14)
            .frame(height: 30)
            .background(Theme.accent, in: Capsule())
            .foregroundStyle(Color.black)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Tipo: \(selection.label). Pulsa para cambiar")
    }
}

extension ToolbarContent {
    /// Quita el fondo de cápsula que iOS 26 pone a los elementos de la barra (solo texto, sin borde).
    @ToolbarContentBuilder
    func plainToolbarBackground() -> some ToolbarContent {
        if #available(iOS 26.0, *) {
            self.sharedBackgroundVisibility(.hidden)
        } else {
            self
        }
    }
}
