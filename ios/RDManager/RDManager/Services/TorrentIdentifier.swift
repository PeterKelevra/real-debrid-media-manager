import Foundation

/// Identifica un torrent por su nombre contra Cinemeta: misma lógica que identifyTorrentName de la web.
enum TorrentIdentifier {
    private static let cutPattern = #"\b(?:19|20)\d{2}\b|\bS\d{1,2}(?:E\d+)?\b|\b\d{3,4}p\b|\bseason\b|\btemporada\b|[\[(]"#

    static func normalize(_ s: String) -> String {
        s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
            .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    /// Título sugerido a partir del nombre del torrent (como guessTitle de la web).
    static func guessTitle(_ name: String) -> String {
        let clean = cleanName(name)
        let cut = prefix(clean, before: cutPattern).trimmingCharacters(in: .whitespaces)
        return cut.isEmpty ? clean.trimmingCharacters(in: .whitespaces) : cut
    }

    /// Identifica un torrent: primero por el id de IMDb de su envío a DMM Cast, y si no, por el nombre.
    static func resolve(_ name: String, cast: CastRecord?) async -> MetaPreview? {
        if let cast {
            let type: MediaType = cast.keys.contains { $0.contains(":") } ? .series : .movie
            if let m = try? await Cinemeta.shared.meta(type: type, id: cast.imdbId) {
                return MetaPreview(id: cast.imdbId, name: m.name, poster: m.poster,
                                   releaseInfo: m.releaseInfo, imdbRating: m.imdbRating, type: type)
            }
        }
        return await identify(name)
    }

    static func identify(_ name: String) async -> MetaPreview? {
        let clean = cleanName(name)
        let title = prefix(clean, before: cutPattern).trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty else { return nil }
        let year = clean.range(of: #"\b(?:19|20)\d{2}\b"#, options: .regularExpression).map { String(clean[$0]) }
        let found = (try? await Cinemeta.shared.search(title)) ?? []
        var hits: [String: MetaPreview] = [:]
        for m in found {
            if normalize(m.name) != normalize(title) { continue }
            if let year, !(m.releaseInfo ?? "").hasPrefix(year) { continue }
            hits["\(m.type.rawValue):\(m.id)"] = m
        }
        return hits.count == 1 ? hits.values.first : nil
    }

    private static func cleanName(_ name: String) -> String {
        name.replacingOccurrences(of: #"\.[a-z0-9]{2,4}$"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "[._]+", with: " ", options: .regularExpression)
    }

    private static func prefix(_ s: String, before pattern: String) -> String {
        guard let r = s.range(of: pattern, options: [.regularExpression, .caseInsensitive]) else { return s }
        return String(s[..<r.lowerBound])
    }
}
