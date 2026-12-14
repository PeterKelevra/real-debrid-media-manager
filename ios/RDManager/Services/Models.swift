import Foundation

struct RDUser: Decodable {
    let username: String
    let email: String?
    let avatar: String?
    let type: String
    /// Segundos de premium restantes
    let premium: Int?
    let expiration: String?
    let points: Int?

    var premiumDays: Int? { premium.map { $0 / 86400 } }
}

struct RDTorrent: Decodable, Identifiable, Hashable {
    let id: String
    let filename: String
    let hash: String
    let bytes: Int64
    let status: String
    let progress: Int
}

struct RDTorrentFile: Decodable, Identifiable, Hashable {
    let id: Int
    let path: String
    let bytes: Int64
    let selected: Int
}

struct RDTorrentInfo: Decodable {
    let id: String
    let filename: String
    let hash: String
    let bytes: Int64
    let status: String
    let progress: Int
    let files: [RDTorrentFile]
    let links: [String]
    let added: String?
    let seeders: Int?
    let speed: Int?
    let original_filename: String?

    /// Enlace de cada archivo seleccionado (RD devuelve los enlaces en el mismo orden que los archivos elegidos).
    var linkByFile: [Int: String] {
        let sel = files.filter { $0.selected == 1 }
        var map: [Int: String] = [:]
        if links.count == sel.count {
            for (i, f) in sel.enumerated() { map[f.id] = links[i] }
        } else if links.count == 1 {
            for f in sel { map[f.id] = links[0] }
        }
        return map
    }
}

struct RDAddedTorrent: Decodable {
    let id: String
    let uri: String
}

struct RDUnrestricted: Decodable {
    let id: String
    let filename: String
    let filesize: Int64
    let download: String
    let mimeType: String?
    let streamable: Int?
}

/// Errores de la API de Real-Debrid (`error` y `error_code` en el cuerpo).
struct RDAPIError: Decodable, LocalizedError {
    let error: String
    let error_code: Int?
    var errorDescription: String? { "Real-Debrid: \(error)" }
}

struct RDDownload: Decodable, Identifiable, Hashable {
    let id: String
    let filename: String
    let filesize: Int64
    let host: String?
    /// Enlace directo ya desbloqueado (no necesita unrestrict)
    let download: String
}
