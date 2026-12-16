import SwiftUI

enum LibrarySort: String, CaseIterable, Identifiable {
    case name, year, rating
    var id: String { rawValue }
    var label: String {
        switch self {
        case .name: return "Nombre"
        case .year: return "Año"
        case .rating: return "Valoración"
        }
    }
}

/// Destino al pulsar una carátula o una fila: un torrent entero o un archivo concreto de una colección.
enum LibraryRoute: Hashable {
    case torrent(RDTorrent)
    /// Ficha del título (series: lista de todos sus episodios de Cinemeta)
    case title(MetaPreview)
    case file(name: String, link: String, imdbId: String, type: MediaType, progressKey: String)
    /// Una película dentro de un torrent con varias (colección): detalle centrado en su archivo
    case fileDetail(RDTorrent, fileId: Int, meta: MetaPreview)
    /// Sin conexión: un archivo guardado en el dispositivo, o los archivos guardados de un título
    case offlineFile(OfflineItem)
    case offlineTitle(MetaPreview)
    /// Seguir viendo: vuelve a abrir el reproductor en un archivo que se dejó a medias
    case resume(WatchEntry)
}

/// Torrent (y archivo, si es una colección) que se está asociando a mano.
struct AssignTarget: Identifiable {
    let id = UUID()
    let torrent: RDTorrent
    let fileId: Int?
}

