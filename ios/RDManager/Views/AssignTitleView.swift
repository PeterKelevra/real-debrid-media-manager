import SwiftUI

/// Asociar título a un torrent o, en colecciones, a cada archivo de vídeo (como la web).
/// La búsqueda se lanza al pulsar "Buscar", no mientras se escribe.
struct AssignTitleView: View {
    let torrent: RDTorrent
    var fileId: Int? = nil
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var index = LibraryIndex.shared
    @State private var info: RDTorrentInfo?
    @State private var fileTarget: RDTorrentFile?
    /// «Es una serie» (solo en torrents con varios vídeos): se busca entre series y se asocia el torrent entero.
    /// Sin marcar, el torrent es una colección y cada archivo se asocia a su película. nil = sin tocar: se deduce.
    @State private var seriesFlag: Bool?
    @State private var query: String
    @State private var results: [MetaPreview] = []
    @State private var searching = false
    @State private var searched = false
    @State private var errorText: String?

    init(torrent: RDTorrent, fileId: Int? = nil) {
        self.torrent = torrent
        self.fileId = fileId
        _query = State(initialValue: TorrentIdentifier.guessTitle(torrent.filename))
    }

    private var hash: String { torrent.hash.lowercased() }
    private var videos: [RDTorrentFile] { (info?.files ?? []).filter { isVideoPath($0.path) } }
    private var multi: Bool { videos.count > 1 }
    private var showFileList: Bool { multi && fileTarget == nil && !asSeries }
    /// De entrada se marca si ya está asociado a una serie o si sus archivos tienen pinta de capítulos
    private var looksSeries: Bool {
        if let m = index.identified[hash] { return m.type == .series }
        return videos.filter { SeriesLibrary.parse($0.path) != nil }.count >= 2
    }
    private var asSeries: Bool { multi && fileTarget == nil && (seriesFlag ?? looksSeries) }
    /// En un torrent con varios vídeos solo se ofrecen series (torrent entero) o películas (archivo a archivo)
    private var shown: [MetaPreview] {
        multi ? results.filter { $0.type == (asSeries ? .series : .movie) } : results
    }
    private var canSearch: Bool { query.trimmingCharacters(in: .whitespaces).count >= 2 && !searching }

    /// Título asociado ahora mismo al torrent o al archivo elegido
    private var current: MetaPreview? {
        if let f = fileTarget { return index.fileIdentified["\(hash)|\(f.id)"] }
        return index.identified[hash]
    }

    private var targetName: String {
        fileTarget.map { ($0.path as NSString).lastPathComponent } ?? torrent.filename
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Label {
                        Text(targetName.wrapFriendly)
                    } icon: {
                        Image(systemName: fileTarget == nil ? "shippingbox" : "film")
                    }
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, 4)

