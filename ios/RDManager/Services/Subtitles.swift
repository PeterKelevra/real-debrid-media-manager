import Foundation
import CryptoKit

/// Subtítulos del addon público de OpenSubtitles para Stremio (español e inglés), como en la web.
enum Subtitles {
    struct Option: Identifiable, Hashable {
        let id: String
        let lang: String
        let label: String
        let url: URL
    }

    private static let base = "https://opensubtitles-v3.strem.io"
    private static let langs = ["spa", "eng"]
    private static let names = ["spa": "Español", "eng": "Inglés"]

    private struct Response: Decodable {
        let subtitles: [Item]?
        struct Item: Decodable {
            let id: String?
            let lang: String
            let url: String
            let releaseGroup: String?
            let subtitleFileName: String?
        }
    }

    /// `imdbId` es tt123 (película). Si no hay resultados o falla la red, devuelve lista vacía.
    static func find(type: MediaType, imdbId: String) async -> [Option] {
        guard let url = URL(string: "\(base)/subtitles/\(type.rawValue)/\(imdbId).json"),
              let (data, response) = try? await URLSession.shared.data(from: url),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let decoded = try? JSONDecoder().decode(Response.self, from: data) else { return [] }

        let list = (decoded.subtitles ?? [])
            .filter { langs.contains($0.lang) }
            .sorted { langs.firstIndex(of: $0.lang)! < langs.firstIndex(of: $1.lang)! }
        var counts: [String: Int] = [:]
        var out: [Option] = []
        for s in list {
            guard let u = URL(string: s.url) else { continue }
            counts[s.lang, default: 0] += 1
            let base = names[s.lang] ?? s.lang
            let detail = detailName(s.releaseGroup, s.subtitleFileName) ?? "versión \(counts[s.lang]!)"
            out.append(Option(id: s.id ?? s.url, lang: s.lang, label: "\(base) · \(detail)", url: u))
        }
        return out
    }

    /// Descarga el SRT y lo guarda en el dispositivo para que VLC lo cargue como subtítulo.
    /// Si ya se descargó antes, se usa la copia guardada (también sin conexión).
    static func download(_ url: URL) async throws -> URL {
        let dest = cachedFile(url)
        if FileManager.default.fileExists(atPath: dest.path) { return dest }
        let (data, _) = try await URLSession.shared.data(from: url)
        try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: dest)
        return dest
    }

    /// Borra la copia guardada de un subtítulo.
    static func removeCached(_ url: URL) {
        try? FileManager.default.removeItem(at: cachedFile(url))
    }

    private static func cachedFile(_ url: URL) -> URL {
        let hash = SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Subtitles", isDirectory: true)
        return dir.appendingPathComponent("\(hash.prefix(32)).srt")
    }

    private static func detailName(_ group: String?, _ file: String?) -> String? {
        if let group, !group.isEmpty { return group }
        let base = (file ?? "")
            .replacingOccurrences(of: #"\.srt$"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "[._]", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        guard !base.isEmpty else { return nil }
        return base.count > 42 ? String(base.prefix(40)) + "…" : base
    }
}
