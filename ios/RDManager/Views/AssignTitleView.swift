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
    private var showFileList: Bool { multi && fileTarget == nil }
    private var isAssigned: Bool {
        if let f = fileTarget { return index.fileIdentified["\(hash)|\(f.id)"] != nil }
        return index.identified[hash] != nil
    }
    private var canSearch: Bool { query.trimmingCharacters(in: .whitespaces).count >= 2 && !searching }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text((fileTarget.map { ($0.path as NSString).lastPathComponent } ?? torrent.filename).wrapFriendly)
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                }
                if showFileList {
                    Section {
                        ForEach(videos) { f in
                            Button {
                                select(f)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text((f.path as NSString).lastPathComponent.wrapFriendly).lineLimit(2)
                                    Text(label(for: f))
                                        .font(.caption)
                                        .foregroundStyle(Theme.textSecondary)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    } header: {
                        Text("Archivos de vídeo")
                    }
                } else {
                    if multi {
                        Section {
                            Button("← Archivos del torrent") {
                                fileTarget = nil
                                query = TorrentIdentifier.guessTitle(torrent.filename)
                                results = []
                                searched = false
                            }
                        }
                    }
                    Section {
                        HStack(spacing: 8) {
                            TextField("Título de la película o serie", text: $query)
                                .autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                                .submitLabel(.search)
                                .onSubmit { Task { await search() } }
                            Button("Buscar") {
                                Task { await search() }
                            }
                            .buttonStyle(AppButtonStyle(color: Theme.accent, prominent: true))
                            .disabled(!canSearch)
                        }
                    }
                    if isAssigned {
                        Section {
                            Button("Quitar asociación", role: .destructive) {
                                unassign()
                            }
                        }
                    }
                    if searching {
                        Section { ProgressView().frame(maxWidth: .infinity) }
                    }
                    if let errorText {
                        Section { Text(errorText).foregroundStyle(.red) }
                    }
                    if searched && !searching && results.isEmpty {
                        Section { Text("Sin resultados.").foregroundStyle(Theme.textSecondary) }
                    }
                    if !results.isEmpty {
                        Section {
                            ForEach(results) { m in
                                Button {
                                    assign(m)
                                } label: {
                                    HStack(spacing: 12) {
                                        PosterImage(url: m.poster, cornerRadius: 6)
                                            .frame(width: 40, height: 60)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(m.name).lineLimit(2)
                                            Text("\(m.type == .movie ? "Película" : "Serie")\(m.releaseInfo.map { " · \($0)" } ?? "")")
                                                .font(.caption)
                                                .foregroundStyle(Theme.textSecondary)
                                        }
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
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
            errorText = error.localizedDescription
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
            errorText = error.localizedDescription
        }
        searched = true
    }
}
