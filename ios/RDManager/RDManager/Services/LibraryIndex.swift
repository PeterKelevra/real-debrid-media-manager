import Foundation

/// Identificación de los torrents de la biblioteca (carátula por hash). Se guarda en el dispositivo.
@MainActor
final class LibraryIndex: ObservableObject {
    static let shared = LibraryIndex()

    @Published private(set) var identified: [String: MetaPreview] = [:]
    @Published private(set) var attempted: Set<String> = []
    /// Asociaciones por archivo de colecciones: clave "hash|fileId"
    @Published private(set) var fileIdentified: [String: MetaPreview] = [:]
    /// Torrents asociados a mano: la identificación automática no los toca
    private var manual: Set<String> = []

    private init() {
        let d = UserDefaults.standard
        if let data = d.data(forKey: "library.identified"),
           let saved = try? JSONDecoder().decode([String: MetaPreview].self, from: data) {
            identified = saved
        }
        attempted = Set(d.stringArray(forKey: "library.attempted") ?? [])
        manual = Set(d.stringArray(forKey: "library.manual") ?? [])
        if let data = d.data(forKey: "library.files"),
           let saved = try? JSONDecoder().decode([String: MetaPreview].self, from: data) {
            fileIdentified = saved
        }
    }

    /// Asocia un archivo concreto de un torrent (colección) a un título.
    func assignFile(torrent hash: String, fileId: Int, meta: MetaPreview) {
        fileIdentified["\(hash.lowercased())|\(fileId)"] = meta
        save()
    }

    /// Quita la asociación de un archivo concreto.
    func unassignFile(torrent hash: String, fileId: Int) {
        fileIdentified["\(hash.lowercased())|\(fileId)"] = nil
        save()
    }

    /// Identifica los torrents pendientes, de 6 en 6. Los enviados a Cast se reintentan con su id de IMDb.
    func identify(_ torrents: [RDTorrent], casts: [CastRecord]) async {
        let castByHash = Dictionary(casts.map { ($0.hash.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
        let todo = torrents.filter { t in
            let h = t.hash.lowercased()
            if manual.contains(h) { return false }
            if !attempted.contains(h) { return true }
            return castByHash[h] != nil && identified[h] == nil
        }
        for start in stride(from: 0, to: todo.count, by: 6) {
            let batch = Array(todo[start..<min(start + 6, todo.count)])
            let results: [(String, MetaPreview?)] = await withTaskGroup(of: (String, MetaPreview?).self) { group in
                for t in batch {
                    let h = t.hash.lowercased()
                    let cast = castByHash[h]
                    group.addTask { (h, await TorrentIdentifier.resolve(t.filename, cast: cast)) }
                }
                var out: [(String, MetaPreview?)] = []
                for await r in group { out.append(r) }
                return out
            }
            for (hash, meta) in results {
                attempted.insert(hash)
                if let meta { identified[hash] = meta }
            }
            save()
        }
    }

    /// Asocia el torrent a un título elegido por el usuario (prevalece sobre la identificación automática).
    func assign(torrent hash: String, meta: MetaPreview) {
        let h = hash.lowercased()
        identified[h] = meta
        attempted.insert(h)
        manual.insert(h)
        save()
    }

    /// Quita la asociación manual: el torrent vuelve a identificarse por su nombre.
    func unassign(torrent hash: String) {
        let h = hash.lowercased()
        identified[h] = nil
        attempted.remove(h)
        manual.remove(h)
        save()
    }

    private func save() {
        let d = UserDefaults.standard
        d.set(try? JSONEncoder().encode(identified), forKey: "library.identified")
        d.set(Array(attempted), forKey: "library.attempted")
        d.set(Array(manual), forKey: "library.manual")
        d.set(try? JSONEncoder().encode(fileIdentified), forKey: "library.files")
    }
}
