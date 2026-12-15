import Foundation

/// Entrada de la lista de DMM (`/api/stremio/links`). imdbId puede ser `tt123` o `tt123:temporada:episodio`.
struct DmmCastLink: Decodable {
    let imdbId: String
    let hash: String
    let url: String
    let link: String
    /// Tamaño en MB
    let size: Double?
    let updatedAt: String?
}

/// Torrent enviado a DMM Cast (agrupado por hash y título).
struct CastRecord: Codable, Identifiable, Hashable {
    let hash: String
    let imdbId: String
    var title: String
    var keys: [String]
    var at: String
    var size: Int64?
    var file: String?

    var id: String { "\(hash)|\(imdbId)" }
}

enum DMMCastError: LocalizedError {
    case noToken
    case notReady
    case http(Int, String)

    var errorDescription: String? {
        switch self {
        case .noToken: return "Falta el token de Real-Debrid"
        case .notReady: return "Real-Debrid aún lo está descargando. Envíalo a DMM Cast cuando esté listo."
        case .http(let code, let body): return "DMM: error \(code)\(body.isEmpty ? "" : " · \(body)")"
        }
    }
}

/// Respuesta de DMM al enviar un torrent de la biblioteca.
enum DMMCastResponse {
    case done(imdbId: String, mediaType: String, season: String?, episode: String?)
    case needImdb
}

/// Cliente de DMM Cast. Desde la app nativa no hay CORS, así que se llama a DMM directamente.
enum DMMCast {
    static let base = "https://debridmediamanager.com"
    static let setupURL = URL(string: "\(base)/stremio")!

    /// Borra un envío de DMM (clave tt o tt:temporada:episodio del torrent).
    static func deleteLink(key: String, hash: String) async throws {
        guard let token = Keychain.loadToken() else { throw DMMCastError.noToken }
        var req = URLRequest(url: URL(string: "\(base)/api/stremio/deletelink")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let fields = ["imdbId": key, "hash": hash, "token": token]
        req.httpBody = fields.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")" }
            .joined(separator: "&").data(using: .utf8)
        _ = try await URLSession.shared.data(for: req)
    }

    /// Envía un torrent ya descargado en Real-Debrid. Si DMM no conoce el título, pide el id de IMDb.
    static func castLibrary(torrentId: String, hash: String, imdbId: String?) async throws -> DMMCastResponse {
        guard let token = Keychain.loadToken() else { throw DMMCastError.noToken }
        var comps = URLComponents(string: "\(base)/api/stremio/cast/library/\(torrentId):\(hash)")!
        if let imdbId { comps.queryItems = [URLQueryItem(name: "imdbId", value: imdbId)] }
        var req = URLRequest(url: comps.url!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.httpBody = "token=\(token.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")".data(using: .utf8)
        let (data, response) = try await URLSession.shared.data(for: req)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        if json["status"] as? String == "error" || !(200...299).contains(code) {
            let message = (json["errorMessage"] as? String) ?? (json["error"] as? String) ?? "error \(code)"
            throw DMMCastError.http(code, message)
        }
        switch json["status"] as? String {
        case "need_imdb_id":
            return .needImdb
        case "success":
            return .done(imdbId: json["imdbId"] as? String ?? "",
                         mediaType: json["mediaType"] as? String ?? "movie",
                         season: json["season"] as? String,
                         episode: json["episode"] as? String)
        default:
            throw DMMCastError.http(code, "respuesta inesperada")
        }
    }

    static func links() async throws -> [DmmCastLink] {
        guard let token = Keychain.loadToken() else { throw DMMCastError.noToken }
        var req = URLRequest(url: URL(string: "\(base)/api/stremio/links")!)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: req)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200...299).contains(code) else {
            // DMM explica el error en el cuerpo (p. ej. {"error": "..."}); se muestra tal cual
            let body = String(data: data, encoding: .utf8) ?? ""
            throw DMMCastError.http(code, String(body.prefix(200)))
        }
        // Se lee campo a campo para que un dato raro no tumbe la lista entera
        let obj = try JSONSerialization.jsonObject(with: data)
        let rows = (obj as? [[String: Any]]) ?? ((obj as? [String: Any])?["links"] as? [[String: Any]]) ?? []
        return rows.compactMap { d in
            guard let imdbId = d["imdbId"] as? String, let hash = d["hash"] as? String else { return nil }
            let size = (d["size"] as? NSNumber)?.doubleValue ?? Double(d["size"] as? String ?? "")
            return DmmCastLink(imdbId: imdbId, hash: hash,
                               url: d["url"] as? String ?? "", link: d["link"] as? String ?? "",
                               size: size, updatedAt: d["updatedAt"] as? String)
        }
    }
}

enum CastOutcome {
    case done(CastRecord)
    case needImdb
}

/// Historial de casts y sincronización con DMM (como syncCastsFromDmm de la web).
@MainActor
final class CastStore: ObservableObject {
    static let shared = CastStore()

    @Published private(set) var records: [CastRecord] = []
    @Published private(set) var syncing = false
    @Published private(set) var status: String?

    private init() {
        if let data = UserDefaults.standard.data(forKey: "cast.history"),
           let saved = try? JSONDecoder().decode([CastRecord].self, from: data) {
            records = saved
        }
    }

    func sync() async {
        guard !syncing else { return }
        syncing = true
        defer { syncing = false }
        do {
            let links = try await DMMCast.links()
            records = merge(links)
            save()
            status = records.isEmpty ? "No tienes nada en DMM Cast" : "\(records.count) enlaces sincronizados con DMM"
        } catch {
            status = error.localizedDescription
        }
    }

