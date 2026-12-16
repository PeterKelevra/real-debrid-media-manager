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

    /// Pila de navegación de la pestaña (la vacía ContentView para volver a la pantalla principal)
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            List {
                ForEach(rows) { row in
                    rowView(row)
                }
            }
            .contentMargins(.top, 0, for: .scrollContent)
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
