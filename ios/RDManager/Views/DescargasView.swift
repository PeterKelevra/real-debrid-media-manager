import SwiftUI

/// Descargas en una sola lista: en curso (pausar, reanudar, reintentar) y guardadas para verlas sin conexión.
/// Cualquier fila se borra deslizando y pulsando Borrar, sin confirmación, como en la web.
struct DescargasView: View {
    @ObservedObject private var store = OfflineStore.shared
    @ObservedObject private var index = LibraryIndex.shared

    private enum Row: Identifiable {
        case running(RunningDownload)
        case saved(OfflineItem)

        var id: String {
            switch self {
            case .running(let d): return "run-\(d.id)"
            case .saved(let item): return "saved-\(item.id)"
            }
        }
    }

    private var rows: [Row] {
        // En curso primero; guardadas de la más reciente a la más antigua
        store.running.map(Row.running)
            + store.items.sorted { $0.createdAt > $1.createdAt }.map(Row.saved)
    }

    /// Espacio libre del dispositivo (bytes); nil si iOS no lo informa
    @State private var freeBytes: Int64?

    /// Lo que ocupan las descargas guardadas
    private var usedBytes: Int64 { store.items.reduce(0) { $0 + $1.size } }

    /// Espacio que iOS puede dejar libre para la app (cuenta lo que puede purgar, como hace Ajustes).
    private func refreshFree() {
        let values = try? OfflineStore.directory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        freeBytes = values?.volumeAvailableCapacityForImportantUsage
    }

    /// Cabecera de la lista: espacio ocupado por las descargas y libre en el dispositivo.
    private var storageSummary: some View {
        VStack(spacing: 6) {
            HStack {
                (Text("Ocupado ") + Text(ByteCountFormatter.string(fromByteCount: usedBytes, countStyle: .file))
                    .foregroundColor(.primary).fontWeight(.medium))
                Spacer()
                if let freeBytes {
                    (Text("Libre ") + Text(ByteCountFormatter.string(fromByteCount: freeBytes, countStyle: .file))
                        .foregroundColor(.primary).fontWeight(.medium))
                }
            }
            .font(.caption)
            .foregroundStyle(Theme.textSecondary)
            if let freeBytes, usedBytes + freeBytes > 0 {
                ProgressView(value: Double(usedBytes), total: Double(usedBytes + freeBytes))
                    .tint(Theme.accent)
                    .accessibilityLabel("Espacio ocupado por las descargas")
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(Theme.background)
    }

    /// Modo selección y filas marcadas (por id de fila)
    @State private var selecting = false
    @State private var selected: Set<String> = []
    @State private var confirmDelete = false

    /// Pila de navegación de la pestaña (la vacía ContentView para volver a la pantalla principal)
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            List {
                ForEach(rows) { row in
                    if selecting {
                        // En modo selección, tocar la fila la marca o desmarca
                        Button {
                            toggle(row.id)
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: selected.contains(row.id) ? "checkmark.square.fill" : "square")
                                    .foregroundStyle(selected.contains(row.id) ? Theme.accent : Theme.textSecondary)
                                selectRow(row)
                                Spacer(minLength: 0)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    } else {
                        rowView(row)
                    }
                }
            }
            .contentMargins(.top, 0, for: .scrollContent)
            .safeAreaInset(edge: .top, spacing: 0) { storageSummary }
            .onAppear { refreshFree() }
            // Al guardar, borrar o avanzar una descarga cambia el espacio libre
            .onChange(of: store.items.count) { _, _ in refreshFree() }
            .onChange(of: store.running.count) { _, _ in refreshFree() }
            .navigationTitle(selecting ? "\(chosen.count) seleccionadas" : "Descargas")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // Como en Fuentes: seleccionar varias y borrarlas a la vez
                ToolbarItem(placement: .topBarTrailing) {
                    if selecting {
                        Button("Cancelar") { exitSelect() }
                    } else {
                        Button {
                            selecting = true
                        } label: {
                            Image(systemName: "checkmark.square")
                        }
                        .disabled(rows.isEmpty)
                        .accessibilityLabel("Seleccionar")
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                if selecting {
                    HStack(spacing: 12) {
                        Button(chosen.count == rows.count ? "Ninguna" : "Todas") {
                            selected = chosen.count == rows.count ? [] : Set(rows.map(\.id))
                        }
                        .buttonStyle(AppButtonStyle(color: Theme.textSecondary))
                        Button {
                            confirmDelete = true
                        } label: {
                            Label("Borrar (\(chosen.count))", systemImage: "trash")
                        }
                        .buttonStyle(AppButtonStyle(color: .red))
                        .disabled(chosen.isEmpty)
                    }
                    .padding()
                    .background(.ultraThinMaterial)
                }
            }
            .confirmationDialog("¿Borrar descargas?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Borrar \(chosen.count)", role: .destructive) { deleteSelected() }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("Se borrarán \(chosen.count) descargas de este dispositivo (las que estén en curso se cancelan). Tus torrents de Real-Debrid no se tocan.")
            }
            .overlay {
                if rows.isEmpty {
                    ContentUnavailableView("Sin descargas", systemImage: "arrow.down.circle",
                                           description: Text("Guarda un archivo desde Biblioteca para verlo sin conexión."))
                }
            }
            .navigationDestination(for: OfflineItem.self) { item in
                PlayFileView(title: item.title, directURL: item.localURL, progressKey: "offline|\(item.id)")
            }
            .themed()
        }
        // Las pantallas apiladas heredan el color de aquí (la barra inferior cambia el suyo)
        .tint(Theme.accent)
    }