                    if multi && fileTarget == nil {
                        Toggle(isOn: Binding(get: { asSeries }, set: { on in
                            seriesFlag = on
                            results = []
                            searched = false
                        })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Es una serie").font(.subheadline.weight(.medium))
                                Text(asSeries
                                    ? "Se asocia el torrent entero; los capítulos se reconocen por el nombre de cada archivo"
                                    : "Colección: cada archivo se asocia a su película")
                                    .font(.caption)
                                    .foregroundStyle(Theme.textSecondary)
                            }
                        }
                        .tint(Theme.accent)
                        .padding(10)
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                    }
                    if showFileList {
                        fileList
                    } else {
                        if multi && fileTarget != nil {
                            Button {
                                fileTarget = nil
                                query = TorrentIdentifier.guessTitle(torrent.filename)
                                results = []
                                searched = false
                            } label: {
                                Label("Archivos del torrent", systemImage: "chevron.left")
                                    .font(.subheadline.weight(.medium))
                            }
                        }
                        if let current { currentCard(current) }
                        searchBar
                        if searching {
                            ProgressView().frame(maxWidth: .infinity).padding(.top, 24)
                        }
                        if let errorText {
                            ErrorNotice(message: errorText, need: "Buscar títulos necesita conexión a internet.").padding(.horizontal, 4)
                        }
                        if searched && !searching && shown.isEmpty && errorText == nil {
                            Text("Sin resultados.")
                                .font(.subheadline)
                                .foregroundStyle(Theme.textSecondary)
                                .frame(maxWidth: .infinity)
                                .padding(.top, 24)
                        }
                        if !shown.isEmpty && !searching { resultList }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.immediately)
            .navigationTitle("Asociar título")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cerrar") { dismiss() }
                }
            }
            .task { await loadInfo() }
            .themed()
        }
    }

    // MARK: - Piezas

    /// Asociación actual, con un botón pequeño para quitarla.
    private func currentCard(_ m: MetaPreview) -> some View {
        HStack(spacing: 12) {
            PosterImage(url: m.poster, cornerRadius: 6)
                .frame(width: 34, height: 51)
            VStack(alignment: .leading, spacing: 2) {
                Text("Asociado a")
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
                Text(m.name)
                    .font(.subheadline.weight(.medium))
                    .lineLimit(2)
            }
            Spacer(minLength: 8)
            Button("Quitar") { unassign() }
                .buttonStyle(AppButtonStyle(color: .red, fullWidth: false))
        }
        .padding(10)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
    }

    /// Buscador: el campo ocupa casi todo el ancho y el botón es un icono.
    private var searchBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 8) {
                TextField(!multi ? "Título de la película o serie" : asSeries ? "Título de la serie" : "Título de la película", text: $query)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .submitLabel(.search)
                    .onSubmit { Task { await search() } }
                if !query.isEmpty {
                    Button {
                        query = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(Theme.textSecondary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Borrar texto")
                }
            }
            .padding(.horizontal, 12)
            .frame(height: 40)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))

            Button {
                Task { await search() }
            } label: {
                Image(systemName: "magnifyingglass")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.black)
                    .frame(width: 40, height: 40)
                    .background(Theme.accent, in: RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .disabled(!canSearch)
            .opacity(canSearch ? 1 : 0.4)
            .accessibilityLabel("Buscar")
        }
    }

    private var resultList: some View {
        VStack(spacing: 0) {
            ForEach(Array(shown.enumerated()), id: \.element.id) { i, m in
                if i > 0 { Divider().padding(.leading, 62) }
                Button {
                    assign(m)
                } label: {
                    HStack(spacing: 12) {
                        PosterImage(url: m.poster, cornerRadius: 6)
                            .frame(width: 40, height: 60)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(m.name)
                                .font(.subheadline.weight(.medium))
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                            Text("\(m.type == .movie ? "Película" : "Serie")\(m.releaseInfo.map { " · \($0)" } ?? "")")
                                .font(.caption)
                                .foregroundStyle(Theme.textSecondary)
                        }
                        Spacer(minLength: 8)
                        if m.id == current?.id {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.accent)
                        }
                    }
                    .padding(10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
    }

    private var fileList: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Archivos de vídeo")
                .font(.caption)
                .foregroundStyle(Theme.textSecondary)
                .padding(.horizontal, 4)
            VStack(spacing: 0) {
                ForEach(Array(videos.enumerated()), id: \.element.id) { i, f in
                    if i > 0 { Divider().padding(.leading, 12) }
                    Button {
                        select(f)
                    } label: {
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text((f.path as NSString).lastPathComponent.wrapFriendly)
                                    .font(.subheadline)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.leading)
                                Text(label(for: f))
                                    .font(.caption)
                                    .foregroundStyle(index.fileIdentified["\(hash)|\(f.id)"] != nil ? Theme.accent : Theme.textSecondary)
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Theme.textSecondary)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private func label(for f: RDTorrentFile) -> String {
        if let m = index.fileIdentified["\(hash)|\(f.id)"] { return "→ \(m.name)" }
        return "Sin asociar"
    }

    private func select(_ f: RDTorrentFile) {
        fileTarget = f
        query = TorrentIdentifier.guessTitle((f.path as NSString).lastPathComponent)
        results = []
        searched = false
    }

    private func loadInfo() async {
        guard info == nil else { return }
        do {
            let loaded = try await RealDebridAPI.shared.torrentInfo(id: torrent.id)
            info = loaded
            if let fileId, let f = loaded.files.first(where: { $0.id == fileId }) {
                select(f)
            }
        } catch {
            errorText = error.userMessage
        }
    }

    private func assign(_ m: MetaPreview) {
        if let f = fileTarget {
            index.assignFile(torrent: hash, fileId: f.id, meta: m)
            if multi {
                fileTarget = nil
                query = TorrentIdentifier.guessTitle(torrent.filename)
                results = []
                searched = false
                return
            }
        } else {
            index.assign(torrent: torrent.hash, meta: m)
        }
        dismiss()
    }

    private func unassign() {
        if let f = fileTarget {
            index.unassignFile(torrent: hash, fileId: f.id)
            if multi {
                fileTarget = nil
                results = []
                searched = false
                return
            }
        } else {
            index.unassign(torrent: torrent.hash)
        }
        dismiss()
    }

    private func search() async {
        guard canSearch else { return }
        searching = true
        errorText = nil
        defer { searching = false }
        do {
            results = try await Cinemeta.shared.search(query.trimmingCharacters(in: .whitespaces))
        } catch {
            errorText = error.userMessage
        }
        searched = true
    }
}
