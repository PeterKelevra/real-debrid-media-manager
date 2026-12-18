import Foundation

/// Episodio de una serie que está en tu Real-Debrid: archivo y enlace para reproducirlo.
struct LibraryEpisodeRef {
    let name: String
    let link: String
    /// Clave estable del archivo ("hash|fileId"), para retomar la posición
    let progressKey: String
    /// Hash del torrent (en minúsculas) y tamaño del archivo
    let hash: String
    let bytes: Int64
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
        pattern: #"s(\d{1,2})[ ._-]?e(\d{1,3})|\b(?:season|temporada)[ ._-]*(\d{1,2})[ ._-]*(?:episode|episodio|cap[ií]tulo|cap)[ ._-]*(\d{1,3})|\b(\d{1,2})x(\d{2,3})\b|\bcap[ ._-]?(\d{1,2})(\d{2})\b"#,
        options: .caseInsensitive)

    /// Temporada y episodio de un archivo (SxxExx, Temporada 1 Capítulo 2, 1x02 o Cap.SSEE).
    /// Manda el nombre del archivo: la carpeta de un pack suele llevar un rango (S01E01-E08) que haría
    /// pasar todos sus archivos por el primer episodio. La carpeta solo se usa si el nombre no dice nada.
    static func parse(_ path: String) -> (season: Int, episode: Int)? {
        let name = (path as NSString).lastPathComponent
        return parseName(name) ?? (name == path ? nil : parseName(path))
    }

    private static func parseName(_ text: String) -> (season: Int, episode: Int)? {
        let ns = text as NSString
        guard let m = pattern.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        // Cada formato ocupa dos grupos seguidos (temporada, episodio): vale el que haya coincidido
        for g in stride(from: 1, through: 7, by: 2) where m.range(at: g).location != NSNotFound {
            guard let s = Int(ns.substring(with: m.range(at: g))), let e = Int(ns.substring(with: m.range(at: g + 1))) else { return nil }
            return (s, e)
        }
        return nil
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
                                                      progressKey: "\(hash)|\(f.id)", hash: hash, bytes: f.bytes)
                }
            }
            // Torrent de un solo episodio sin SxxExx en el nombre: se usa la clave del envío a Cast
            let videos = selected.filter { isVideoPath($0.path) }
            if videos.count == 1, episodes.isEmpty, let cast = casts.first(where: { $0.hash.lowercased() == hash && $0.keys.count == 1 }),
               let link = info.linkByFile[videos[0].id] {
                let p = cast.keys[0].split(separator: ":")
                if p.count >= 3, let s = Int(p[p.count - 2]), let e = Int(p[p.count - 1]) {
                    episodes["\(s):\(e)"] = LibraryEpisodeRef(name: (videos[0].path as NSString).lastPathComponent,
                                                              link: link, progressKey: "\(hash)|\(videos[0].id)",
                                                              hash: hash, bytes: videos[0].bytes)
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

    /// Todos los archivos que tienes de cada episodio: uno por torrent que lo contenga.
    static func allEpisodeFiles(_ list: [SeriesTorrent]) -> [String: [LibraryEpisodeRef]] {
        var out: [String: [LibraryEpisodeRef]] = [:]
        for st in list {
            for (k, v) in st.episodes { out[k, default: []].append(v) }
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
