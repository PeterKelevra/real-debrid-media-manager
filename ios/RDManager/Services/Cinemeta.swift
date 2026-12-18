import Foundation

/// Metadatos y catálogos de Cinemeta (API pública de Stremio, sin clave).
enum MediaType: String, CaseIterable, Identifiable {
    case movie, series
    var id: String { rawValue }
    var label: String { self == .movie ? "Películas" : "Series" }
}

struct MetaPreview: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let poster: String?
    let releaseInfo: String?
    let imdbRating: String?
    var type: MediaType = .movie

    enum CodingKeys: String, CodingKey { case id, name, poster, releaseInfo, imdbRating, type }

    init(id: String, name: String, poster: String?, releaseInfo: String?, imdbRating: String?, type: MediaType) {
        self.id = id
        self.name = name
        self.poster = poster
        self.releaseInfo = releaseInfo
        self.imdbRating = imdbRating
        self.type = type
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(poster, forKey: .poster)
        try c.encodeIfPresent(releaseInfo, forKey: .releaseInfo)
        try c.encodeIfPresent(imdbRating, forKey: .imdbRating)
        try c.encode(type.rawValue, forKey: .type)
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        poster = try c.decodeIfPresent(String.self, forKey: .poster)
        releaseInfo = try c.decodeIfPresent(String.self, forKey: .releaseInfo)
        imdbRating = try c.decodeIfPresent(String.self, forKey: .imdbRating)
        type = MediaType(rawValue: (try? c.decode(String.self, forKey: .type)) ?? "movie") ?? .movie
    }
}

struct MetaVideo: Decodable, Hashable {
    let id: String
    let season: Int
    let episode: Int
    let title: String?
    let name: String?
    let released: String?
    /// Miniatura y sinopsis del capítulo (no siempre vienen)
    var thumbnail: String? = nil
    var overview: String? = nil
}

struct MetaDetail: Decodable {
    let id: String
    let name: String
    let type: String
    let poster: String?
    let background: String?
    let description: String?
    let releaseInfo: String?
    let runtime: String?
    let imdbRating: String?
    let genres: [String]?
    let videos: [MetaVideo]?
}

enum CatalogID: String, CaseIterable, Identifiable {
    case top, imdbRating, year
    var id: String { rawValue }
    var label: String {
        switch self {
        case .top: return "Populares"
        case .imdbRating: return "Mejor valoradas"
        case .year: return "Novedades"
        }
    }
}

actor Cinemeta {
    static let shared = Cinemeta()
    private let base = "https://v3-cinemeta.strem.io"
    private let session = URLSession(configuration: .default)

    private struct CatalogResponse: Decodable { let metas: [MetaPreview] }
    private struct MetaResponse: Decodable { let meta: MetaDetail }

    private func get<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        guard let url = URL(string: "\(base)/\(path)") else { throw URLError(.badURL) }
        let (data, response) = try await session.data(from: url)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw URLError(.badServerResponse)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// Catálogo (populares, valoradas o novedades), opcionalmente por género y con paginación (skip).
    func catalog(type: MediaType, catalog: CatalogID, genre: String? = nil, skip: Int = 0) async throws -> [MetaPreview] {
        var extra = ""
        if let genre { extra += "genre=\(genre)" }
        if skip > 0 { extra += (extra.isEmpty ? "" : "&") + "skip=\(skip)" }
        let path = extra.isEmpty
            ? "catalog/\(type.rawValue)/\(catalog.rawValue).json"
            : "catalog/\(type.rawValue)/\(catalog.rawValue)/\(extra).json"
        let r = try await get(path, as: CatalogResponse.self)
        return r.metas.map { var m = $0; m.type = type; return m }
    }

    /// Búsqueda por texto en películas y series.
    func search(_ query: String) async throws -> [MetaPreview] {
        let q = query.trimmingCharacters(in: .whitespaces).addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        var out: [MetaPreview] = []
        for type in MediaType.allCases {
            let r = try? await get("catalog/\(type.rawValue)/top/search=\(q).json", as: CatalogResponse.self)
            out += (r?.metas ?? []).map { var m = $0; m.type = type; return m }
        }
        return out
    }

    func meta(type: MediaType, id: String) async throws -> MetaDetail {
        try await get("meta/\(type.rawValue)/\(id).json", as: MetaResponse.self).meta
    }
}
