import SwiftUI

/// Descargas en una sola lista: en curso (pausar, reanudar, reintentar) y guardadas para verlas sin conexión.
/// Cualquier fila se borra deslizando; borrar pide confirmación, como en la web.
struct DescargasView: View {
    @ObservedObject private var store = OfflineStore.shared
    @State private var toRemove: Removal?

    struct Removal: Identifiable {
        let id: String
        let title: String
        let running: Bool
    }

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
        store.running.map(Row.running) + store.items.map(Row.saved)
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach(rows) { row in
                    rowView(row)
                }
            }
            .overlay {
                if rows.isEmpty {
                    ContentUnavailableView("Sin descargas", systemImage: "arrow.down.circle",
                                           description: Text("Guarda un archivo desde Biblioteca para verlo sin conexión."))
                }
            }
            .confirmationDialog(
                toRemove?.running == true ? "¿Cancelar esta descarga?" : "¿Borrar este archivo?",
                isPresented: Binding(get: { toRemove != nil }, set: { if !$0 { toRemove = nil } }),
                titleVisibility: .visible
            ) {
                Button("Borrar", role: .destructive) { confirmRemoval() }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text(toRemove?.title ?? "")
            }
            .themed()
        }
    }

    @ViewBuilder
    private func rowView(_ row: Row) -> some View {
        switch row {
        case .running(let d):
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top, spacing: 12) {
                    Text(d.title.wrapFriendly).lineLimit(2)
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
                    Text(error).font(.caption).foregroundStyle(.red)
                    HStack(spacing: 8) {
                        if d.link != nil {
                            Button("Reintentar") {
                                Task { await store.retry(d.id) }
                            }
                            .buttonStyle(.bordered)
                            .tint(Theme.accent)
                        }
                        Button("Quitar") {
                            store.dismiss(d.id)
                        }
                        .buttonStyle(.bordered)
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
                    toRemove = Removal(id: d.id, title: d.title, running: true)
                } label: {
                    Label("Borrar", systemImage: "trash")
                }
            }
        case .saved(let item):
            NavigationLink {
                PlayFileView(title: item.title, directURL: item.localURL, progressKey: "offline|\(item.id)")
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.title.wrapFriendly).lineLimit(2)
                    Text(ByteCountFormatter.string(fromByteCount: item.size, countStyle: .file))
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .swipeActions {
                Button(role: .destructive) {
                    toRemove = Removal(id: item.id, title: item.title, running: false)
                } label: {
                    Label("Borrar", systemImage: "trash")
                }
            }
        }
    }

    private func confirmRemoval() {
        guard let r = toRemove else { return }
        toRemove = nil
        if r.running {
            store.dismiss(r.id)
        } else if let item = store.items.first(where: { $0.id == r.id }) {
            store.remove(item)
        }
    }
}