    private func merge(_ links: [DmmCastLink]) -> [CastRecord] {
        var groups: [String: CastRecord] = [:]
        var order: [String] = []
        let now = ISO8601DateFormatter().string(from: Date())
        for l in links {
            let hash = l.hash.lowercased()
            let imdb = String(l.imdbId.split(separator: ":").first ?? "")
            let id = "\(hash)|\(imdb)"
            let prev = records.first { $0.hash == hash && $0.imdbId == imdb }
            var rec = groups[id] ?? CastRecord(
                hash: hash,
                imdbId: imdb,
                title: prev?.title ?? imdb,
                keys: [],
                at: prev?.at ?? l.updatedAt ?? now,
                size: prev?.size ?? l.size.map { Int64($0 * 1024 * 1024) },
                file: prev?.file ?? String(l.url.drop(while: { $0 == "/" }))
            )
            if !rec.keys.contains(l.imdbId) { rec.keys.append(l.imdbId) }
            if groups[id] == nil { order.append(id) }
            groups[id] = rec
        }
        // Con varios episodios, un solo nombre de archivo no identifica el cast
        return order.compactMap { id in
            guard var r = groups[id] else { return nil }
            if r.keys.count > 1 { r.file = nil }
            return r
        }
    }

    /// Envía un torrent de la biblioteca a DMM Cast y lo guarda en el historial.
    func cast(info: RDTorrentInfo, imdbId: String? = nil) async throws -> CastOutcome {
        guard info.status == "downloaded" else { throw DMMCastError.notReady }
        switch try await DMMCast.castLibrary(torrentId: info.id, hash: info.hash, imdbId: imdbId) {
        case .needImdb:
            return .needImdb
        case .done(let imdb, _, let season, let episode):
            // DMM puede devolver tt123:temporada:episodio: el registro usa el id base
            let parts = imdb.split(separator: ":").map(String.init)
            let baseId = parts.first ?? imdb
            let s = season ?? (parts.count > 1 ? parts[1] : nil)
            let e = episode ?? (parts.count > 2 ? parts[2] : nil)
            let selected = info.files.filter { $0.selected == 1 }.map(\.path)
            let record = CastRecord(
                hash: info.hash.lowercased(),
                imdbId: baseId,
                title: info.filename,
                // Claves por episodio según los archivos (un pack tiene varios); sin SxxExx queda solo el id
                keys: Self.episodeKeys(baseId, paths: selected, season: s, episode: e),
                at: ISO8601DateFormatter().string(from: Date()),
                size: info.bytes,
                file: selected.count == 1 ? (selected[0] as NSString).lastPathComponent : nil
            )
            // Si este torrent se envió antes con otro id de IMDb, el envío antiguo se borra (DMM y aquí)
            for old in records where old.hash == record.hash && old.imdbId != baseId {
                for k in old.keys { try? await DMMCast.deleteLink(key: k, hash: old.hash) }
            }
            records.removeAll { $0.hash == record.hash }
            records.insert(record, at: 0)
            save()
            return .done(record)
        }
    }

    /// Claves tt:temporada:episodio que DMM usa para cada episodio (como guessCastKeys de la web).
    private static func episodeKeys(_ imdb: String, paths: [String], season: String?, episode: String?) -> [String] {
        var keys = Set<String>()
        if let season, let episode, let s = Int(season), let e = Int(episode) { keys.insert("\(imdb):\(s):\(e)") }
        let re = try! NSRegularExpression(pattern: #"s(\d{1,2})[ ._-]?e(\d{1,3})|\b(\d{1,2})x(\d{2,3})\b"#, options: .caseInsensitive)
        for p in paths {
            let ns = p as NSString
            guard let m = re.firstMatch(in: p, range: NSRange(location: 0, length: ns.length)) else { continue }
            let g = m.range(at: 1).location != NSNotFound ? 1 : 3
            if let s = Int(ns.substring(with: m.range(at: g))), let e = Int(ns.substring(with: m.range(at: g + 1))) {
                keys.insert("\(imdb):\(s):\(e)")
            }
        }
        return keys.isEmpty ? [imdb] : keys.sorted()
    }

    /// Episodios de una serie enviados a Cast, como "temporada:episodio" (normaliza claves con id completo).
    func castedEpisodes(for imdbId: String) -> Set<String> {
        var set = Set<String>()
        for c in records where c.imdbId.split(separator: ":").first.map(String.init) == imdbId {
            for k in c.keys {
                let p = k.split(separator: ":")
                if p.count >= 3, let s = Int(p[p.count - 2]), let e = Int(p[p.count - 1]) {
                    set.insert("\(s):\(e)")
                }
            }
        }
        return set
    }

    /// Quita un envío: lo borra en DMM (cada clave) y de la lista de la app.
    func remove(_ record: CastRecord) async {
        for k in record.keys { try? await DMMCast.deleteLink(key: k, hash: record.hash) }
        records.removeAll { $0.id == record.id }
        save()
        // Sin el envío, la identificación que vino de su id ya no vale: se vuelve a identificar por nombre
        await MainActor.run { LibraryIndex.shared.clearCastIdentity(torrent: record.hash, imdbId: record.imdbId) }
    }

    /// Quita los envíos cuyo torrent ya no está en Real-Debrid. Solo se llama con la lista de torrents cargada.
    func pruneCasts(keeping hashes: Set<String>) {
        let before = records.count
        records.removeAll { !hashes.contains($0.hash.lowercased()) }
        if records.count != before { save() }
    }

    /// Enlace para abrir el título en Stremio (como castOpenUrl de la web).
    static func stremioURL(_ record: CastRecord) -> URL? {
        let type = record.keys.contains { $0.contains(":") } ? "series" : "movie"
        return URL(string: "stremio:///detail/\(type)/\(record.imdbId)")
    }

    private func save() {
        UserDefaults.standard.set(try? JSONEncoder().encode(records), forKey: "cast.history")
    }
}