/// Biblioteca con carátulas: torrents identificados (y archivos de colecciones) y los demás en "Sin identificar".
struct BibliotecaView: View {
    @ObservedObject private var index = LibraryIndex.shared
    @ObservedObject private var offline = OfflineStore.shared
    @ObservedObject private var cast = CastStore.shared
    @ObservedObject private var network = Network.shared
    /// Tipo compartido con Explorar (como settings.mediaType en la web)
    @AppStorage("mediaType") private var typeRaw = MediaType.movie.rawValue
    @AppStorage("libraryQuery") private var query = ""
    @AppStorage("librarySort") private var sortRaw = LibrarySort.name.rawValue
    @State private var torrents: [RDTorrent] = []
    /// Detalle de los torrents con archivos asociados (para saber sus vídeos y enlaces)
    @State private var infos: [String: RDTorrentInfo] = [:]
    @State private var loading = false
    @State private var errorText: String?
    @State private var assigning: AssignTarget?

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 3)

    private var type: MediaType { MediaType(rawValue: typeRaw) ?? .movie }
    private var sort: LibrarySort { LibrarySort(rawValue: sortRaw) ?? .name }
    private var words: [String] { query.lowercased().split(separator: " ").map(String.init) }

    private struct Entry: Identifiable {
        let id: String
        let meta: MetaPreview
        let route: LibraryRoute
        let torrent: RDTorrent
        let fileId: Int?
    }

    private var entries: [Entry] {
        var all: [Entry] = []
        for t in torrents {
            if let m = index.identified[t.hash.lowercased()] {
                // Una serie abre su ficha con todos los episodios; una película abre su torrent
                let route: LibraryRoute = m.type == .series ? .title(m) : .torrent(t)
                all.append(Entry(id: "t:\(t.id)", meta: m, route: route, torrent: t, fileId: nil))
            }
        }
        for (key, m) in index.fileIdentified {
            let parts = key.split(separator: "|")
            guard parts.count == 2, let fileId = Int(parts[1]),
                  let t = torrents.first(where: { $0.hash.lowercased() == String(parts[0]) }),
                  let info = infos[t.hash.lowercased()],
                  let f = info.files.first(where: { $0.id == fileId }),
                  let link = info.linkByFile[fileId] else { continue }
            let name = (f.path as NSString).lastPathComponent
            // Una película de una colección abre su detalle (como las demás películas); un episodio se reproduce
            let route: LibraryRoute = m.type == .movie
                ? .fileDetail(t, fileId: fileId, meta: m)
                : .file(name: name, link: link, imdbId: m.id, type: m.type, progressKey: "\(parts[0])|\(fileId)")
            all.append(Entry(id: "f:\(key)", meta: m, route: route, torrent: t, fileId: fileId))
        }
        var seen = Set<String>()
        var out: [Entry] = []
        for e in all where e.meta.type == type {
            let name = e.meta.name.lowercased()
            guard words.allSatisfy({ name.contains($0) }) else { continue }
            guard seen.insert("\(e.meta.type.rawValue):\(e.meta.id)").inserted else { continue }
            out.append(e)
        }
        return out.sorted(by: sortPredicate)
    }

    /// Torrents sin identificar. Los que tienen todos sus vídeos asociados a archivos no aparecen.
    private var unidentified: [RDTorrent] {
        torrents.filter { t in
            let h = t.hash.lowercased()
            guard index.attempted.contains(h), index.identified[h] == nil, !fullyMapped(t) else { return false }
            let f = t.filename.lowercased()
            return words.allSatisfy { f.contains($0) }
        }
    }

    private func fullyMapped(_ t: RDTorrent) -> Bool {
        let h = t.hash.lowercased()
        guard let info = infos[h] else { return false }
        let videos = info.files.filter { isVideoPath($0.path) }
        return !videos.isEmpty && videos.allSatisfy { index.fileIdentified["\(h)|\($0.id)"] != nil }
    }

    private var pending: Int { torrents.filter { !index.attempted.contains($0.hash.lowercased()) }.count }

    private func sortPredicate(_ a: Entry, _ b: Entry) -> Bool {
        switch sort {
        case .name:
            return a.meta.name.localizedCompare(b.meta.name) == .orderedAscending
        case .rating:
            return (Double(a.meta.imdbRating ?? "") ?? 0) > (Double(b.meta.imdbRating ?? "") ?? 0)
        case .year:
            return (Int((a.meta.releaseInfo ?? "").prefix(4)) ?? 0) > (Int((b.meta.releaseInfo ?? "").prefix(4)) ?? 0)
        }
    }

    /// Pila de navegación de la pestaña (la vacía ContentView para volver a la pantalla principal)
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                // Lo que está a medias del tipo elegido; al buscar se oculta
                if words.isEmpty {
                    ContinueWatchingRow(hashes: Set(torrents.map { $0.hash.lowercased() }), online: network.online, type: type)
                        .padding(.top, 8)
                }
                // Sin conexión no se consulta Real-Debrid: solo lo guardado en el dispositivo
                if !network.online {
                    OfflineLibraryView(type: type, words: words, sort: sort)
                        .padding(.vertical, 8)
                } else {
                VStack(alignment: .leading, spacing: 16) {
                    if let errorText {
                        ErrorNotice(message: errorText).padding(.horizontal, 16)
                    }
                    if pending > 0 {
                        Text("Identificando \(pending)…")
                            .font(.caption)
                            .foregroundStyle(Theme.textSecondary)
                            .padding(.horizontal)
                    }
                    if entries.isEmpty && pending == 0 && !loading {
                        ContentUnavailableView(type == .movie ? "Sin películas" : "Sin series",
                                               systemImage: "books.vertical",
                                               description: Text("Los torrents identificados aparecen aquí con su carátula."))
                            .padding(.top, 40)
                    } else {
                        LazyVGrid(columns: columns, spacing: 16) {
                            ForEach(entries) { e in
                                NavigationLink(value: e.route) {
                                    PosterCard(meta: e.meta,
                                               offline: offlineDone(e.torrent.hash),
                                               downloading: downloadPercent(e.torrent.hash),
                                               casted: isCasted(e),
                                               onEdit: { assigning = AssignTarget(torrent: e.torrent, fileId: e.fileId) })
                                }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    Button("Cambiar título", systemImage: "pencil") {
                                        assigning = AssignTarget(torrent: e.torrent, fileId: e.fileId)
                                    }
                                }
                            }
                        }
                        .padding(.horizontal, 16)
                    }
                    if !unidentified.isEmpty {
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Sin identificar (\(unidentified.count))")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Theme.textSecondary)
                                .padding(.horizontal, 16)
                                .padding(.bottom, 8)
                            ForEach(unidentified) { t in
                                HStack(spacing: 12) {
                                    NavigationLink(value: LibraryRoute.torrent(t)) {
                                        Text(t.filename.wrapFriendly).font(.subheadline).lineLimit(2)
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                    }
                                    .buttonStyle(.plain)
                                    Button {
                                        assigning = AssignTarget(torrent: t, fileId: nil)
                                    } label: {
                                        Label("Asociar", systemImage: "magnifyingglass")
                                            .labelStyle(.iconOnly)
                                            .font(.body)
                                            .foregroundStyle(Theme.accent)
                                            .frame(width: 36, height: 36)
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityLabel("Asociar título")
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 12)
                                Divider().padding(.leading, 16)
                            }
                        }
                    }
                }
                .padding(.vertical, 8)
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) { header }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: LibraryRoute.self) { route in
                switch route {
                case .torrent(let t):
                    TorrentDetailView(torrent: t, meta: index.identified[t.hash.lowercased()])
                case .title(let m):
                    TitleView(meta: m)
                case .offlineFile(let item):
                    PlayFileView(title: item.title, directURL: item.localURL, progressKey: "offline|\(item.id)")
                case .offlineTitle(let m):
                    OfflineTitleView(meta: m)
                case .resume(let e):
                    PlayFileView(title: e.title, link: e.link,
                                 directURL: ContinueWatchingRow.offlineItem(e, in: offline.items)?.localURL
                                     ?? e.directURL.flatMap { URL(string: $0) },
                                 imdbId: e.imdbId, mediaType: e.mediaType, progressKey: e.key)
                case .fileDetail(let t, let fileId, let m):
                    TorrentDetailView(torrent: t, meta: m, fileId: fileId)
                case .file(let name, let link, let imdbId, let type, let progressKey):
                    PlayFileView(title: name, link: link, imdbId: imdbId, mediaType: type, progressKey: progressKey)
                }
            }
            .sheet(item: $assigning, onDismiss: { Task { await loadInfos(); await index.fillRatings() } }) { target in
                AssignTitleView(torrent: target.torrent, fileId: target.fileId)
            }
            .refreshable { await refresh() }
            .onAppear { Task { await refresh() } }
            // Al volver la conexión se carga la biblioteca completa
            .onChange(of: network.online) { _, online in
                if online { Task { await refresh() } }
            }
            .themed()
        }
        // Las pantallas apiladas heredan el color de aquí (la barra inferior cambia el suyo)
        .tint(Theme.accent)
    }

    private var header: some View {
        VStack(spacing: 12) {
            HStack {
                Text("Biblioteca").font(.title2.weight(.bold))
                Spacer()
                MediaTypeToolbarMenu(selection: Binding(get: { type }, set: { typeRaw = $0.rawValue }))
            }
            HStack(spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.textSecondary)
                    TextField("Buscar en la biblioteca", text: $query)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    if !query.isEmpty {
                        Button { query = "" } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.textSecondary)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .frame(height: 44)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))

                Menu {
                    Picker("Orden", selection: $sortRaw) {
                        ForEach(LibrarySort.allCases) { Text($0.label).tag($0.rawValue) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(sort.label).font(.subheadline)
                        Image(systemName: "chevron.up.chevron.down").font(.caption2)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 44)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .background(Theme.background)
    }

    /// Torrents enviados a DMM Cast (hash en minúsculas)
    private var castedHashes: Set<String> { Set(cast.records.map { $0.hash.lowercased() }) }

    /// Series con algún episodio enviado a Cast (puede venir de otro torrent distinto al de la tarjeta)
    private var castedImdbIds: Set<String> { Set(cast.records.map { $0.imdbId }) }

    private func isCasted(_ e: Entry) -> Bool {
        castedHashes.contains(e.torrent.hash.lowercased()) || (e.meta.type == .series && castedImdbIds.contains(e.meta.id))
    }

    private func offlineDone(_ hash: String) -> Bool {
        let prefix = hash.lowercased() + "|"
        return offline.items.contains { $0.key.hasPrefix(prefix) }
    }

    private func downloadPercent(_ hash: String) -> Int? {
        let prefix = hash.lowercased() + "|"
        guard let d = offline.running.first(where: { $0.key.hasPrefix(prefix) && $0.error == nil }) else { return nil }
        return Int(d.progress * 100)
    }

    private func refresh() async {
        guard !loading, network.online else { return }
        loading = true
        errorText = nil
        defer { loading = false }
        do {
            torrents = try await RealDebridAPI.shared.torrents()
        } catch {
            errorText = error.userMessage
            return
        }
        CastStore.shared.pruneCasts(keeping: Set(torrents.map { $0.hash.lowercased() }))
        await index.identify(torrents, casts: CastStore.shared.records)
        await loadInfos()
        await index.fillRatings()
    }

    /// Carga el detalle de los torrents con archivos asociados (una sola vez por torrent).
    private func loadInfos() async {
        let withFiles = Set(index.fileIdentified.keys.compactMap { $0.split(separator: "|").first.map { String($0) } })
        for t in torrents {
            let h = t.hash.lowercased()
            guard withFiles.contains(h), infos[h] == nil else { continue }
            if let info = try? await RealDebridAPI.shared.torrentInfo(id: t.id) {
                infos[h] = info
            }
        }
    }
}

