import SwiftUI

/// Fuentes: Archivos (torrents de Real-Debrid) y Descargas (enlaces generados).
struct FuentesView: View {
    enum Tab: String, CaseIterable, Identifiable {
        case archivos = "Archivos", descargas = "Historial"
        var id: String { rawValue }
    }

    @State private var tab: Tab = .archivos

    var body: some View {
        NavigationStack {
            Group {
                switch tab {
                case .archivos: TorrentListView()
                case .descargas: RDDownloadsView()
                }
            }
            .contentMargins(.top, 0, for: .scrollContent)
            .safeAreaInset(edge: .top) {
                Picker("Fuente", selection: $tab) {
                    ForEach(Tab.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal)
                .padding(.vertical, 8)
                .background(Theme.background)
            }
            .navigationBarTitleDisplayMode(.inline)
            .themed()
        }
    }
}

/// Enlaces ya generados en Real-Debrid. Tocar reproduce; deslizar borra.
struct RDDownloadsView: View {
    @State private var items: [RDDownload] = []
    @State private var loading = false
    @State private var errorText: String?

    var body: some View {
        List {
            ForEach(items) { d in
                NavigationLink {
                    PlayFileView(title: d.filename, directURL: URL(string: d.download), progressKey: "dl|\(d.id)")
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(d.filename.wrapFriendly).lineLimit(2)
                        Text("\(ByteCountFormatter.string(fromByteCount: d.filesize, countStyle: .file))\(d.host.map { " · \($0)" } ?? "")")
                            .font(.caption)
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .swipeActions {
                    Button(role: .destructive) {
                        Task { await remove(d) }
                    } label: {
                        Label("Borrar", systemImage: "trash")
                    }
                }
            }
        }
        .overlay {
            if loading && items.isEmpty { ProgressView() }
            if let errorText, items.isEmpty { Text(errorText).foregroundStyle(.red).padding() }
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
            items = try await RealDebridAPI.shared.downloads()
        } catch {
            errorText = error.localizedDescription
        }
    }

    private func remove(_ d: RDDownload) async {
        do {
            try await RealDebridAPI.shared.deleteDownload(id: d.id)
            items.removeAll { $0.id == d.id }
        } catch {
            errorText = error.localizedDescription
        }
    }
}
