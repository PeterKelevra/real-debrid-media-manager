import SwiftUI

/// Error con un mensaje para el usuario.
struct TitleError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Ordenación de los torrents (como la web).
enum SourceSort: String, CaseIterable, Identifiable {
    case quality, seeders, size
    var id: String { rawValue }
    var label: String {
        switch self {
        case .quality: return "Calidad"
        case .seeders: return "Seeds"
        case .size: return "Tamaño"
        }
    }
}

/// Pantalla de un episodio (se abre como una pantalla nueva, para que volver regrese a la lista).
struct EpisodeRoute: Hashable {
    let season: Int
    let episode: Int
}

/// Fuente de los torrents: todos, en caché de RD, o solo los que ya tienes en tu Real-Debrid.
enum SourceFilter: String, CaseIterable, Identifiable {
    case all, cached, library
    var id: String { rawValue }
    var label: String {
        switch self {
        case .all: return "Todos"
        case .cached: return "En RD"
        case .library: return "En biblioteca"
        }
    }
}

/// Vídeo a reproducir desde la ficha.
struct PlayTarget: Identifiable {
    let id = UUID()
    let name: String
    let link: String
    /// Id para buscar subtítulos (tt123 o tt123:temporada:episodio)
    var subtitleId: String? = nil
    /// Clave estable del archivo (para retomar la posición)
    var progressKey: String? = nil
}

/// Ficha de un título como la web: fondo difuminado, carátula, descripción, temporadas y episodios (series),
/// y el listado de torrents con filtros (RD, calidad, texto, orden) y acciones Ver, Cast, Añadir, Detalle y Borrar.
struct TitleView: View {
    let meta: MetaPreview

    @State private var detail: MetaDetail?
    @State private var errorText: String?
    @ObservedObject private var network = Network.shared
    @State private var season: Int?
    @State private var episode: Int?
    /// Pantalla de un episodio abierta desde la lista (volver regresa a la lista)
    private let isEpisodeScreen: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var sources: [TorrentResult] = []
    @State private var sourcesLoading = false
    @State private var sourcesError: String?
    /// Torrents de Real-Debrid por hash (para saber cuáles ya están en la biblioteca)
    @State private var library: [String: RDTorrent] = [:]
    /// Ficheros seleccionados/total y tamaño de los seleccionados (suma), de los torrents que ya tienes (hash en minúsculas)
    @State private var fileCounts: [String: (text: String, size: String)] = [:]
    /// Todos los torrents de tu Real-Debrid por hash (un mismo pack puede estar añadido varias veces)
    @State private var libraryAll: [String: [RDTorrent]] = [:]
    /// Por id de torrent: rutas de sus ficheros seleccionados (en minúsculas) y total de ficheros
    @State private var selectedPaths: [String: (paths: [String], total: Int)] = [:]
    /// Por id de torrent: ficheros seleccionados/total y tamaño de los seleccionados
    @State private var countsById: [String: (text: String, size: String)] = [:]
    /// Filtro de fuente recordado (Todos / En RD / En biblioteca)
    @AppStorage("sourceFilter") private var sourceFilter: SourceFilter = .all
    /// Último filtro de calidad elegido (se recuerda al volver a entrar)
    @AppStorage("streamQuality") private var qualityRaw = ""
    private var quality: String? {
        get { qualityRaw.isEmpty ? nil : qualityRaw }
        nonmutating set { qualityRaw = newValue ?? "" }
    }
    /// Calidad guardada solo si este título la tiene; si no, se muestran todas
    private var activeQuality: String? {
        guard let q = quality, availableQualities.contains(q) else { return nil }
        return q
    }
    @ObservedObject private var offline = OfflineStore.shared
    @State private var text = ""
    @AppStorage("streamSort") private var sortRaw = SourceSort.quality.rawValue
    @State private var picked: TorrentResult?
    /// Torrents de tu Real-Debrid de esta serie (identificados o enviados a Cast)
    @State private var seriesTorrents: [SeriesTorrent] = []
    /// Episodios de esta serie que tienes en tu Real-Debrid ("temporada:episodio")
    private var libraryEpisodes: [String: LibraryEpisodeRef] { SeriesLibrary.episodeFiles(seriesTorrents) }
    /// Todos los archivos que tienes de cada episodio (uno por torrent que lo contenga)
    private var episodeFiles: [String: [LibraryEpisodeRef]] { SeriesLibrary.allEpisodeFiles(seriesTorrents) }
    /// Episodios enviados a Cast (los de torrents enviados que contienen el capítulo)
    private var castEpisodeSet: Set<String> { SeriesLibrary.castEpisodes(seriesTorrents) }
    @State private var detailTorrent: RDTorrent?
    @State private var playTarget: PlayTarget?
    @State private var message: String?
    @State private var working = false
    @ObservedObject private var cast = CastStore.shared
    @AppStorage("castEnabled") private var castEnabled = false

