import SwiftUI

/// Enviados a DMM Cast, con el mismo estilo que la web: carátula, nombre, tamaño, episodios, hace cuánto,
/// y el archivo. Tocar abre el título en Stremio; deslizar quita el envío.
struct CastHistoryView: View {
    @ObservedObject private var store = CastStore.shared
    @Environment(\.openURL) private var openURL

    static let relative: RelativeDateTimeFormatter = {
        let f = RelativeDateTimeFormatter()
        f.locale = Locale(identifier: "es")
        f.unitsStyle = .full
        return f
    }()

    var body: some View {
        List {
            ForEach(store.records.sorted { $0.at > $1.at }) { record in
                Button {
                    if let url = CastStore.stremioURL(record) { openURL(url) }
                } label: {
                    CastRow(record: record)
                }
                .buttonStyle(.plain)
                .swipeActions {
                    Button(role: .destructive) {
                        Task { await store.remove(record) }
                    } label: {
                        Label("Quitar", systemImage: "trash")
                    }
                }
            }
        }
        .listStyle(.plain)
        .overlay {
            if store.records.isEmpty {
                ContentUnavailableView("Nada enviado todavía", systemImage: "cast",
                                       description: Text("Sincroniza con DMM desde Cuenta o envía torrents desde su ficha."))
            }
        }
        .navigationTitle("Enviados a DMM Cast (\(store.records.count))")
        .navigationBarTitleDisplayMode(.inline)
        .themed()
    }
}

/// Una fila del historial: carátula y nombre desde Cinemeta (el título guardado es el respaldo).
private struct CastRow: View {
    let record: CastRecord
    @State private var name: String?
    @State private var poster: String?

    private var type: MediaType { record.keys.contains { $0.contains(":") } ? .series : .movie }

    var body: some View {
        HStack(spacing: 12) {
            PosterImage(url: poster, cornerRadius: 6)
                .frame(width: 44, height: 66)
            VStack(alignment: .leading, spacing: 3) {
                Text((name ?? record.title).wrapFriendly)
                    .font(.subheadline)
                    .lineLimit(2)
                Text(metaLine)
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
                if let file = record.file {
                    Text(file.wrapFriendly)
                        .font(.caption2)
                        .foregroundStyle(Theme.textSecondary.opacity(0.8))
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        .task {
            if let meta = try? await Cinemeta.shared.meta(type: type, id: record.imdbId) {
                name = meta.name
                poster = meta.poster
            }
        }
    }

    private var metaLine: String {
        var parts: [String] = []
        if let size = record.size { parts.append(ByteCountFormatter.string(fromByteCount: size, countStyle: .file)) }
        if record.keys.count > 1 { parts.append("\(record.keys.count) episodios") }
        if let date = ISO8601DateFormatter().date(from: record.at) {
            parts.append(CastHistoryView.relative.localizedString(for: date, relativeTo: Date()))
        }
        return parts.joined(separator: " · ")
    }
}
