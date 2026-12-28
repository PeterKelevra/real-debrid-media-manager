import SwiftUI

/// Fuentes: Archivos (torrents de Real-Debrid) y Descargas (enlaces generados).
struct FuentesView: View {
    enum Tab: String, CaseIterable, Identifiable {
        case archivos = "Archivos", descargas = "Historial"
        var id: String { rawValue }
    }

    @State private var tab: Tab = .archivos

    /// Pila de navegación de la pestaña (la vacía ContentView para volver a la pantalla principal)
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                switch tab {
                case .archivos: TorrentListView()
                case .descargas: RDDownloadsView()
                }
            }
            .contentMargins(.top, 0, for: .scrollContent)
            .safeAreaInset(edge: .top) {
                // Selector propio: la opción elegida va en verde, como los botones principales
                HStack(spacing: 4) {
                    ForEach(Tab.allCases) { option in
                        Button {
                            tab = option
                        } label: {
                            Text(option.rawValue)
                                .font(.subheadline.weight(tab == option ? .semibold : .regular))
                                .foregroundStyle(tab == option ? Color.black : Theme.textSecondary)
                                .frame(maxWidth: .infinity, minHeight: 36)
                                .background(tab == option ? Theme.accent : Color.clear, in: RoundedRectangle(cornerRadius: 9))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(tab == option ? .isSelected : [])
                    }
                }
                .padding(4)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal)
                .padding(.vertical, 8)
                .background(Theme.background)
            }
            .navigationBarTitleDisplayMode(.inline)
            .themed()
        }
        // Las pantallas apiladas heredan el color de aquí (la barra inferior cambia el suyo)
        .tint(Theme.accent)
    }
}

/// Enlaces ya generados en Real-Debrid. Tocar reproduce; deslizar borra.
struct RDDownloadsView: View {
    @State private var items: [RDDownload] = []
    @State private var loading = false
    @State private var errorText: String?
    @State private var confirmClear = false
    @ObservedObject private var network = Network.shared

    var body: some View {
        List {
            ForEach(items) { d in
                NavigationLink(value: d) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(d.filename.wrapFriendly).font(.subheadline).lineLimit(2)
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
            if let errorText, items.isEmpty {
                ErrorNotice(message: errorText, style: .full, need: "Ver el historial de Real-Debrid necesita conexión a internet.",
                            retry: { Task { await load() } })
            }
        }
        .navigationDestination(for: RDDownload.self) { d in
            PlayFileView(title: d.filename, directURL: URL(string: d.download), progressKey: "dl|\(d.id)")
        }
        .navigationTitle("Historial")
        .toolbar {
            // Mismo orden que en Archivos: primero actualizar, después vaciar el historial
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    Task { await load() }
                } label: {
                    if loading { ProgressView() } else { Image(systemName: "arrow.clockwise") }
                }
                .disabled(loading)
                .accessibilityLabel("Actualizar")
                if !items.isEmpty {
                    Button {
                        confirmClear = true
                    } label: {
                        Image(systemName: "trash")
                    }
                    .accessibilityLabel("Vaciar historial")
                }
            }
        }
        .confirmationDialog("¿Vaciar el historial?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Vaciar", role: .destructive) { Task { await clear() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Se borrarán los \(items.count) enlaces del historial. Tus torrents no se tocan: podrás volver a generar los enlaces cuando quieras.")
        }
        .refreshable { await load() }
        .task { await load() }
        .onChange(of: network.online) { _, online in
            if online, items.isEmpty || errorText != nil { Task { await load() } }
        }
        .themed()
    }

    private func load() async {
        loading = true
        errorText = nil
        defer { loading = false }
        do {
            items = try await RealDebridAPI.shared.downloads()
        } catch {
            errorText = error.userMessage
        }
    }

    /// Borra todos los enlaces del historial (uno a uno; la API no tiene un borrado en bloque).
    private func clear() async {
        loading = true
        for d in items {
            do {
                try await RealDebridAPI.shared.deleteDownload(id: d.id)
                items.removeAll { $0.id == d.id }
            } catch {
                errorText = error.userMessage
                break
            }
        }
        loading = false
        await load()
    }

    private func remove(_ d: RDDownload) async {
        do {
            try await RealDebridAPI.shared.deleteDownload(id: d.id)
            items.removeAll { $0.id == d.id }
        } catch {
            errorText = error.userMessage
        }
    }
}