    init(meta: MetaPreview, season: Int? = nil, episode: Int? = nil) {
        self.meta = meta
        _season = State(initialValue: season)
        _episode = State(initialValue: episode)
        isEpisodeScreen = episode != nil
    }

    private var sort: SourceSort { SourceSort(rawValue: sortRaw) ?? .quality }
    private var isSeries: Bool { meta.type == .series }

    /// Id que se consulta en las fuentes: el título, o el episodio elegido (tt:temporada:episodio).
    private var streamId: String? {
        if isSeries {
            guard let season, let episode else { return nil }
            return "\(meta.id):\(season):\(episode)"
        }
        return meta.id
    }

    private var seasons: [Int] {
        Array(Set((detail?.videos ?? []).map(\.season).filter { $0 > 0 })).sorted()
    }

    private var episodesOfSeason: [MetaVideo] {
        (detail?.videos ?? []).filter { $0.season == season }.sorted { $0.episode < $1.episode }
    }

    private var episodeName: String? {
        guard let episode else { return nil }
        let v = episodesOfSeason.first { $0.episode == episode }
        return v?.name ?? v?.title ?? "Episodio \(episode)"
    }

    private var words: [String] { text.lowercased().split(whereSeparator: \.isWhitespace).map(String.init) }

    /// Torrents tras los filtros de RD y texto (la calidad se aplica en `listed`).
    /// Torrents de tu Real-Debrid de esta serie (de la temporada elegida) como filas de la lista
    private var seriesRows: [TorrentResult] {
        seriesTorrents
            .filter { st in
                // En la pantalla de un episodio, solo los torrents que contienen ese episodio
                if let season, let episode { return st.episodes.keys.contains("\(season):\(episode)") }
                guard let season else { return true }
                return st.episodes.keys.contains { $0.hasPrefix("\(season):") }
            }
            .map { st in
                let (quality, rank) = Sources.parseQuality(st.torrent.filename)
                return TorrentResult(hash: st.torrent.hash.lowercased(), title: st.torrent.filename, filename: nil,
                                     quality: quality, qualityRank: rank, seeders: 0, size: Double(st.selectedBytes),
                                     sizeLabel: "", source: "", languages: "", cachedHint: false)
            }
    }

    private var shown: [TorrentResult] {
        switch sourceFilter {
        case .all: return sources
        case .cached: return sources.filter(\.cachedHint)
        case .library:
            // En biblioteca: los torrents que tienes en tu Real-Debrid, aunque el addon no los devuelva
            let inSources = sources.filter { libOf($0) != nil }
            let hashes = Set(inSources.map { $0.hash.lowercased() })
            return inSources + seriesRows.filter { !hashes.contains($0.hash) }
        }
    }

    private var availableQualities: [String] {
        ["4K", "1080p", "720p", "SD"].filter { q in sources.contains { $0.quality == q } }
    }

    private var listed: [TorrentResult] {
        let filtered = shown.filter { r in
            if let activeQuality, r.quality != activeQuality { return false }
            if words.isEmpty { return true }
            let hay = "\(r.title) \(r.filename ?? "") \(r.source) \(r.languages)".lowercased()
            return words.allSatisfy { hay.contains($0) }
        }
        switch sort {
        case .quality:
            return filtered.sorted { ($0.cachedHint ? 1 : 0, $0.qualityRank, $0.seeders) > ($1.cachedHint ? 1 : 0, $1.qualityRank, $1.seeders) }
        case .seeders:
            return filtered.sorted { $0.seeders > $1.seeders }
        case .size:
            return filtered.sorted { $0.size > $1.size }
        }
    }

