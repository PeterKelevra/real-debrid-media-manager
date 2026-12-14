import Foundation

/// Episodio de una serie que está en tu Real-Debrid: archivo y enlace para reproducirlo.
struct LibraryEpisodeRef {
    let name: String
    let link: String
    /// Clave estable del archivo ("hash|fileId"), para retomar la posición
    let progressKey: String
}

/// Busca los episodios de una serie en tus torrents: un torrent por episodio o un pack con todos los capítulos.
enum SeriesLibrary {
    private static let pattern = try! NSRegularExpression(
        pattern: #"s(\d{1,2})[ ._-]?e(\d{1,3})|\b(\d{1,2})x(\d{2,3})\b"#, options: .caseInsensitive)

    /// Temporada y episodio según el nombre del archivo (SxxExx o 1x02).
    static func parse(_ path: String) -> (season: Int, episode: Int)? {
        let ns = path as NSString
        guard let m = pattern.firstMatch(in: path, range: NSRange(location: 0, length: ns.length)) else { return nil }
        let g = m.range(at: 1).location != NSNotFound ? 1 : 3
        guard let s = Int(ns.substring(with: m.range(at: g))), let e = Int(ns.substring(with: m.range(at: g + 1))) else { return nil }
        return (s, e)
    }

    /// Clave "temporada:episodio" -> archivo. Cuentan los torrents identificados como esta serie
    /// y los enviados a DMM Cast (su torrent está en tu Real-Debrid, así que hay enlace).
    static func episodes(imdbId: String, torrents: [RDTorrent], identified: [String: MetaPreview],
                         casts: [CastRecord]) async -> [String: LibraryEpisodeRef] {
        var castKeysByHash: [String: [String]] = [:]
        for c in casts where c.imdbId == imdbId {
            castKeysByHash[c.hash.lowercased()] = c.keys
        }
        var out: [String: LibraryEpisodeRef] = [:]
        for t in torrents {
            let hash = t.hash.lowercased()
            let isSeries = identified[hash].map { $0.id == imdbId && $0.type == .series } ?? false
            guard isSeries || castKeysByHash[hash] != nil else { continue }
            guard let info = try? await RealDebridAPI.shared.torrentInfo(id: t.id) else { continue }
            let videos = info.files.filter { $0.selected == 1 && isVideoPath($0.path) }
            for f in videos {
                guard let ep = parse(f.path), let link = info.linkByFile[f.id] else { continue }
                let key = "\(ep.season):\(ep.episode)"
                if out[key] == nil {
                    out[key] = LibraryEpisodeRef(name: (f.path as NSString).lastPathComponent, link: link,
                                                 progressKey: "\(hash)|\(f.id)")
                }
            }
            // Torrent de un solo episodio enviado a Cast sin SxxExx en el nombre: se usa la clave del envío
            if videos.count == 1, let keys = castKeysByHash[hash], keys.count == 1,
               let link = info.linkByFile[videos[0].id] {
                let parts = keys[0].split(separator: ":")
                if parts.count == 3, let s = Int(parts[1]), let e = Int(parts[2]), out["\(s):\(e)"] == nil {
                    out["\(s):\(e)"] = LibraryEpisodeRef(name: (videos[0].path as NSString).lastPathComponent, link: link,
                                                          progressKey: "\(hash)|\(videos[0].id)")
                }
            }
        }
        return out
    }
}
