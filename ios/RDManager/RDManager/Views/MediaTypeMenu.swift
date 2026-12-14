import SwiftUI

/// Selector Películas / Series centrado arriba, compartido por Biblioteca y Explorar.
/// Va en la cabecera de contenido (no en la barra) para que no lo envuelva la cápsula de iOS.
struct MediaTypeMenu: View {
    @Binding var selection: MediaType

    var body: some View {
        HStack {
            Spacer()
            Menu {
                Picker("Tipo", selection: $selection) {
                    ForEach(MediaType.allCases) { Text($0.label).tag($0) }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: selection == .movie ? "film" : "tv")
                    Text(selection.label).font(.headline)
                    Image(systemName: "chevron.up.chevron.down").font(.caption2)
                }
                .foregroundStyle(Theme.accent)
            }
            Spacer()
        }
    }
}