    private var showSources: Bool { !isSeries || episode != nil }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if isSeries {
                    seasonSection
                }
                if showSources {
                    sourcesSection
                }
                if let errorText {
                    ErrorNotice(message: errorText, need: "La ficha necesita conexión a internet.")
                }
            }
            .padding()
        }
        .background(alignment: .top) { backdrop }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // El título va en la barra, junto al botón de volver, para dejar más sitio a la ficha
            ToolbarItem(placement: .principal) {
                Text(detail?.name ?? meta.name)
                    .font(.headline)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .navigationDestination(for: EpisodeRoute.self) { r in
            TitleView(meta: meta, season: r.season, episode: r.episode)
        }
        .themed()
        .task { await load() }
        // Al volver la conexión se carga lo que se quedó a medias
        .onChange(of: network.online) { _, online in
            guard online else { return }
            Task {
                if detail == nil || errorText != nil { await load() }
                await loadLibrary()
                await loadSeriesLibrary()
                if sources.isEmpty { await loadSources() }
            }
        }
        .task {
            // Las marcas de Cast salen de lo que DMM tiene: al abrir una serie se sincroniza si DMM Cast está activo
            if isSeries && castEnabled && !isEpisodeScreen { await cast.sync() }
        }
        .task { await loadLibrary() }
        .task { await loadSeriesLibrary() }
        .task(id: streamId ?? "") { await loadSources() }
        // También cuando llega (o cambia) tu biblioteca: si los torrents se cargan después que los resultados,
        // sin esto no se sabría qué archivos tiene seleccionados cada uno
        .task(id: "\(sources.count)|\(libraryAll.values.reduce(0) { $0 + $1.count })") { await loadFileCounts() }
        .sheet(item: $picked) { r in
            optionsSheet(r)
                .presentationDetents([.height(420)])
                .presentationDragIndicator(.visible)
        }
        // Al cerrar el detalle de un torrent puede haberse eliminado o reinsertado: la lista se pone al día
        .sheet(item: $detailTorrent, onDismiss: { Task { await refreshAfterDetail() } }) { t in
            NavigationStack {
                TorrentDetailView(torrent: t, meta: meta)
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) {
                            Button {
                                detailTorrent = nil
                            } label: {
                                Label("Volver", systemImage: "chevron.left")
                            }
                        }
                    }
            }
        }
        .fullScreenCover(item: $playTarget) { t in
            NavigationStack {
                PlayFileView(title: t.name, link: t.link, imdbId: t.subtitleId ?? meta.id, mediaType: meta.type,
                             progressKey: t.progressKey)
            }
        }
    }

    // MARK: - Cabecera

    private var header: some View {
        HStack(alignment: .top, spacing: 14) {
            PosterImage(url: detail?.poster ?? meta.poster, cornerRadius: 12)
                .frame(width: 120, height: 180)
                .clipShape(RoundedRectangle(cornerRadius: 12))

            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    if let year = detail?.releaseInfo ?? meta.releaseInfo { Text(year) }
                    if let runtime = detail?.runtime { Text("· \(runtime)") }
                    if let rating = detail?.imdbRating ?? meta.imdbRating {
                        Label(rating, systemImage: "star.fill").labelStyle(.titleAndIcon)
                    }
                }
                .font(.caption)
                .foregroundStyle(Theme.textSecondary)
                if let description = detail?.description {
                    Text(description)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(4)
                }
                if let genres = detail?.genres, !genres.isEmpty {
                    Text(genres.prefix(3).joined(separator: " · "))
                        .font(.caption2)
                        .foregroundStyle(Theme.textSecondary)
                }
                // Como en la web: enlace a la ficha del título en IMDb
                if meta.id.hasPrefix("tt"), let url = URL(string: "https://www.imdb.com/title/\(meta.id)/") {
                    Link("Ver en IMDb", destination: url)
                        .font(.caption)
                        .foregroundStyle(Color(red: 0xfb / 255, green: 0xbf / 255, blue: 0x24 / 255))
                }
            }
        }
    }

    // MARK: - Series: temporadas y episodios

    @ViewBuilder
    private var seasonSection: some View {
        if seasons.isEmpty {
            EmptyView()
        } else {
            VStack(alignment: .leading, spacing: 12) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(seasons, id: \.self) { s in
                            chip("T\(s)", active: s == season) {
                                season = s
                                episode = nil
                                UserDefaults.standard.set(s, forKey: seasonKey)
                            }
                        }
                    }
                }
                if let episode {
                    VStack(alignment: .leading, spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("T\(season ?? 0) · E\(episode)")
                                .font(.caption)
                                .foregroundStyle(Theme.accent)
                            Text(episodeName ?? "")
                                .font(.subheadline.weight(.medium))
                                .lineLimit(2)
                        }
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                } else {
                    VStack(spacing: 0) {
                        ForEach(episodesOfSeason, id: \.id) { e in
                            episodeRow(e)
                            Divider()
                        }
                    }
                }
            }
        }
    }

    /// Un capítulo: miniatura, título y sinopsis (tocarlo abre su detalle) y, debajo, una fila por archivo
    /// que tienes de ese capítulo, con su botón de reproducir.
    private func episodeRow(_ e: MetaVideo) -> some View {
        let mine = episodeFiles[episodeKey(e.episode)] ?? []
        let anyFileCasted = mine.contains { fileCasted($0, episode: e.episode) }
        return VStack(alignment: .leading, spacing: 8) {
            NavigationLink(value: EpisodeRoute(season: season ?? 0, episode: e.episode)) {
                HStack(alignment: .top, spacing: 12) {
                    Theme.card
                        .frame(width: 120, height: 68)
                        .overlay {
                            if let thumbnail = e.thumbnail, let url = URL(string: thumbnail) {
                                AsyncImage(url: url) { image in
                                    image.resizable().scaledToFill()
                                } placeholder: {
                                    Color.clear
                                }
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                    VStack(alignment: .leading, spacing: 3) {
                        Text("\(e.episode). \(e.name ?? e.title ?? "Episodio \(e.episode)")")
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(2)
                        HStack(spacing: 8) {
                            if let released = e.released, let date = Self.dateFormatter.date(from: released) {
                                Text(date.formatted(date: .abbreviated, time: .omitted))
                            }
                            // La marca va en el archivo enviado; aquí solo si el envío no es de ninguno de tus archivos
                            if isCasted(e.episode) && !anyFileCasted { CastBadgeView() }
                            if mine.count > 1 { Text("\(mine.count) versiones") }
                        }
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                        if let overview = e.overview, !overview.isEmpty {
                            Text(overview)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(3)
                                .multilineTextAlignment(.leading)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            ForEach(Array(mine.enumerated()), id: \.element.progressKey) { i, ref in
                fileRow(ref, episode: e.episode)
                    // Fondo alterno muy suave para distinguir las versiones de un mismo capítulo
                    .background(Color.white.opacity(i % 2 == 0 ? 0.06 : 0.025), in: RoundedRectangle(cornerRadius: 12))
            }
            // Descargas en curso de este capítulo cuyo archivo ya no está entre los tuyos
            ForEach(downloadsOf(episodeNumber: e.episode).filter { d in !mine.contains { $0.progressKey == d.key } }) { d in
                HStack(spacing: 6) {
                    ProgressView(value: d.progress).tint(Theme.accent)
                    Text("\(d.paused ? "En pausa" : "Descargando") \(Int(d.progress * 100))%").monospacedDigit()
                }
                .font(.caption2)
                .foregroundStyle(Theme.accent)
            }
        }
        .padding(.vertical, 12)
    }

    /// Fila de un archivo del capítulo: nombre en una línea, debajo su información, y el botón de reproducir a la derecha.
    private func fileRow(_ ref: LibraryEpisodeRef, episode episodeNumber: Int) -> some View {
        let quality = Sources.parseQuality(ref.name).0
        let download = offline.download(ref.progressKey)
        return HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(ref.name)
                    .font(.footnote)
                    .lineLimit(1)
                    .truncationMode(.middle)
                HStack(spacing: 6) {
                    if quality != "?" && !quality.isEmpty {
                        Text(quality)
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .overlay(RoundedRectangle(cornerRadius: 4).stroke(Theme.textSecondary, lineWidth: 1))
                    }
                    Text(ByteCountFormatter.string(fromByteCount: ref.bytes, countStyle: .file))
                    if offline.saved(ref.progressKey) != nil {
                        Image(systemName: "internaldrive.fill")
                            .foregroundStyle(Theme.accent)
                            .accessibilityLabel("Disponible sin conexión")
                    }
                    if fileCasted(ref, episode: episodeNumber) { CastBadgeView() }
                    if let download {
                        Text("\(download.paused ? "En pausa" : "Descargando") \(Int(download.progress * 100))%")
                            .monospacedDigit()
                            .foregroundStyle(Theme.accent)
                    }
                }
                .font(.caption2)
                .foregroundStyle(Theme.textSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            // Tocar el archivo (fuera del play) abre el detalle de su torrent
            .onTapGesture {
                detailTorrent = seriesTorrents.first { $0.torrent.hash.lowercased() == ref.hash }?.torrent
            }
            Button {
                playTarget = PlayTarget(name: ref.name, link: ref.link, subtitleId: "\(meta.id):\(season ?? 0):\(episodeNumber)",
                                        progressKey: ref.progressKey)
            } label: {
                Image(systemName: "play.fill")
                    .font(.footnote)
                    .frame(width: 38, height: 38)
                    .background(Theme.accent, in: Circle())
                    .foregroundStyle(.black)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Reproducir")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
    }

    /// El archivo enviado a Cast: el envío de su torrent lleva la clave de este capítulo o el nombre del archivo.
    /// Si el envío no dice qué capítulo es (sin claves de episodio), cuenta el torrent entero.
    private func fileCasted(_ ref: LibraryEpisodeRef, episode episodeNumber: Int) -> Bool {
        let records = cast.records.filter { $0.hash.lowercased() == ref.hash }
        guard !records.isEmpty else { return false }
        let isEpisodeKey = { (k: String) in k.split(separator: ":").count >= 3 }
        let suffix = ":\(season ?? 0):\(episodeNumber)"
        if records.contains(where: { c in c.file == ref.name || c.keys.contains { isEpisodeKey($0) && $0.hasSuffix(suffix) } }) { return true }
        return !records.contains { $0.keys.contains(where: isEpisodeKey) }
    }

    private func episodeKey(_ episodeNumber: Int) -> String {
        "\(season ?? 0):\(episodeNumber)"
    }

    /// El episodio está enviado a DMM Cast (su clave es tt:temporada:episodio).
    private func isCasted(_ episodeNumber: Int) -> Bool {
        let key = "\(season ?? 0):\(episodeNumber)"
        return castEpisodeSet.contains(key) || cast.castedEpisodes(for: meta.id).contains(key)
    }

    /// Descarga en curso de un archivo de este torrent (clave "hash|fileId").
    private func downloadOf(_ hash: String) -> RunningDownload? {
        let prefix = hash.lowercased() + "|"
        return offline.running.first { $0.key.lowercased().hasPrefix(prefix) && $0.error == nil }
    }

    /// Todas las descargas en curso de este episodio: pueden venir de torrents distintos del mismo capítulo.
    private func downloadsOf(episodeNumber: Int) -> [RunningDownload] {
        let hashes = Set(seriesTorrents.map { $0.torrent.hash.lowercased() })
        let ref = libraryEpisodes[episodeKey(episodeNumber)]
        return offline.running.filter { d in
            guard d.error == nil else { return false }
            if let ref, d.key == ref.progressKey { return true }
            let hash = String(d.key.lowercased().split(separator: "|").first ?? "")
            guard hashes.contains(hash), let p = SeriesLibrary.parse(d.title) else { return false }
            return p.season == (season ?? 0) && p.episode == episodeNumber
        }
    }

    private static let dateFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    // MARK: - Torrents

    @ViewBuilder
    private var sourcesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Menu {
                    Picker("Fuente", selection: $sourceFilter) {
                        ForEach(SourceFilter.allCases) { Text($0.label).tag($0) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(sourceFilter.label).font(.subheadline)
                        Image(systemName: "chevron.up.chevron.down").font(.caption2)
                    }
                    .foregroundStyle(Theme.accent)
                    .padding(.horizontal, 10)
                    .frame(height: 40)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                }
                Text("Torrents\(sources.isEmpty ? "" : " (\(listed.count)\(listed.count != shown.count ? " de \(shown.count)" : ""))")")
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Menu {
                    Picker("Orden", selection: $sortRaw) {
                        ForEach(SourceSort.allCases) { Text($0.label).tag($0.rawValue) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(sort.label).font(.subheadline)
                        Image(systemName: "chevron.up.chevron.down").font(.caption2)
                    }
                    .foregroundStyle(Theme.accent)
                    .padding(.horizontal, 10)
                    .frame(height: 40)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                }
            }
            if availableQualities.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("Todas", active: activeQuality == nil) { quality = nil }
                        ForEach(availableQualities, id: \.self) { q in
                            chip(q, active: activeQuality == q) { quality = q }
                        }
                    }
                }
            }
            if !sources.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.textSecondary)
                    TextField("Filtrar: castellano, x265, multi…", text: $text)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    if !text.isEmpty {
                        Button { text = "" } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.textSecondary)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .frame(height: 40)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
            }

            if sourcesLoading {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 8)
            } else if let sourcesError {
                ErrorNotice(message: sourcesError, need: "Buscar torrents necesita conexión a internet.")
            } else if sources.isEmpty {
                emptyNotice("No se encontraron torrents", "Los buscadores no han devuelto ningún torrent para este título.")
            } else if listed.isEmpty {
                emptyNotice("Ningún torrent coincide con los filtros", "Prueba con otro texto o con otra calidad.")
            } else {
                ForEach(listed) { r in
                    torrentCard(r)
                }
            }

            if working, let message {
                Text(message).font(.footnote).foregroundStyle(Theme.accent)
            } else if let message {
                Text(message).font(.footnote).foregroundStyle(Theme.accent)
            }
        }
    }

    /// Aviso de lista vacía: icono, título y una línea de explicación (como EmptyState de la web).
    private func emptyNotice(_ title: String, _ detail: String) -> some View {
        VStack(spacing: 6) {
            Image(systemName: "shippingbox")
                .font(.system(size: 36))
                .foregroundStyle(Theme.textSecondary.opacity(0.6))
                .padding(.bottom, 4)
            Text(title).font(.subheadline.weight(.medium))
            Text(detail)
                .font(.footnote)
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 32)
    }

    /// Pack: el addon devuelve el episodio buscado dentro de un torrent con más episodios. Devuelve el nombre del pack.
    private func packName(_ r: TorrentResult) -> String? {
        guard isSeries, let fn = r.filename else { return nil }
        let re = #"s\d{1,2}[ ._-]?e\d{1,3}"#
        let name = r.title.components(separatedBy: " · ").first ?? r.title
        guard name.range(of: re, options: [.regularExpression, .caseInsensitive]) == nil,
              fn.range(of: re, options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
        return name
    }

    private func torrentCard(_ r: TorrentResult) -> some View {
        let inLib = libOf(r)
        let counts = inLib.flatMap { countsById[$0.id] } ?? (inLib != nil ? fileCounts[r.hash.lowercased()] : nil)
        let casted = cast.records.contains { $0.hash == r.hash.lowercased() }
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                Group {
                    if let inLib {
                        // Tocar el título de un torrent que ya tienes abre su detalle
                        Button {
                            detailTorrent = inLib
                        } label: {
                            Text((packName(r) ?? r.title).wrapFriendly)
                                .font(.subheadline)
                                .lineLimit(3)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.plain)
                    } else {
                        Text((packName(r) ?? r.title).wrapFriendly)
                            .font(.subheadline)
                            .lineLimit(3)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                // El menú solo tiene opciones si lo tienes (eliminar) o si es un pack (solo este episodio)
                if inLib != nil || packName(r) != nil {
                    Button {
                        picked = r
                    } label: {
                        // No existe un símbolo de tres puntos en vertical: se gira el horizontal
                        Image(systemName: "ellipsis")
                            .rotationEffect(.degrees(90))
                            .font(.body)
                            .foregroundStyle(Theme.textSecondary)
                            .frame(width: 32, height: 32)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Más opciones")
                }
            }
            if let counts {
                Text("\(counts.text) ficheros seleccionados")
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
            }
            if let fn = r.filename, packName(r) != nil {
                Text("Episodio: \(fn) · \(r.sizeLabel)")
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
            }
            HStack(spacing: 8) {
                Text(r.quality)
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 6))
                if packName(r) == nil {
                    // En tu biblioteca: suma de los ficheros seleccionados; si no, el tamaño del addon
                    let size = counts?.size ?? r.sizeLabel
                    if !size.isEmpty { Text(size) }
                }
                Label("\(r.seeders)", systemImage: "person.fill")
                if !r.source.isEmpty { Text(r.source).lineLimit(1) }
                if !r.languages.isEmpty { Text(r.languages).lineLimit(1) }
            }
            .font(.caption)
            .foregroundStyle(Theme.textSecondary)
            if r.cachedHint || (inLib != nil && inLib?.status != "downloaded") || casted || downloadOf(r.hash) != nil {
                HStack(spacing: 6) {
                    Spacer(minLength: 0)
                    if let d = downloadOf(r.hash) {
                        Text("\(d.paused ? "En pausa" : "Descargando") \(Int(d.progress * 100))%")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(Theme.accent)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Theme.accent.opacity(0.15), in: RoundedRectangle(cornerRadius: 6))
                    }
                    if let inLib, inLib.status != "downloaded" {
                        Text("\(statusLabel(inLib.status)) \(Int(inLib.progress))%")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(Color.blue)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.blue.opacity(0.15), in: RoundedRectangle(cornerRadius: 6))
                    }
                    if casted { CastBadgeView() }
                    if r.cachedHint {
                        HStack(spacing: 4) {
                            Image(systemName: "bolt.fill")
                            Text("En RD")
                        }
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(Theme.accent)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Theme.accent.opacity(0.15), in: RoundedRectangle(cornerRadius: 6))
                    }
                }
            }
            HStack(spacing: 8) {
                actionButton("Ver", icon: "play.fill", tone: .neutral) { Task { await play(r) } }
                if casted {
                    actionButton("Quitar", icon: "", tone: .violetSoft, cast: true) {
                        Task {
                            if let record = cast.records.first(where: { $0.hash == r.hash.lowercased() }) {
                                await cast.remove(record)
                            }
                        }
                    }
                } else if castEnabled {
                    actionButton("Cast", icon: "", tone: .violet, cast: true) {
                        Task { await sendToCast(r) }
                    }
                }
                if inLib != nil {
                    actionButton("Eliminar", icon: "trash", tone: .danger) {
                        if let inLib { Task { await deleteNow(inLib) } }
                    }
                } else {
                    actionButton("Añadir", icon: "plus", tone: .solid) { Task { await add(r) } }
                }
            }
        }
        .padding(12)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
    }

    private enum Tone { case neutral, violet, green, solid, danger, violetSoft }

    private func actionButton(_ title: String, icon: String, tone: Tone, disabled: Bool = false, cast: Bool = false,
                              action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if cast {
                    CastIcon(size: 14, color: tone == .violetSoft ? .red : .white)
                } else if !icon.isEmpty {
                    Image(systemName: icon)
                }
                Text(title)
            }
            .font(.footnote.weight(.medium))
            .frame(maxWidth: .infinity)
            .frame(height: 40)
            .foregroundStyle(tone == .solid ? Color.black : (tone == .violetSoft ? Color.red : Color.white))
            .background(background(for: tone), in: RoundedRectangle(cornerRadius: 12))
            .overlay {
                if tone == .violetSoft {
                    RoundedRectangle(cornerRadius: 12).stroke(Color.red.opacity(0.3), lineWidth: 1)
                }
            }

        }
        .buttonStyle(.plain)
        .disabled(disabled || working)
        .opacity(disabled ? 0.5 : 1)
    }

    private func background(for tone: Tone) -> Color {
        switch tone {
        case .neutral: return Color.white.opacity(0.08)
        case .violet: return Color.purple.opacity(0.35)
        case .green: return Theme.accent.opacity(0.2)
        case .solid: return Theme.accent
        case .danger: return Color.red.opacity(0.2)
        case .violetSoft: return Color.purple.opacity(0.35)
        }
    }

    private func chip(_ title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(.medium))
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(active ? Theme.accent : Theme.card, in: Capsule())
                .foregroundStyle(active ? Color.black : Color.white)
        }
        .buttonStyle(.plain)
    }

    private func statusLabel(_ status: String) -> String {
        switch status {
        case "downloading": return "Descargando"
        case "waiting_files_selection": return "Esperando selección"
        case "magnet_conversion": return "Convirtiendo magnet"
        case "queued": return "En cola"
        case "uploading": return "Subiendo"
        case "compressing": return "Comprimiendo"
        case "magnet_error", "error", "virus", "dead": return "Error"
        default: return status
        }
    }

    // MARK: - Hoja de opciones de un torrent (al pulsar en el título)

    /// Opciones extra de un episodio de un pack (las demás están como botones en la tarjeta).
    /// Más opciones de un torrent: episodios de un pack y eliminar de tu Real-Debrid.
    private func optionsSheet(_ r: TorrentResult) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(r.title.wrapFriendly)
                .font(.headline)
                .lineLimit(3)
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 12)
            Divider()
            // "Solo este episodio" solo tiene sentido en un pack: en un torrent de un capítulo es lo mismo que Cast o Añadir
            if let fn = r.filename, packName(r) != nil {
                if castEnabled {
                    sheetRow("tv", "Enviar solo este episodio a DMM Cast") { Task { await sendToCast(r, onlyFilename: fn) } }
                }
                sheetRow("list.bullet", "Añadir solo este episodio") { Task { await add(r, onlyFilename: fn) } }
            }
            if let lib = libOf(r) {
                sheetRow("trash", "Eliminar de Real-Debrid", danger: true) { Task { await deleteNow(lib) } }
            }
            Spacer(minLength: 0)
        }
        .padding(.bottom, 16)
    }

    private func sheetRow(_ icon: String, _ title: String, danger: Bool = false, disabled: Bool = false,
                          action: @escaping () -> Void) -> some View {
        Button {
            picked = nil
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 400_000_000)
                action()
            }
        } label: {
            HStack(spacing: 14) {
                Image(systemName: icon)
                    .frame(width: 24)
                    .foregroundStyle(danger ? Color.red : Theme.textSecondary)
                Text(title)
                    .foregroundStyle(danger ? Color.red : Color.primary)
                Spacer()
            }
            .font(.body)
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .contentShape(Rectangle())
            .opacity(disabled ? 0.4 : 1)
        }
        .buttonStyle(.plain)
        .disabled(disabled)
    }

    // MARK: - Acciones

    /// Ejecuta una acción mostrando su estado; el mensaje final se queda visible debajo de los torrents.
    private func run(_ progress: String, _ body: () async throws -> String?) async {
        message = progress
        working = true
        defer { working = false }
        do {
            message = try await body()
        } catch {
            message = error.userMessage
        }
    }

    /// Id del torrent en Real-Debrid: el que ya existe o uno nuevo añadido ahora.
    private func ensureTorrent(_ r: TorrentResult, onlyFilename: String? = nil) async throws -> String {
        if let existing = libOf(r) { return existing.id }
        // Un pack que ya tienes con otro capítulo: se añade solo el archivo de este
        let only = onlyFilename ?? (library[r.hash.lowercased()] != nil && isSeries ? r.filename : nil)
        let id = try await RealDebridAPI.shared.addAndSelect(hash: r.hash, name: r.title, onlyFilename: only)
        await loadLibrary()
        await loadFileCounts()
        return id
    }

    /// Archivo a reproducir: el del episodio (si el torrent es un pack) o el vídeo más grande.
    private func pickFile(_ info: RDTorrentInfo, filename: String?) -> RDTorrentFile? {
        let videos = info.files.filter { $0.selected == 1 && isVideoPath($0.path) }
        if let filename, let f = videos.first(where: { ($0.path as NSString).lastPathComponent == filename }) {
            return f
        }
        return videos.max { $0.bytes < $1.bytes }
    }

    private func play(_ r: TorrentResult) async {
        await run("Preparando…") {
            let id = try await ensureTorrent(r)
            let info = try await RealDebridAPI.shared.torrentInfo(id: id)
            guard info.status == "downloaded" else {
                throw TitleError(message: "Real-Debrid aún lo está descargando. Reproducir cuando esté listo.")
            }
            guard let file = pickFile(info, filename: r.filename), let link = info.linkByFile[file.id] else {
                throw TitleError(message: "No se encontró el vídeo en este torrent.")
            }
            playTarget = PlayTarget(name: (file.path as NSString).lastPathComponent, link: link,
                                    progressKey: "\(info.hash.lowercased())|\(file.id)")
            return nil
        }
    }

    private func sendToCast(_ r: TorrentResult, onlyFilename: String? = nil) async {
        await run("Enviando a DMM Cast…") {
            let id = try await ensureTorrent(r, onlyFilename: onlyFilename)
            let info = try await RealDebridAPI.shared.torrentInfo(id: id)
            switch try await CastStore.shared.cast(info: info, imdbId: meta.id) {
            case .done:
                return "Enviado a DMM Cast. Ya aparece en Stremio."
            case .needImdb:
                return "DMM no reconoce este título."
            }
        }
    }

    private func add(_ r: TorrentResult, onlyFilename: String? = nil) async {
        await run("Añadiendo…") {
            _ = try await ensureTorrent(r, onlyFilename: onlyFilename)
            return "Añadido a tu biblioteca"
        }
    }

    /// Borra de Real-Debrid sin preguntar; antes cancela las descargas sin conexión en curso de ese torrent.
    private func deleteNow(_ t: RDTorrent) async {
        OfflineStore.shared.cancelDownloads(hash: t.hash)
        await deleteTorrent(t)
    }

    private func deleteTorrent(_ t: RDTorrent) async {
        await run("Borrando…") {
            try await RealDebridAPI.shared.deleteTorrent(id: t.id)
            await loadLibrary()
            return "Borrado de Real-Debrid"
        }
    }

    private var backdrop: some View {
        Group {
            if let background = detail?.background, let url = URL(string: background) {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFill().blur(radius: 24).opacity(0.35)
                } placeholder: {
                    Color.clear
                }
                .frame(height: 380)
                .overlay(LinearGradient(colors: [.clear, Theme.background], startPoint: .top, endPoint: .bottom))
                .clipped()
                .ignoresSafeArea(edges: .top)
            }
        }
    }

    // MARK: - Carga

    private func load() async {
        do {
            detail = try await Cinemeta.shared.meta(type: meta.type, id: meta.id)
            errorText = nil
            if isSeries, season == nil, !isEpisodeScreen {
                let remembered = UserDefaults.standard.integer(forKey: seasonKey)
                season = seasons.contains(remembered) ? remembered : seasons.first
            }
        } catch {
            errorText = error.userMessage
        }
    }

    private func loadLibrary() async {
        let torrents = (try? await RealDebridAPI.shared.torrents()) ?? []
        library = Dictionary(torrents.map { ($0.hash.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
        libraryAll = Dictionary(grouping: torrents, by: { $0.hash.lowercased() })
    }

    /// Cuenta los ficheros seleccionados de los torrents de la lista que ya están en tu Real-Debrid.
    private func loadFileCounts() async {
        let hashes = Set(sources.map { $0.hash.lowercased() })
        // Un mismo pack puede estar añadido varias veces, cada vez con un capítulo distinto: se miran todos
        for (hash, list) in libraryAll where hashes.contains(hash) {
            for torrent in list where countsById[torrent.id] == nil {
                guard let info = try? await RealDebridAPI.shared.torrentInfo(id: torrent.id) else { continue }
                let selected = info.files.filter { $0.selected == 1 }
                let bytes = selected.reduce(Int64(0)) { $0 + $1.bytes }
                selectedPaths[torrent.id] = (paths: selected.map { $0.path.lowercased() }, total: info.files.count)
                countsById[torrent.id] = (
                    text: "\(selected.count)/\(info.files.count)",
                    size: ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
                )
            }
        }
    }

    /// El torrent de tu biblioteca que corresponde a un resultado. En un pack solo cuenta si tiene seleccionado
    /// el archivo de este capítulo: tener el pack con otro capítulo no es tener este.
    private func libOf(_ r: TorrentResult) -> RDTorrent? {
        let same = libraryAll[r.hash.lowercased()] ?? []
        guard let first = same.first else { return nil }
        guard isSeries, let target = r.filename?.lowercased() else { return first }
        // Sin el detalle no se sabe qué tiene seleccionado: no se da por tuyo (borrar la copia equivocada sería peor)
        return same.first { t in
            guard let sel = selectedPaths[t.id] else { return false }
            return sel.total <= 1 || sel.paths.contains(where: { $0.hasSuffix(target) })
        }
    }

    private var seasonKey: String { "series.season.\(meta.id)" }

    /// Tras cerrar el detalle de un torrent: si se eliminó o cambió (reinsertado), desaparece de los capítulos al momento.
    private func refreshAfterDetail() async {
        await loadLibrary()
        let ids = Set(libraryAll.values.flatMap { $0 }.map(\.id))
        let changed = seriesTorrents.contains { !ids.contains($0.torrent.id) }
        guard changed else { return }
        seriesTorrents.removeAll { !ids.contains($0.torrent.id) }
        await loadSeriesLibrary()
    }

    private func loadSeriesLibrary() async {
        guard isSeries else { return }
        let torrents = (try? await RealDebridAPI.shared.torrents()) ?? []
        seriesTorrents = await SeriesLibrary.load(imdbId: meta.id, torrents: torrents,
                                                  identified: LibraryIndex.shared.identified,
                                                  casts: CastStore.shared.records)
        // Tamaño y número de ficheros de cada torrent de la serie
        for st in seriesTorrents {
            fileCounts[st.torrent.hash.lowercased()] = (
                text: "\(st.selectedCount)/\(st.totalCount)",
                size: ByteCountFormatter.string(fromByteCount: st.selectedBytes, countStyle: .file)
            )
        }
    }

    private func loadSources() async {
        guard let streamId else {
            sources = []
            return
        }
        guard let token = Keychain.loadToken() else {
            sourcesError = "Falta el token de Real-Debrid"
            return
        }
        sourcesLoading = true
        sourcesError = nil
        defer { sourcesLoading = false }
        do {
            sources = try await Sources.fetchAll(type: meta.type, id: streamId, token: token)
        } catch {
            sourcesError = error.userMessage
        }
    }
}
