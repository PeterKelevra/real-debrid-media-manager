import SwiftUI

/// Descargas: archivos en curso y guardados para verlos sin conexión.
struct DescargasView: View {
    @ObservedObject private var store = OfflineStore.shared

    var body: some View {
        NavigationStack {
            List {
                if !store.running.isEmpty {
                    Section("En curso") {
                        ForEach(store.running) { d in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(d.title.wrapFriendly).lineLimit(2)
                                if let error = d.error {
                                    Text(error).font(.caption).foregroundStyle(.red)
                                    Button("Quitar") { store.dismiss(d.id) }
                                        .font(.caption)
                                } else {
                                    ProgressView(value: d.progress)
                                    Text("\(Int(d.progress * 100))%").font(.caption).foregroundStyle(Theme.textSecondary)
                                }
                            }
                        }
                    }
                }
                Section("Guardadas") {
                    ForEach(store.items) { item in
                        NavigationLink {
                            PlayFileView(title: item.title, directURL: item.localURL)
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
                                store.remove(item)
                            } label: {
                                Label("Borrar", systemImage: "trash")
                            }
                        }
                    }
                }
            }
            .overlay {
                if store.items.isEmpty && store.running.isEmpty {
                    ContentUnavailableView("Sin descargas", systemImage: "arrow.down.circle",
                                           description: Text("Guarda un archivo desde Biblioteca para verlo sin conexión."))
                }
            }
            .themed()
        }
    }
}
