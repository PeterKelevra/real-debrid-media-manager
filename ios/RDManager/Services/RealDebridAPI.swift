import Foundation

/// Cliente de la API de Real-Debrid. Las peticiones salen directamente desde el dispositivo:
/// no hay proxy ni CORS en una app nativa.
actor RealDebridAPI {
    static let shared = RealDebridAPI()

    private let base = URL(string: "https://api.real-debrid.com/rest/1.0")!
    /// Solo lo no reservado sin escapar: "&", "+" y "=" deben codificarse dentro de los valores.
    private let formSafe = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
    private let session = URLSession(configuration: .default)
    /// Se lee del Keychain al crear el cliente: así la primera petición al abrir la app ya lo tiene
    private var token: String? = Keychain.loadToken()

    func setToken(_ token: String?) {
        self.token = token
    }

    private func request(_ path: String, method: String = "GET", form: [String: String]? = nil) async throws -> Data {
        guard let token else { throw URLError(.userAuthenticationRequired) }
        // Se concatena como texto para que el "?" de la query no se codifique como parte de la ruta
        guard let url = URL(string: "\(base.absoluteString)/\(path)") else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let form {
            req.httpBody = form
                .map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: formSafe) ?? "")" }
                .joined(separator: "&")
                .data(using: .utf8)
            req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: req)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            if let err = try? JSONDecoder().decode(RDAPIError.self, from: data) { throw err }
            throw URLError(.badServerResponse)
        }
        return data
    }

    func user() async throws -> RDUser {
        try JSONDecoder().decode(RDUser.self, from: try await request("user"))
    }

    func torrents() async throws -> [RDTorrent] {
        try JSONDecoder().decode([RDTorrent].self, from: try await request("torrents?limit=500"))
    }

    func torrentInfo(id: String) async throws -> RDTorrentInfo {
        try JSONDecoder().decode(RDTorrentInfo.self, from: try await request("torrents/info/\(id)"))
    }

    /// Desbloquea un enlace del torrent y devuelve la URL de descarga directa.
    func unrestrict(link: String) async throws -> RDUnrestricted {
        try JSONDecoder().decode(RDUnrestricted.self,
                                 from: try await request("unrestrict/link", method: "POST", form: ["link": link]))
    }

    /// Enlaces ya generados (pestaña Fuentes > Descargas).
    func downloads() async throws -> [RDDownload] {
        try JSONDecoder().decode([RDDownload].self, from: try await request("downloads?limit=100"))
    }

    func deleteDownload(id: String) async throws {
        _ = try await request("downloads/delete/\(id)", method: "DELETE")
    }


    func addMagnet(hash: String, name: String) async throws -> String {
        let dn = name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        let magnet = "magnet:?xt=urn:btih:\(hash)&dn=\(dn)"
        let data = try await request("torrents/addMagnet", method: "POST", form: ["magnet": magnet])
        return try JSONDecoder().decode(RDAddedTorrent.self, from: data).id
    }

    func selectFiles(id: String, files: [Int]) async throws {
        _ = try await request("torrents/selectFiles/\(id)", method: "POST",
                              form: ["files": files.map(String.init).joined(separator: ",")])
    }

    func deleteTorrent(id: String) async throws {
        _ = try await request("torrents/delete/\(id)", method: "DELETE")
    }

    /// Añade un torrent por hash y selecciona sus vídeos (como addAndSelect de la web).
    /// Con `onlyFilename` solo se selecciona ese archivo (un episodio de un pack).
    func addAndSelect(hash: String, name: String, onlyFilename: String? = nil) async throws -> String {
        let id = try await addMagnet(hash: hash, name: name)
        for _ in 0..<40 {
            let info = try await torrentInfo(id: id)
            if info.status == "waiting_files_selection" {
                if let onlyFilename {
                    let only = info.files.filter { ($0.path as NSString).lastPathComponent == onlyFilename }.map(\.id)
                    try await selectFiles(id: id, files: only.isEmpty ? info.files.map(\.id) : only)
                    break
                }
                let videos = info.files.filter { isVideoPath($0.path) }.map(\.id)
                try await selectFiles(id: id, files: videos.isEmpty ? info.files.map(\.id) : videos)
                break
            }
            if info.status != "magnet_conversion" { break }
            try await Task.sleep(nanoseconds: 500_000_000)
        }
        return id
    }

    /// Vuelve a añadir el torrent con los archivos indicados y borra el anterior (igual que Reinsertar en la web).
    func reinsert(hash: String, name: String, oldId: String, fileIds: [Int]) async throws -> String {
        let newId = try await addMagnet(hash: hash, name: name)
        for _ in 0..<40 {
            let info = try await torrentInfo(id: newId)
            if info.status == "waiting_files_selection" {
                try await selectFiles(id: newId, files: fileIds)
                break
            }
            if info.status != "magnet_conversion" { break }
            try await Task.sleep(nanoseconds: 500_000_000)
        }
        try await deleteTorrent(id: oldId)
        return newId
    }
}

/// Indica si la ruta de un archivo es de vídeo (misma lista que la web).
func isVideoPath(_ path: String) -> Bool {
    let ext = (path as NSString).pathExtension.lowercased()
    return ["mkv", "mp4", "avi", "m4v", "mov", "webm", "ts", "m2ts", "wmv", "flv", "mpg", "mpeg", "iso"].contains(ext)
}