/// Carátula de la biblioteca: insignia de DMM Cast arriba, lápiz para editar la identificación abajo a la
/// derecha, y debajo, el estado de descarga sin conexión antes del año y la valoración a la derecha.
struct PosterCard: View {
    let meta: MetaPreview
    var offline: Bool = false
    var downloading: Int?
    var casted: Bool = false
    var onEdit: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            PosterImage(url: meta.poster)
                .overlay(alignment: .topTrailing) {
                    if casted {
                        CastIcon(size: 12, color: .white)
                            .padding(5)
                            .background(Color.purple.opacity(0.85), in: Circle())
                            .padding(6)
                            .accessibilityLabel("Enviado a DMM Cast")
                    }
                }
                .overlay(alignment: .bottomTrailing) {
                    if let onEdit {
                        Button(action: onEdit) {
                            Image(systemName: "pencil")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.white)
                                .frame(width: 28, height: 28)
                                .background(.black.opacity(0.6), in: Circle())
                        }
                        .buttonStyle(.plain)
                        .padding(6)
                        .accessibilityLabel("Editar título")
                    }
                }
            VStack(alignment: .leading, spacing: 2) {
            // Primero el título; debajo, el estado sin conexión y el año a la izquierda, y la valoración a la derecha
            Text(meta.name).font(.caption).lineLimit(2)
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                if let downloading {
                    Text("\(downloading)%")
                        .foregroundStyle(Theme.accent)
                } else if offline {
                    Image(systemName: "internaldrive.fill")
                        .foregroundStyle(Theme.accent)
                        .accessibilityLabel("Disponible sin conexión")
                }
                if let year = meta.releaseInfo { Text(year).lineLimit(1) }
                Spacer(minLength: 0)
                if let rating = meta.imdbRating, !rating.isEmpty {
                    RatingText(rating: rating)
                }
            }
            .font(.caption2)
            .foregroundStyle(Theme.textSecondary)
            }
        }
    }
}
