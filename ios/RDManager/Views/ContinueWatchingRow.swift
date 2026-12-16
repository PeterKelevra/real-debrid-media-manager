import SwiftUI

/// "Seguir viendo": fila horizontal con lo que se dejó a medias. Un toque abre el reproductor en el mismo
/// archivo, que continúa donde se quedó. Solo muestra lo que se puede reproducir ahora: lo que sigue en
/// Real-Debrid (con conexión) y lo descargado en el dispositivo.
struct ContinueWatchingRow: View {
    /// Hashes de los torrents que siguen en Real-Debrid (vacío sin conexión)
    let hashes: Set<String>
    let online: Bool
    /// Tipo elegido en la Biblioteca: solo se muestra lo de ese tipo
    let type: MediaType

    @ObservedObject private var watching = WatchingStore.shared
    @ObservedObject private var offline = OfflineStore.shared
    @ObservedObject private var index = LibraryIndex.shared

    private struct Card: Identifiable {
        let entry: WatchEntry
        let name: String
        let poster: String?
        let detail: String
        var id: String { entry.key }
    }

    /// Descarga del dispositivo a la que corresponde una entrada "offline|id".
    static func offlineItem(_ entry: WatchEntry, in items: [OfflineItem]) -> OfflineItem? {
        guard entry.key.hasPrefix("offline|") else { return nil }
        let id = String(entry.key.dropFirst("offline|".count))
        return items.first { $0.id == id }
    }

    private var cards: [Card] {
        watching.entries.compactMap { e in
            // Clave del torrent y archivo ("hash|archivo") para buscar su título
            let fileKey: String
            if e.key.hasPrefix("offline|") {
                guard let item = Self.offlineItem(e, in: offline.items) else { return nil }
                fileKey = item.key
            } else if e.key.hasPrefix("dl|") {
                guard online else { return nil }
                fileKey = ""
            } else {
                guard online, hashes.contains(String(e.key.split(separator: "|").first ?? "")) else { return nil }
                fileKey = e.key
            }
            let meta = fileKey.isEmpty ? nil : OfflineLibraryView.meta(fileKey, index: index)
            let imdb = e.imdbId?.split(separator: ":").map(String.init) ?? []
            let poster = meta?.poster ?? imdb.first.map { "https://images.metahub.space/poster/small/\($0)/img" }
            // Episodio: el del id con el que se abrió o, si no, el del nombre del archivo
            var episode: (season: Int, episode: Int)?
            if imdb.count >= 3, let s = Int(imdb[imdb.count - 2]), let n = Int(imdb[imdb.count - 1]) {
                episode = (s, n)
            } else {
                episode = SeriesLibrary.parse(e.title)
            }
            // Sin título identificado, el tipo sale del archivo (con episodio = serie)
            let kind = meta?.type ?? (episode != nil ? .series : e.mediaType)
            guard kind == type else { return nil }
            if kind == .movie { episode = nil }
            let parts = [episode.map { "T\($0.season) · E\($0.episode)" }, Self.remaining(e)].compactMap { $0 }
            return Card(entry: e, name: meta?.name ?? e.title, poster: poster, detail: parts.joined(separator: " · "))
        }
    }

    /// Tiempo que queda: "quedan 23 min" o "quedan 1 h 05 min".
    private static func remaining(_ e: WatchEntry) -> String? {
        guard e.duration > 0 else { return nil }
        let min = max(1, Int(((e.duration - e.seconds) / 60).rounded()))
        return min < 60 ? "quedan \(min) min" : "quedan \(min / 60) h \(String(format: "%02d", min % 60)) min"
    }

    var body: some View {
        let cards = cards
        if !cards.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Seguir viendo")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, 16)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 12) {
                        ForEach(cards) { card in
                            NavigationLink(value: LibraryRoute.resume(card.entry)) {
                                cardView(card)
                            }
                            .buttonStyle(.plain)
                            .contextMenu {
                                Button("Quitar de Seguir viendo", systemImage: "xmark", role: .destructive) {
                                    watching.forget(card.entry.key)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }
        }
    }

    private func cardView(_ card: Card) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            PosterImage(url: card.poster)
                .overlay {
                    Image(systemName: "play.fill")
                        .font(.body)
                        .foregroundStyle(.white)
                        .frame(width: 40, height: 40)
                        .background(.black.opacity(0.6), in: Circle())
                }
                .overlay(alignment: .bottom) {
                    // Barra con lo que ya se ha visto
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(.black.opacity(0.7))
                            Capsule().fill(Theme.accent).frame(width: geo.size.width * card.entry.fraction)
                        }
                        .overlay(Capsule().stroke(.white.opacity(0.2), lineWidth: 1))
                    }
                    .frame(height: 6)
                    .padding(8)
                }
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .overlay(alignment: .topTrailing) {
                    Button {
                        watching.forget(card.entry.key)
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.white)
                            .frame(width: 28, height: 28)
                            .background(.black.opacity(0.6), in: Circle())
                    }
                    .buttonStyle(.plain)
                    .padding(6)
                    .accessibilityLabel("Quitar \(card.name) de Seguir viendo")
                }
            VStack(alignment: .leading, spacing: 2) {
                Text(card.name.wrapFriendly).font(.caption).lineLimit(2)
                if !card.detail.isEmpty {
                    Text(card.detail).font(.caption2).foregroundStyle(Theme.textSecondary).lineLimit(2)
                }
            }
        }
        .frame(width: 112, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Seguir viendo \(card.name)\(card.detail.isEmpty ? "" : ", \(card.detail)")")
    }
}
