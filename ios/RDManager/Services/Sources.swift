import Foundation

/// Resultado de una fuente de torrents (como TorrentResult de la web).
struct TorrentResult: Identifiable, Hashable {
    let hash: String
    let title: String
    /// Nombre del archivo dentro del torrent (para episodios de un pack)
    let filename: String?
    let quality: String
    let qualityRank: Int
    let seeders: Int
    let size: Double
    let sizeLabel: String
    let source: String
    let languages: String
    /// El addon indica que ya está en caché de Real-Debrid
    var cachedHint: Bool

    var id: String { hash }
}

/// Torrentio, Peerflix y MediaFusion, consultados en paralelo y unidos sin duplicados por hash.
enum Sources {
    static let torrentio = "https://torrentio.strem.fun"
    static let peerflix = "https://addon.peerflix.mov"
    static let mediafusion = "https://mediafusion.elfhosted.com"
    private static let mediafusionIdKey = "mediafusion.id"

    /// `id` es tt123 (película) o tt123:temporada:episodio (episodio de serie).
    static func fetchAll(type: MediaType, id: String, token: String) async throws -> [TorrentResult] {
        async let t = stream(base: "\(torrentio)/realdebrid=\(token)", type: type, id: id)
        async let p = stream(base: "\(peerflix)/realdebrid=\(token)", type: type, id: id)
        async let m = mediafusionStreams(type: type, id: id)
        let results = await [t, p, m]

        var byHash: [String: TorrentResult] = [:]
        var order: [String] = []
        for list in results {
            for r in list {
                if var prev = byHash[r.hash] {
                    prev.cachedHint = prev.cachedHint || r.cachedHint
                    byHash[r.hash] = prev
                } else {
                    byHash[r.hash] = r
                    order.append(r.hash)
                }
            }
        }
        if byHash.isEmpty && results.allSatisfy({ $0.isEmpty }) {
            // Sin resultados de ninguna fuente
            return []
        }
        return order.compactMap { byHash[$0] }
    }

    /// Espera máxima a cada buscador: uno lento no deja la lista cargando sin fin (los demás siguen valiendo).
    private static let timeout: TimeInterval = 15

