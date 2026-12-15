import Foundation

/// Episodio de una serie que está en tu Real-Debrid: archivo y enlace para reproducirlo.
struct LibraryEpisodeRef {
    let name: String
    let link: String
    /// Clave estable del archivo ("hash|fileId"), para retomar la posición
    let progressKey: String
}

/// Torrent de tu Real-Debrid que pertenece a una serie, con sus episodios.
struct SeriesTorrent {
    let torrent: RDTorrent
    /// Episodios que contiene ("temporada:episodio") y su archivo
    let episodes: [String: LibraryEpisodeRef]
    let selectedCount: Int
    let totalCount: Int
    /// Suma de los ficheros seleccionados
    let selectedBytes: Int64
    /// Enviado a DMM Cast (cualquiera que sea el id de IMDb guardado)
    let isCast: Bool
}

/// Busca los torrents de tu Real-Debrid que pertenecen a una serie: los identificados como ella
/// y los enviados a DMM Cast. Un mismo torrent puede contener varios episodios (un pack).
enum SeriesLibrary {
    private static let pattern = try! NSRegularExpression(
        pattern: #"s(\d{1,2})[ ._-]?e(\d{1,3})|\b(\d{1,2})x(\d{2,3})\b|\bcap[ ._-]?(\d{1,2})(\d{2})\b"#,
        options: .caseInsensitive)

    /// Temporada y episodio según el nombre del archivo (SxxExx, 1x02 o Cap.SSEE).
    static func parse(_ path: String) -> (season: Int, episode: Int)? {
        let ns = path as NSString
        guard let m = pattern.firstMatch(in: path, range: NSRange(location: 0, length: ns.length)) else { return nil }
        if m.range(at: 5).location != NSNotFound {
            guard let s = Int(ns.substring(with: m.range(at: 5))), let e = Int(ns.substring(with: m.range(at: 6))) else { return nil }
            return (s, e)
        }
        let g = m.range(at: 1).location != NSNotFound ? 1 : 3
        guard let s = Int(ns.substring(with: m.range(at: g))), let e = Int(ns.substring(with: m.range(at: g + 1))) else { return nil }
        return (s, e)
    }

    static func load(imdbId: String, torrents: [RDTorrent], identified: [String: MetaPreview],
                     casts: [CastRecord]) async -> [SeriesTorrent] {
        let castHashes = Set(casts.map { $0.hash.lowercased() })
        // Un envío cuenta para esta serie si su id es el de la serie (si no, es de otra serie)
        let castForSeries = Set(casts.filter { $0.imdbId.split(separator: ":").first.map(String.init) == imdbId }
            .map { $0.hash.lowercased() })
        var out: [SeriesTorrent] = []
        for t in torrents {
            let hash = t.hash.lowercased()
            let isSeries = identified[hash].map { $0.id == imdbId && $0.type == .series } ?? false
            guard isSeries || castForSeries.contains(hash) else { continue }
            guard let info = try? await RealDebridAPI.shared.torrentInfo(id: t.id) else { continue }
            var episodes: [String: LibraryEpisodeRef] = [:]
            let selected = info.files.filter { $0.selected == 1 }
            for f in selected where isVideoPath(f.path) {
                guard let ep = parse(f.path), let link = info.linkByFile[f.id] else { continue }
                let key = "\(ep.season):\(ep.episode)"
                if episodes[key] == nil {
                    episodes[key] = LibraryEpisodeRef(name: (f.path as NSString).lastPathComponent, link: link,
                                                      progressKey: "\(hash)|\(f.id)")
                }
            }
            // Torrent de un solo episodio sin SxxExx en el nombre: se usa la clave del envío a Cast
            let videos = selected.filter { isVideoPath($0.path) }
            if videos.count == 1, episodes.isEmpty, let cast = casts.first(where: { $0.hash.lowercased() == hash && $0.keys.count == 1 }),
               let link = info.linkByFile[videos[0].id] {
                let p = cast.keys[0].split(separator: ":")
                if p.count >= 3, let s = Int(p[p.count - 2]), let e = Int(p[p.count - 1]) {
                    episodes["\(s):\(e)"] = LibraryEpisodeRef(name: (videos[0].path as NSString).lastPathComponent,
                                                              link: link, progressKey: "\(hash)|\(videos[0].id)")
                }
            }
            out.append(SeriesTorrent(
                torrent: t,
                episodes: episodes,
                selectedCount: selected.count,
                totalCount: info.files.count,
                selectedBytes: selected.reduce(Int64(0)) { $0 + $1.bytes },
                isCast: castHashes.contains(hash)
            ))
        }
        return out
    }

    /// Episodios del título que tienes en tu Real-Debrid (para reproducirlos desde la lista).
    static func episodeFiles(_ list: [SeriesTorrent]) -> [String: LibraryEpisodeRef] {
        var out: [String: LibraryEpisodeRef] = [:]
        for st in list {
            for (k, v) in st.episodes where out[k] == nil { out[k] = v }
        }
        return out
    }

    /// Episodios enviados a Cast: los de los torrents enviados que tienes (aunque el id de IMDb guardado sea otro).
    static func castEpisodes(_ list: [SeriesTorrent]) -> Set<String> {
        var out = Set<String>()
        for st in list where st.isCast {
            out.formUnion(st.episodes.keys)
        }
        return out
    }
}