    /// Filas marcadas que siguen en la lista (una descarga puede terminar mientras se selecciona).
    private var chosen: [Row] { rows.filter { selected.contains($0.id) } }

    private func toggle(_ id: String) {
        if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }
    }

    private func exitSelect() {
        selecting = false
        selected = []
    }

    private func deleteSelected() {
        for row in chosen {
            switch row {
            case .running(let d): store.dismiss(d.id)
            case .saved(let item): store.remove(item)
            }
        }
        exitSelect()
    }

    /// Fila resumida para el modo selección: carátula, título y estado o tamaño.
    private func selectRow(_ row: Row) -> some View {
        let (key, title, detail): (String, String, String) = {
            switch row {
            case .running(let d):
                return (d.key, d.title, d.error ?? (d.paused ? "En pausa" : "Descargando \(Int(d.progress * 100))%"))
            case .saved(let item):
                return (item.key, item.title, ByteCountFormatter.string(fromByteCount: item.size, countStyle: .file))
            }
        }()
        let m = meta(key)
        return HStack(alignment: .top, spacing: 12) {
            PosterImage(url: m?.poster, cornerRadius: 6)
                .frame(width: 40)
            VStack(alignment: .leading, spacing: 4) {
                Text((m?.name ?? title).wrapFriendly).lineLimit(2)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
            }
        }
    }

    /// Metadatos identificados del torrent o del archivo ("hash|fileId"), como en la biblioteca.
    private func meta(_ key: String) -> MetaPreview? {
        let k = key.lowercased()
        let hash = String(k.split(separator: "|").first ?? "")
        return index.fileIdentified[k] ?? index.identified[hash]
    }

    @ViewBuilder
    private func rowView(_ row: Row) -> some View {
        switch row {
        case .running(let d):
            let m = meta(d.key)
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top, spacing: 12) {
                    PosterImage(url: m?.poster, cornerRadius: 6)
                        .frame(width: 40)
                    Text((m?.name ?? d.title).wrapFriendly).lineLimit(2)
                    Spacer(minLength: 0)
                    if d.error == nil {
                        Button {
                            if d.paused {
                                Task { await store.resume(d.id) }
                            } else {
                                store.pause(d.id)
                            }
                        } label: {
                            Image(systemName: d.paused ? "play.circle.fill" : "pause.circle.fill")
                                .font(.title2)
                                .foregroundStyle(Theme.accent)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(d.paused ? "Reanudar" : "Pausar")
                    }
                }
                if let error = d.error {
                    Label(error, systemImage: error == "Sin conexión a internet" ? "wifi.slash" : "exclamationmark.circle")
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                    HStack(spacing: 8) {
                        if d.link != nil {
                            Button("Reintentar") {
                                Task { await store.retry(d.id) }
                            }
                            .buttonStyle(AppButtonStyle(color: Theme.accent))
                        }
                        Button("Quitar") {
                            store.dismiss(d.id)
                        }
                        .buttonStyle(AppButtonStyle(color: Theme.textSecondary))
                    }
                } else {
                    ProgressView(value: d.progress).tint(Theme.accent)
                    Text(d.paused ? "En pausa · \(Int(d.progress * 100))%" : "\(Int(d.progress * 100))%")
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .swipeActions {
                Button(role: .destructive) {
                    store.dismiss(d.id)
                } label: {
                    Label("Borrar", systemImage: "trash")
                }
            }
        case .saved(let item):
            NavigationLink(value: item) {
                let m = meta(item.key)
                HStack(alignment: .top, spacing: 12) {
                    PosterImage(url: m?.poster, cornerRadius: 6)
                        .frame(width: 56)
                    VStack(alignment: .leading, spacing: 4) {
                        Text((m?.name ?? item.title).wrapFriendly).lineLimit(2)
                        if let year = m?.releaseInfo {
                            Text(year)
                                .font(.caption)
                                .foregroundStyle(Theme.textSecondary)
                        }
                        Text("\(item.createdAt.formatted(date: .abbreviated, time: .shortened)) · \(ByteCountFormatter.string(fromByteCount: item.size, countStyle: .file))")
                            .font(.caption)
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
            }
            .swipeActions {
                Button(role: .destructive) {
                    store.remove(item)
                } label: {
                    Label("Borrar", systemImage: "trash")
                }
            }
        }
    }
}
