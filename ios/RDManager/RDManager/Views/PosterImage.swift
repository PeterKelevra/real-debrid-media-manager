import SwiftUI

/// Carátula de tamaño fijo 2:3. El marco no depende de la imagen, así todas ocupan lo mismo en los listados.
struct PosterImage: View {
    let url: String?
    var cornerRadius: CGFloat = 12

    var body: some View {
        Color.clear
            .aspectRatio(2 / 3, contentMode: .fit)
            .overlay {
                AsyncImage(url: url.flatMap(URL.init(string:))) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Theme.card
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius))
    }
}
