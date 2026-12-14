import SwiftUI

/// Lista de torrents de Real-Debrid (Archivos). Se usa en Biblioteca y en Fuentes.
struct TorrentListView: View {
    @State private var torrents: [RDTorrent] = []
    @State private var loading = false
    @State private var errorText: String?

    var body: some View {
        List(torrents) { t in
            NavigationLink(value: t) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(t.filename.wrapFriendly).lineLimit(2)
                    Text("\(ByteCountFormatter.string(fromByteCount: t.bytes, countStyle: .file)) · \(t.status)")
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                }
            }
        }
        .overlay {
            if loading && torrents.isEmpty { ProgressView() }
            if let errorText, torrents.isEmpty { Text(errorText).foregroundStyle(.red).padding() }
        }
        .navigationDestination(for: RDTorrent.self) { t in
            TorrentDetailView(torrent: t, meta: LibraryIndex.shared.identified[t.hash.lowercased()])
        }
        .refreshable { await load() }
        .task { await load() }
        .themed()
    }

    private func load() async {
        loading = true
        errorText = nil
        defer { loading = false }
        do {
            torrents = try await RealDebridAPI.shared.torrents()
        } catch {
            errorText = error.localizedDescription
        }
    }
}
