import SwiftUI

/// Biblioteca sin conexión: solo los títulos con archivos guardados en el dispositivo.
/// No consulta Real-Debrid: sale de las descargas guardadas y de la identificación ya hecha.
struct OfflineLibraryView: View {
    let type: MediaType
    let words: [String]
    let sort: LibrarySort

    @ObservedObject private var offline = OfflineStore.shared
    @ObservedObject private var index = LibraryIndex.shared
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 3)

    struct Group: Identifiable {
        let meta: MetaPreview
        var items: [OfflineItem]
        var id: String { "\(meta.type.rawValue):\(meta.id)" }
    }

    static func meta(_ key: String, index: LibraryIndex) -> MetaPreview? {
        let k = key.lowercased()
        let hash = String(k.split(separator: "|").first ?? "")
        return index.fileIdentified[k] ?? index.identified[hash]
    }

    /// Títulos identificados del tipo elegido, con sus archivos guardados.
    private var groups: [Group] {
        var byId: [String: Group] = [:]
        for item in offline.items {
            guard let m = Self.meta(item.key, index: index), m.type == type else { continue }
            let name = m.name.lowercased()
            guard words.allSatisfy({ name.contains($0) }) else { continue }
            byId["\(m.type.rawValue):\(m.id)", default: Group(meta: m, items: [])].items.append(item)
        }
        return byId.values.sorted { a, b in
            switch sort {
            case .name: return a.meta.name.localizedCompare(b.meta.name) == .orderedAscending
            case .rating: return (Double(a.meta.imdbRating ?? "") ?? 0) > (Double(b.meta.imdbRating ?? "") ?? 0)
            case .year: return (Int((a.meta.releaseInfo ?? "").prefix(4)) ?? 0) > (Int((b.meta.releaseInfo ?? "").prefix(4)) ?? 0)
            }
        }
    }

    /// Archivos guardados cuyo torrent no está identificado (se listan por su nombre, en ambos tipos).
    private var loose: [OfflineItem] {
        offline.items
            .filter { Self.meta($0.key, index: index) == nil }
            .filter { item in words.allSatisfy { item.title.lowercased().contains($0) } }
            .sorted { $0.createdAt > $1.createdAt }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            OfflineBanner(text: "Sin conexión. Solo se muestra lo que tienes descargado.")
                .padding(.horizontal, 16)
            if groups.isEmpty && loose.isEmpty {
                ContentUnavailableView(type == .movie ? "Sin películas descargadas" : "Sin series descargadas",
                                       systemImage: "internaldrive",
                                       description: Text("Lo que guardes para ver sin conexión aparecerá aquí cuando no tengas internet."))
                    .padding(.top, 24)
            }
            if !groups.isEmpty {
                LazyVGrid(columns: columns, spacing: 16) {
                    ForEach(groups) { g in
                        // Un solo archivo se reproduce; varios (episodios) abren su lista
                        NavigationLink(value: g.items.count == 1 ? LibraryRoute.offlineFile(g.items[0]) : LibraryRoute.offlineTitle(g.meta)) {
                            PosterCard(meta: g.meta, offline: true)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
            }
            if !loose.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Otros archivos (\(loose.count))")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.textSecondary)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 8)
                    ForEach(loose) { item in
                        NavigationLink(value: LibraryRoute.offlineFile(item)) {
                            OfflineFileRow(item: item)
                        }
                        .buttonStyle(.plain)
                        Divider().padding(.leading, 16)
                    }
                }
            }
        }
    }
}

/// Archivos guardados de un título (los episodios descargados de una serie).
struct OfflineTitleView: View {
    let meta: MetaPreview
    @ObservedObject private var offline = OfflineStore.shared
    @ObservedObject private var index = LibraryIndex.shared

    private var items: [OfflineItem] {
        offline.items
            .filter { OfflineLibraryView.meta($0.key, index: index)?.id == meta.id }
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(items) { item in
                    NavigationLink(value: LibraryRoute.offlineFile(item)) {
                        OfflineFileRow(item: item)
                    }
                    .buttonStyle(.plain)
                    Divider().padding(.leading, 16)
                }
            }
            .padding(.top, 8)
        }
        .navigationTitle(meta.name)
        .navigationBarTitleDisplayMode(.inline)
        .themed()
    }
}

/// Fila de un archivo guardado: nombre, tamaño e icono de reproducir.
struct OfflineFileRow: View {
    let item: OfflineItem

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "film").foregroundStyle(Theme.accent)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title.wrapFriendly).font(.subheadline).lineLimit(2)
                Text(ByteCountFormatter.string(fromByteCount: item.size, countStyle: .file))
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
            }
            Spacer(minLength: 8)
            Image(systemName: "play.fill").foregroundStyle(Theme.textSecondary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}
