import SwiftUI

/// Lista de torrents de Real-Debrid (Archivos de Fuentes). Como en la web: en la barra, actualizar y
/// seleccionar; en modo selección se marcan varios y se borran a la vez.
struct TorrentListView: View {
    @State private var torrents: [RDTorrent] = []
    @State private var loading = false
    @State private var errorText: String?
    @ObservedObject private var network = Network.shared
    /// Modo selección y torrents marcados (por id)
    @State private var selecting = false
    @State private var selected: Set<String> = []
    @State private var confirmDelete = false
    @State private var deleting = false

    var body: some View {
        List(torrents) { t in
            if selecting {
                Button {
                    toggle(t.id)
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: selected.contains(t.id) ? "checkmark.square.fill" : "square")
                            .foregroundStyle(selected.contains(t.id) ? Theme.accent : Theme.textSecondary)
                        row(t)
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                NavigationLink(value: t) { row(t) }
            }
        }
        .overlay {
            if loading && torrents.isEmpty { ProgressView() }
            if let errorText, torrents.isEmpty {
                ErrorNotice(message: errorText, style: .full, need: "Ver tus torrents de Real-Debrid necesita conexión a internet.",
                            retry: { Task { await load() } })
            }
        }
        .navigationDestination(for: RDTorrent.self) { t in
            TorrentDetailView(torrent: t, meta: LibraryIndex.shared.identified[t.hash.lowercased()])
        }
        .navigationTitle(selecting ? "\(selected.count) seleccionados" : "Archivos")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if selecting {
                    Button("Cancelar") { exitSelect() }
                } else {
                    Button {
                        Task { await load() }
                    } label: {
                        if loading { ProgressView() } else { Image(systemName: "arrow.clockwise") }
                    }
                    .disabled(loading)
                    .accessibilityLabel("Actualizar")
                    Button {
                        selecting = true
                    } label: {
                        Image(systemName: "checkmark.square")
                    }
                    .disabled(torrents.isEmpty)
                    .accessibilityLabel("Seleccionar")
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if selecting {
                HStack(spacing: 12) {
                    Button(selected.count == torrents.count ? "Ninguno" : "Todos") {
                        selected = selected.count == torrents.count ? [] : Set(torrents.map(\.id))
                    }
                    .buttonStyle(AppButtonStyle(color: Theme.textSecondary))
                    Button {
                        confirmDelete = true
                    } label: {
                        if deleting {
                            ProgressView()
                        } else {
                            Label("Borrar (\(selected.count))", systemImage: "trash")
                        }
                    }
                    .buttonStyle(AppButtonStyle(color: .red))
                    .disabled(selected.isEmpty || deleting)
                }
                .padding()
                .background(.ultraThinMaterial)
            }
        }
        .confirmationDialog("¿Borrar torrents?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Borrar \(selected.count)", role: .destructive) { Task { await deleteSelected() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Se eliminarán \(selected.count) torrents de tu cuenta de Real-Debrid. Esta acción no se puede deshacer.")
        }
        .refreshable { await load() }
        .task { await load() }
        .onChange(of: network.online) { _, online in
            if online, torrents.isEmpty || errorText != nil { Task { await load() } }
        }
        .themed()
    }

    private func row(_ t: RDTorrent) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(t.filename.wrapFriendly).font(.subheadline).lineLimit(2)
            Text("\(ByteCountFormatter.string(fromByteCount: t.bytes, countStyle: .file)) · \(t.status)")
                .font(.caption)
                .foregroundStyle(Theme.textSecondary)
        }
    }

    private func toggle(_ id: String) {
        if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }
    }

    private func exitSelect() {
        selecting = false
        selected = []
    }

    /// Borra los marcados uno a uno. Si alguno falla, se avisa y los que quedan siguen marcados.
    private func deleteSelected() async {
        deleting = true
        defer { deleting = false }
        var failed: Set<String> = []
        var lastError: String?
        for id in selected {
            do {
                try await RealDebridAPI.shared.deleteTorrent(id: id)
                torrents.removeAll { $0.id == id }
            } catch {
                failed.insert(id)
                lastError = error.userMessage
            }
        }
        if failed.isEmpty {
            exitSelect()
        } else {
            selected = failed
            errorText = lastError
        }
        await load()
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            torrents = try await RealDebridAPI.shared.torrents()
            errorText = nil
        } catch {
            errorText = error.userMessage
        }
    }
}
