import Foundation

/// Datos del archivo que se reproduce, para apuntarlo en "Seguir viendo".
struct WatchSource {
    let title: String
    /// Enlace de Real-Debrid del archivo (nil si se reproduce una dirección directa)
    let link: String?
    /// Dirección directa (historial de descargas de RD). Las copias del dispositivo se buscan por su clave.
    let directURL: String?
    let imdbId: String?
    let mediaType: MediaType
}

/// Archivo a medio ver: lo necesario para volver a abrir el reproductor en él.
struct WatchEntry: Codable, Identifiable, Hashable {
    /// Clave del archivo, la misma que guarda su posición ("hash|archivo", "offline|id" o "dl|id")
    let key: String
    let title: String
    let link: String?
    let directURL: String?
    /// Id para subtítulos (tt123 o tt123:temporada:episodio), si se conocía
    let imdbId: String?
    let type: String
    var seconds: Double
    var duration: Double
    var at: Date

    var id: String { key }
    var mediaType: MediaType { MediaType(rawValue: type) ?? .movie }
    var fraction: Double { duration > 0 ? min(max(seconds / duration, 0), 1) : 0 }
}

/// "Seguir viendo": lo que se dejó a medias, lo más reciente primero. Se guarda en el dispositivo.
@MainActor
final class WatchingStore: ObservableObject {
    static let shared = WatchingStore()
    private static let storeKey = "playback.watching"
    private static let limit = 30

    @Published private(set) var entries: [WatchEntry] = []

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.storeKey),
           let saved = try? JSONDecoder().decode([WatchEntry].self, from: data) {
            entries = saved
        }
    }

    /// Apunta la posición de un archivo. En su último minuto se considera visto y se quita (como su posición).
    func record(_ key: String, source: WatchSource, seconds: Double, duration: Double) {
        entries.removeAll { $0.key == key }
        if duration - seconds >= 60 {
            entries.insert(WatchEntry(key: key, title: source.title, link: source.link, directURL: source.directURL,
                                      imdbId: source.imdbId, type: source.mediaType.rawValue,
                                      seconds: seconds, duration: duration, at: Date()), at: 0)
            if entries.count > Self.limit { entries.removeLast(entries.count - Self.limit) }
        }
        save()
    }

    /// Quita un archivo de la lista y olvida su posición.
    func forget(_ key: String) {
        entries.removeAll { $0.key == key }
        PlaybackProgress.forget(key)
        save()
    }

    private func save() {
        if let data = try? JSONEncoder().encode(entries) {
            UserDefaults.standard.set(data, forKey: Self.storeKey)
        }
    }
}