    /// Un addon concreto. Si falla, devuelve lista vacía: las demás fuentes siguen funcionando.
    private static func stream(base: String, type: MediaType, id: String) async -> [TorrentResult] {
        guard let url = URL(string: "\(base)/stream/\(type.rawValue)/\(id).json"),
              let (data, response) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: timeout)),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return [] }
        return parse(data)
    }

    private static func mediafusionStreams(type: MediaType, id: String) async -> [TorrentResult] {
        guard let configId = try? await mediafusionId(),
              let url = URL(string: "\(mediafusion)/\(configId)/stream/\(type.rawValue)/\(id).json"),
              let (data, response) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: timeout)),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return [] }
        return parse(data)
    }

    /// Id de configuración de MediaFusion (se pide una vez y se guarda).
    private static func mediafusionId() async throws -> String {
        if let saved = UserDefaults.standard.string(forKey: mediafusionIdKey) { return saved }
        var req = URLRequest(url: URL(string: "\(mediafusion)/encrypt-user-data")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 10
        req.httpBody = MediaFusionConfig.json.data(using: .utf8)
        let (data, _) = try await URLSession.shared.data(for: req)
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard let id = json?["encrypted_str"] as? String else { throw URLError(.cannotParseResponse) }
        UserDefaults.standard.set(id, forKey: mediafusionIdKey)
        return id
    }

    // MARK: - Parseo (igual que getStreams de la web)

    private struct Streams: Decodable {
        let streams: [Stream]?
    }

    private struct Stream: Decodable {
        let name: String?
        let title: String?
        let description: String?
        let infoHash: String?
        let url: String?
        let behaviorHints: Hints?
        struct Hints: Decodable { let filename: String? }
    }

    static func parse(_ data: Data) -> [TorrentResult] {
        guard let decoded = try? JSONDecoder().decode(Streams.self, from: data) else { return [] }
        var seen = Set<String>()
        var out: [TorrentResult] = []
        for s in decoded.streams ?? [] {
            guard let hash = (s.infoHash ?? hashFromURL(s.url))?.lowercased(), !seen.contains(hash) else { continue }
            seen.insert(hash)
            let text = s.title ?? s.description ?? ""
            let lines = text.components(separatedBy: "\n")
            let meta = lines.first { $0.contains("👤") || $0.contains("💾") } ?? ""
            let langLine = lines.first { $0 != meta && $0.unicodeScalars.contains { (0x1F1E6...0x1F1FF).contains($0.value) } } ?? ""
            let titleLines = lines.filter { $0 != meta && $0 != langLine }
            // Sin la línea de datos (seeds, tamaño, origen): el origen puede llevar "4k" en el nombre
            let (quality, rank) = parseQuality("\(s.name ?? "") \(titleLines.joined(separator: " ")) \(s.behaviorHints?.filename ?? "")")
            let (size, label) = parseSize(meta.isEmpty ? text : meta)
            out.append(TorrentResult(
                hash: hash,
                title: titleLines.isEmpty ? (s.behaviorHints?.filename ?? hash) : titleLines.joined(separator: " · "),
                filename: s.behaviorHints?.filename,
                quality: quality,
                qualityRank: rank,
                seeders: Int(firstMatch(#"👤\s*(\d+)"#, in: meta) ?? "") ?? 0,
                size: size,
                sizeLabel: label,
                source: firstMatch(#"⚙️\s*(.+)$"#, in: meta)?.trimmingCharacters(in: .whitespaces) ?? "",
                languages: langLine.trimmingCharacters(in: .whitespaces),
                cachedHint: (s.name ?? "").range(of: #"\[RD\+\]|⚡"#, options: .regularExpression) != nil
            ))
        }
        return out
    }

    private static let qualityRules: [(pattern: String, label: String, rank: Int)] = [
        // 4k y uhd como palabra suelta: "Wolfmax4k" es el nombre de un grupo, no la calidad
        (#"2160|(?<![a-z0-9])(?:4k|uhd)(?![a-z0-9])"#, "4K", 4),
        (#"1080"#, "1080p", 3),
        (#"720"#, "720p", 2),
        (#"480|576|sd\b|dvd"#, "SD", 1),
    ]

    static func parseQuality(_ text: String) -> (String, Int) {
        for r in qualityRules where text.range(of: r.pattern, options: [.regularExpression, .caseInsensitive]) != nil {
            return (r.label, r.rank)
        }
        return ("?", 0)
    }

    private static func parseSize(_ text: String) -> (Double, String) {
        let pattern = #"💾\s*([\d.,]+)\s*([KMGT]B)|([\d.,]+)\s*([KMGT]B)\b"#
        guard let re = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
              let m = re.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length)) else { return (0, "") }
        let ns = text as NSString
        let g = m.range(at: 1).location != NSNotFound ? 1 : 3
        let number = ns.substring(with: m.range(at: g))
        let unit = ns.substring(with: m.range(at: g + 1)).uppercased()
        let mult: [String: Double] = ["KB": 1e3, "MB": 1e6, "GB": 1e9, "TB": 1e12]
        let value = Double(number.replacingOccurrences(of: ",", with: ".")) ?? 0
        return (value * (mult[unit] ?? 1), "\(number) \(unit)")
    }

    private static func hashFromURL(_ url: String?) -> String? {
        firstMatch(#"\b([a-fA-F0-9]{40})\b"#, in: url ?? "")
    }

    private static func firstMatch(_ pattern: String, in text: String) -> String? {
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length)),
              m.numberOfRanges > 1 else { return nil }
        return (text as NSString).substring(with: m.range(at: 1))
    }
}
