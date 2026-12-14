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
    @State private var onlyRd = false
    @State private var quality: String?
    @State private var text = ""
    @AppStorage("streamSort") private var sortRaw = SourceSort.quality.rawValue
    @State private var picked: TorrentResult?
    @State private var toDelete: RDTorrent?
    /// Episodios de esta serie que tienes en tu Real-Debrid ("temporada:episodio")
    @State private var libraryEpisodes: [String: LibraryEpisodeRef] = [:]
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
    private var shown: [TorrentResult] { onlyRd ? sources.filter(\.cachedHint) : sources }

    private var availableQualities: [String] {
        ["4K", "1080p", "720p", "SD"].filter { q in sources.contains { $0.quality == q } }
    }

    private var listed: [TorrentResult] {
        let filtered = shown.filter { r in
            if let quality, r.quality != quality { return false }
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
                    Text(errorText).foregroundStyle(.red).font(.footnote)
                }
            }
            .padding()
        }
        .background(alignment: .top) { backdrop }
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: EpisodeRoute.self) { r in
            TitleView(meta: meta, season: r.season, episode: r.episode)
        }
        .themed()
        .task { await load() }
        .task { await loadLibrary() }
        .task { await loadSeriesLibrary() }
        .task(id: streamId ?? "") { await loadSources() }
        .sheet(item: $picked) { r in
            optionsSheet(r)
                .presentationDetents([.height(420)])
                .presentationDragIndicator(.visible)
        }
        .confirmationDialog(
            "¿Borrar de Real-Debrid?",
            isPresented: Binding(get: { toDelete != nil }, set: { if !$0 { toDelete = nil } }),
            titleVisibility: .visible
        ) {
            Button("Borrar", role: .destructive) {
                if let t = toDelete { Task { await deleteTorrent(t) } }
            }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(toDelete?.filename ?? "")
        }
        .sheet(item: $detailTorrent) { t in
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
                Text(detail?.name ?? meta.name).font(.title3.bold())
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
                            }
                        }
                    }
                }
                if let episode {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("T\(season ?? 0) · E\(episode)")
                                .font(.caption)
                                .foregroundStyle(Theme.accent)
                            Text(episodeName ?? "")
                                .font(.subheadline.weight(.medium))
                                .lineLimit(2)
                        }
                        Spacer()
                        if let ref = libraryEpisodes[episodeKey(episode)] {
                            playButton(ref, episode: episode, label: true)
                        }
                        Button("Episodios") {
                            if isEpisodeScreen {
                                dismiss()
                            } else {
                                self.episode = nil
                            }
                        }
                        .buttonStyle(.bordered)
                        .tint(Theme.accent)
                    }
                    .padding(12)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                } else {
                    VStack(spacing: 0) {
                        ForEach(episodesOfSeason, id: \.id) { e in
                            HStack(spacing: 8) {
                            NavigationLink(value: EpisodeRoute(season: season ?? 0, episode: e.episode)) {
                                HStack(spacing: 12) {
                                    Text("\(e.episode)")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(Theme.textSecondary)
                                        .frame(width: 28)
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(e.name ?? e.title ?? "Episodio \(e.episode)").lineLimit(2)
                                        // La marca de Cast va a la derecha de la fecha (o sola si no hay fecha)
                                        HStack(spacing: 8) {
                                            if let released = e.released, let date = Self.dateFormatter.date(from: released) {
                                                Text(date.formatted(date: .abbreviated, time: .omitted))
                                                    .font(.caption)
                                                    .foregroundStyle(Theme.textSecondary)
                                            }
                                            if isCasted(e.episode) {
                                                CastBadgeView()
                                            }
                                        }
                                    }
                                    Spacer()
                                }
                                .padding(.vertical, 10)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if let ref = libraryEpisodes[episodeKey(e.episode)] {
                                playButton(ref, episode: e.episode)
                            }
                            }
                            Divider()
                        }
                    }
                }
            }
        }
    }

    private func episodeKey(_ episodeNumber: Int) -> String {
        "\(season ?? 0):\(episodeNumber)"
    }

    /// Botón de reproducir un episodio que está en tu Real-Debrid.
    private func playButton(_ ref: LibraryEpisodeRef, episode episodeNumber: Int, label: Bool = false) -> some View {
        Button {
            playTarget = PlayTarget(name: ref.name, link: ref.link, subtitleId: "\(meta.id):\(season ?? 0):\(episodeNumber)",
                                    progressKey: ref.progressKey)
        } label: {
            if label {
                Label("Reproducir", systemImage: "play.fill")
                    .font(.footnote.weight(.semibold))
                    .padding(.horizontal, 12)
                    .frame(height: 34)
                    .background(Theme.accent, in: Capsule())
                    .foregroundStyle(.black)
            } else {
                Image(systemName: "play.fill")
                    .font(.footnote)
                    .frame(width: 34, height: 34)
                    .background(Theme.accent.opacity(0.2), in: Circle())
                    .foregroundStyle(Theme.accent)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Reproducir")
    }

    /// El episodio está enviado a DMM Cast (su clave es tt:temporada:episodio).
    private func isCasted(_ episodeNumber: Int) -> Bool {
        let key = "\(meta.id):\(season ?? 0):\(episodeNumber)"
        return cast.records.contains { $0.keys.contains(key) }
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
                if sources.contains(where: \.cachedHint) {
                    Toggle(isOn: $onlyRd) {
                        Text("RD").font(.caption).foregroundStyle(Theme.textSecondary)
                    }
                    .toggleStyle(.switch)
                    .fixedSize()
                    .tint(Theme.accent)
                }
                Text("Torrents\(sources.isEmpty ? "" : " (\(listed.count)\(listed.count != shown.count ? " de \(shown.count)" : ""))")")
                    .font(.headline)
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
                }
            }
            if availableQualities.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("Todas", active: quality == nil) { quality = nil }
                        ForEach(availableQualities, id: \.self) { q in
                            chip(q, active: quality == q) { quality = q }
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
                Text(sourcesError).font(.footnote).foregroundStyle(Theme.textSecondary)
            } else if sources.isEmpty {
                Text("No se encontraron torrents").font(.footnote).foregroundStyle(Theme.textSecondary)
            } else if listed.isEmpty {
                Text("Ningún torrent coincide con los filtros.").font(.footnote).foregroundStyle(Theme.textSecondary)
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

    private func torrentCard(_ r: TorrentResult) -> some View {
        let inLib = library[r.hash.lowercased()]
        let casted = cast.records.contains { $0.hash == r.hash.lowercased() }
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                Text(r.title.wrapFriendly)
                    .font(.subheadline)
                    .lineLimit(3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if isSeries, r.filename != nil {
                    Button {
                        picked = r
                    } label: {
                        Image(systemName: "ellipsis.vertical")
                            .font(.body)
                            .foregroundStyle(Theme.textSecondary)
                            .frame(width: 32, height: 32)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Opciones del episodio")
                }
                if r.cachedHint {
                    Image(systemName: "bolt.fill")
                        .foregroundStyle(Theme.accent)
                        .frame(width: 28, height: 28)
                        .background(Theme.accent.opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
                        .accessibilityLabel("En caché de Real-Debrid")
                }
                if let inLib {
                    Button {
                        toDelete = inLib
                    } label: {
                        Image(systemName: "trash")
                            .foregroundStyle(.red)
                            .frame(width: 28, height: 28)
                            .background(Color.red.opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Borrar torrent")
                }
            }
            HStack(spacing: 8) {
                Text(r.quality)
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 6))
                if !r.sizeLabel.isEmpty { Text(r.sizeLabel) }
                Label("\(r.seeders)", systemImage: "person.fill")
                if !r.source.isEmpty { Text(r.source).lineLimit(1) }
                if !r.languages.isEmpty { Text(r.languages).lineLimit(1) }
            }
            .font(.caption)
            .foregroundStyle(Theme.textSecondary)
            if (inLib != nil && inLib?.status != "downloaded") || casted {
                HStack(spacing: 6) {
                    if let inLib, inLib.status != "downloaded" {
                        Text("\(statusLabel(inLib.status)) \(Int(inLib.progress))%")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(Color.blue)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.blue.opacity(0.15), in: RoundedRectangle(cornerRadius: 6))
                    }
                    if casted { CastBadgeView() }
                }
            }
            HStack(spacing: 8) {
                actionButton("Ver", icon: "play.fill", tone: .neutral) { Task { await play(r) } }
                if castEnabled {
                    actionButton("Cast", icon: "", tone: .violet, disabled: casted, cast: true) {
                        Task { await sendToCast(r) }
                    }
                }
                if inLib != nil {
                    actionButton("Detalle", icon: "info.circle", tone: .green) {
                        detailTorrent = inLib
                    }
                } else {
                    actionButton("Añadir", icon: "plus", tone: .solid) { Task { await add(r) } }
                }
            }
        }
        .padding(12)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
    }

    private enum Tone { case neutral, violet, green, solid }

    private func actionButton(_ title: String, icon: String, tone: Tone, disabled: Bool = false, cast: Bool = false,
                              action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if cast {
                    CastIcon(size: 14, color: .white)
                } else if !icon.isEmpty {
                    Image(systemName: icon)
                }
                Text(title)
            }
            .font(.footnote.weight(.medium))
            .frame(maxWidth: .infinity)
            .frame(height: 38)
            .foregroundStyle(tone == .solid ? Color.black : Color.white)
            .background(background(for: tone), in: RoundedRectangle(cornerRadius: 10))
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
    private func optionsSheet(_ r: TorrentResult) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(r.title.wrapFriendly)
                .font(.headline)
                .lineLimit(3)
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 12)
            Divider()
            if let fn = r.filename {
                if castEnabled {
                    sheetRow("tv", "Enviar solo este episodio a DMM Cast") { Task { await sendToCast(r, onlyFilename: fn) } }
                }
                sheetRow("list.bullet", "Añadir solo este episodio") { Task { await add(r, onlyFilename: fn) } }
            }
            Spacer(minLength: 0)
        }
        .padding(.bottom, 16)
    }

    private func sheetRow(_ icon: String, _ title: String, action: @escaping () -> Void) -> some View {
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
                    .foregroundStyle(Theme.textSecondary)
                Text(title)
                Spacer()
            }
            .font(.body)
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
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
            message = error.localizedDescription
        }
    }

    /// Id del torrent en Real-Debrid: el que ya existe o uno nuevo añadido ahora.
    private func ensureTorrent(_ r: TorrentResult, onlyFilename: String? = nil) async throws -> String {
        if let existing = library[r.hash.lowercased()] { return existing.id }
        let id = try await RealDebridAPI.shared.addAndSelect(hash: r.hash, name: r.title, onlyFilename: onlyFilename)
        await loadLibrary()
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

    private func deleteTorrent(_ t: RDTorrent) async {
        toDelete = nil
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
            if isSeries, season == nil {
                season = seasons.first
            }
        } catch {
            errorText = error.localizedDescription
        }
    }

    private func loadLibrary() async {
        let torrents = (try? await RealDebridAPI.shared.torrents()) ?? []
        library = Dictionary(torrents.map { ($0.hash.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
    }

    private func loadSeriesLibrary() async {
        guard isSeries else { return }
        let torrents = (try? await RealDebridAPI.shared.torrents()) ?? []
        libraryEpisodes = await SeriesLibrary.episodes(imdbId: meta.id, torrents: torrents,
                                                       identified: LibraryIndex.shared.identified,
                                                       casts: CastStore.shared.records)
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
            sourcesError = error.localizedDescription
        }
    }
}
