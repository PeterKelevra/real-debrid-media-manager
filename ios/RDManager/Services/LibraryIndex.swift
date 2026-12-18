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
        // Cambió la lógica de identificación (títulos con un número que parece un año): los no identificados se reintentan una vez
        if d.integer(forKey: "library.identifierVersion") < 3 {
            attempted = attempted.intersection(identified.keys)
            d.set(3, forKey: "library.identifierVersion")
        }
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
                    group.addTask {
                        // El contenido del torrent (nombres de sus archivos) también identifica la serie
                        let files = (try? await RealDebridAPI.shared.torrentInfo(id: t.id))?.files.map(\.path) ?? []
                        return (h, await TorrentIdentifier.resolve(t.filename, cast: cast, files: files))
                    }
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

    /// Títulos cuya valoración ya se pidió en esta sesión (los que no tienen no se piden en cada recarga)
    private var ratingTried: Set<String> = []

    /// Completa la valoración de los títulos que no la tienen: la búsqueda de Cinemeta (identificación por
    /// nombre y asociación a mano) no la trae; la ficha del título sí.
    func fillRatings() async {
        let missing = (Array(identified.values) + Array(fileIdentified.values))
            .filter { ($0.imdbRating ?? "").isEmpty }
        var ratings: [String: String] = [:]
        for m in missing {
            let id = "\(m.type.rawValue):\(m.id)"
            guard ratingTried.insert(id).inserted else { continue }
            if let r = (try? await Cinemeta.shared.meta(type: m.type, id: m.id))?.imdbRating, !r.isEmpty {
                ratings[id] = r
            }
        }
        guard !ratings.isEmpty else { return }
        func filled(_ m: MetaPreview) -> MetaPreview {
            guard (m.imdbRating ?? "").isEmpty, let r = ratings["\(m.type.rawValue):\(m.id)"] else { return m }
            return MetaPreview(id: m.id, name: m.name, poster: m.poster, releaseInfo: m.releaseInfo, imdbRating: r, type: m.type)
        }
        identified = identified.mapValues(filled)
        fileIdentified = fileIdentified.mapValues(filled)
        save()
    }

    /// Asocia el torrent a un título elegido por el usuario (prevalece sobre la identificación automática).
    func assign(torrent hash: String, meta: MetaPreview) {
        let h = hash.lowercased()
        identified[h] = meta
        attempted.insert(h)
        manual.insert(h)
        save()
    }

    /// Formato de exportación compartido con la web: clave (hash o hash|archivo), id, tipo y nombre.
    struct AssignmentEntry: Codable {
        let key: String
        let id: String
        let type: String
        let label: String?
    }

    struct AssignmentFile: Codable {
        let version: Int
        let assignments: [AssignmentEntry]
    }

    /// Asignaciones hechas a mano: de torrent y de archivo.
    func exportedAssignments() -> [AssignmentEntry] {
        var out: [AssignmentEntry] = []
        for h in manual {
            guard let m = identified[h] else { continue }
            out.append(AssignmentEntry(key: h, id: m.id, type: m.type.rawValue, label: m.name))
        }
        for (key, m) in fileIdentified {
            out.append(AssignmentEntry(key: key, id: m.id, type: m.type.rawValue, label: m.name))
        }
        return out
    }

    /// Aplica asignaciones importadas. Busca cada título en Cinemeta; si no responde, usa el nombre guardado.
    func importAssignments(_ entries: [AssignmentEntry]) async -> Int {
        var count = 0
        for e in entries {
            let type = MediaType(rawValue: e.type) ?? .movie
            let meta: MetaPreview
            if let d = try? await Cinemeta.shared.meta(type: type, id: e.id) {
                meta = MetaPreview(id: e.id, name: d.name, poster: d.poster, releaseInfo: d.releaseInfo,
                                   imdbRating: d.imdbRating, type: type)
            } else {
                // Sin respuesta de Cinemeta: la carátula se pide con la dirección habitual para ese id
                meta = MetaPreview(id: e.id, name: e.label ?? e.id,
                                   poster: "https://images.metahub.space/poster/small/\(e.id)/img", releaseInfo: nil,
                                   imdbRating: nil, type: type)
            }
            let parts = e.key.split(separator: "|")
            if parts.count == 2, let fileId = Int(parts[1]) {
                assignFile(torrent: String(parts[0]), fileId: fileId, meta: meta)
            } else {
                assign(torrent: e.key, meta: meta)
            }
            count += 1
        }
        return count
    }

    /// Quita la identificación que vino de un envío a Cast con ese id (no toca las asignaciones manuales).
    func clearCastIdentity(torrent hash: String, imdbId: String) {
        let h = hash.lowercased()
        guard !manual.contains(h), identified[h]?.id == imdbId else { return }
        identified[h] = nil
        attempted.remove(h)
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
