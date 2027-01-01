import Foundation

/// Identifica un torrent por su nombre contra Cinemeta: misma lógica que identifyTorrentName de la web.
enum TorrentIdentifier {
    /// Corte sin contar el año: el número que parece un año puede ser parte del título ("Blade Runner 2099").
    private static let cutNoYear = #"\bS\d{1,2}(?:E\d+)?\b|\b\d{3,4}p\b|\bseason\b|\btemporada\b|\bcap[ ._-]?\d{3,4}\b|[\[(]"#
    private static let yearPattern = #"\b(?:19|20)\d{2}\b"#
    private static let cutPattern = yearPattern + "|" + cutNoYear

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

    /// Identifica un torrent: primero por el id de IMDb de su envío a DMM Cast, y si no, por el nombre y el contenido.
    static func resolve(_ name: String, cast: CastRecord?, files: [String] = []) async -> MetaPreview? {
        if let cast {
            let type: MediaType = cast.keys.contains { $0.contains(":") } ? .series : .movie
            if let m = try? await Cinemeta.shared.meta(type: type, id: cast.imdbId) {
                return MetaPreview(id: cast.imdbId, name: m.name, poster: m.poster,
                                   releaseInfo: m.releaseInfo, imdbRating: m.imdbRating, type: type)
            }
        }
        return await identify(name, files: files)
    }

    /// Identifica por el nombre del torrent y, si no basta, por los nombres de sus archivos de vídeo.
    /// Si el nombre o los archivos traen episodios, solo se aceptan series.
    static func identify(_ name: String, files: [String] = []) async -> MetaPreview? {
        let clean = cleanName(name)
        let year = clean.range(of: #"\b(?:19|20)\d{2}\b"#, options: .regularExpression).map { String(clean[$0]) }
        let hasEpisodes = ([name] + files).contains { SeriesLibrary.parse($0) != nil }

        let names = [name] + files.filter({ isVideoPath($0) }).map({ ($0 as NSString).lastPathComponent })
        var titles: [String] = []
        for candidate in names {
            let t = titleOf(candidate)
            if !t.isEmpty, !titles.contains(t) { titles.append(t) }
            if titles.count == 3 { break }
        }
        // Después de los títulos normales (con el año como filtro), los que llevan dentro el número que parece un año
        // ("Blade Runner 2099", "Blade Runner 2049 2017"): título hasta ese número incluido, y como año el siguiente si lo hay
        var numbered: [(title: String, year: String?)] = []
        for candidate in names {
            let head = prefix(cleanName(candidate), before: cutNoYear)
            guard let first = head.range(of: yearPattern, options: .regularExpression) else { continue }
            let t = String(head[..<first.upperBound]).trimmingCharacters(in: .whitespaces)
            let next = head.range(of: yearPattern, options: .regularExpression, range: first.upperBound..<head.endIndex).map { String(head[$0]) }
            if !titles.contains(t), !numbered.contains(where: { $0.title == t }) { numbered.append((t, next)) }
            if numbered.count == 2 { break }
        }
        let candidates: [(title: String, year: String?)] = titles.map { ($0, year) } + numbered

        for (title, year) in candidates {
            let found = (try? await Cinemeta.shared.search(title)) ?? []
            var hits: [String: MetaPreview] = [:]
            for m in found {
                if !sameTitle(m.name, title) { continue }
                if let year, !(m.releaseInfo ?? "").hasPrefix(year) { continue }
                if hasEpisodes && m.type != .series { continue }
                hits["\(m.type.rawValue):\(m.id)"] = m
            }
            // Los capítulos se suelen nombrar sin el subtítulo de la serie ("El Inmortal" es
            // "El Inmortal: Gangs of Madrid"): si ninguna se llama igual, vale la única que empieza así
            if hits.isEmpty && hasEpisodes {
                for m in found where m.type == .series && sameTitle(mainTitle(m.name), title) {
                    if let year, !(m.releaseInfo ?? "").hasPrefix(year) { continue }
                    hits["\(m.type.rawValue):\(m.id)"] = m
                }
            }
            if hits.count == 1 { return hits.values.first }
        }
        return nil
    }

    /// Mismo título, o uno con una letra distinta si es largo (Resurreccion / Resurrection). Los cortos, exactos.
    static func sameTitle(_ catalogName: String, _ wanted: String) -> Bool {
        let a = normalize(catalogName), b = normalize(wanted)
        if a == b { return true }
        // La letra distinta no puede ser una cifra: "Blade Runner 2049" no es "Blade Runner 2099"
        let digits = { (t: String) in t.replacingOccurrences(of: "\\D+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces) }
        return b.count >= 12 && digits(a) == digits(b) && editDistance(a, b) <= 1
    }

    /// Nombre sin el subtítulo ("Título: subtítulo").
    private static func mainTitle(_ name: String) -> String {
        name.components(separatedBy: ": ").first ?? name
    }

    /// Distancia de edición (Levenshtein) entre dos textos.
    static func editDistance(_ x: String, _ y: String) -> Int {
        let a = Array(x), b = Array(y)
        if a.isEmpty { return b.count }
        if b.isEmpty { return a.count }
        var prev = Array(0...b.count)
        for i in 1...a.count {
            var cur = [i] + Array(repeating: 0, count: b.count)
            for j in 1...b.count {
                cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1))
            }
            prev = cur
        }
        return prev[b.count]
    }

    /// Título de un nombre de torrent o de archivo (lo que va antes de año, temporada, calidad o episodio).
    private static func titleOf(_ name: String) -> String {
        prefix(cleanName(name), before: cutPattern).trimmingCharacters(in: .whitespaces)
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
