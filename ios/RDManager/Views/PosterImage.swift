import CryptoKit
import SwiftUI
import UIKit

/// Descarga y guarda las carátulas. A diferencia de AsyncImage, reintenta cuando una descarga falla
/// (corte de red, respuesta vacía o cancelada al hacer scroll) en vez de quedarse sin imagen.
/// Cada carátula se guarda además en un archivo, para que se vea también sin conexión.
@MainActor
final class PosterLoader {
    static let shared = PosterLoader()

    private let memory = NSCache<NSURL, UIImage>()
    private let session: URLSession

    private init() {
        memory.countLimit = 400
        let config = URLSessionConfiguration.default
        config.urlCache = URLCache(memoryCapacity: 20 << 20, diskCapacity: 200 << 20)
        config.timeoutIntervalForRequest = 20
        session = URLSession(configuration: config)
    }

    func cached(_ url: URL) -> UIImage? { memory.object(forKey: url as NSURL) }

    /// Carpeta de carátulas guardadas (en Caches: el sistema puede vaciarla si falta espacio).
    private static let folder: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("posters", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()

    private static func file(for url: URL) -> URL {
        let digest = SHA256.hash(data: Data(url.absoluteString.utf8))
        return folder.appendingPathComponent(digest.map { String(format: "%02x", $0) }.joined())
    }

    /// Carátula guardada en disco y si ya tiene más de 30 días (entonces se intenta renovar).
    private func stored(_ url: URL) -> (image: UIImage, stale: Bool)? {
        let file = Self.file(for: url)
        guard let data = try? Data(contentsOf: file), let image = UIImage(data: data) else { return nil }
        let date = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
        return (image, Date().timeIntervalSince(date) > 30 * 24 * 3600)
    }

    /// Deja guardadas las carátulas indicadas, para que se vean después sin conexión.
    func prefetch(_ urls: [String?]) async {
        for u in urls.compactMap({ $0 }).compactMap(URL.init(string:)) where stored(u) == nil {
            _ = await load(u)
        }
    }

    /// Hasta tres intentos. Del segundo en adelante se ignora la caché, por si guardó una respuesta mala.
    func load(_ url: URL) async -> UIImage? {
        if let hit = cached(url) { return hit }
        let saved = stored(url)
        // La guardada vale si es reciente o si no hay conexión para renovarla
        if let saved, !saved.stale || !Network.shared.online {
            memory.setObject(saved.image, forKey: url as NSURL)
            return saved.image
        }
        if !Network.shared.online {
            // Sin archivo guardado: se prueba con lo que quede en la caché de red (también la de versiones anteriores)
            var request = URLRequest(url: url)
            request.cachePolicy = .returnCacheDataDontLoad
            for s in [session, URLSession.shared] {
                if let (data, _) = try? await s.data(for: request), let image = UIImage(data: data) {
                    memory.setObject(image, forKey: url as NSURL)
                    try? data.write(to: Self.file(for: url), options: .atomic)
                    return image
                }
            }
            return nil
        }
        for attempt in 0..<3 {
            if attempt > 0 {
                try? await Task.sleep(nanoseconds: UInt64(attempt) * 1_500_000_000)
            }
            if Task.isCancelled { return nil }
            var request = URLRequest(url: url)
            if attempt > 0 { request.cachePolicy = .reloadIgnoringLocalCacheData }
            guard let (data, response) = try? await session.data(for: request),
                  let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let image = UIImage(data: data) else { continue }
            memory.setObject(image, forKey: url as NSURL)
            try? data.write(to: Self.file(for: url), options: .atomic)
            return image
        }
        // No se pudo renovar: sirve la guardada aunque sea antigua
        if let saved { memory.setObject(saved.image, forKey: url as NSURL) }
        return saved?.image
    }
}

/// Carátula de tamaño fijo 2:3. El marco no depende de la imagen, así todas ocupan lo mismo en los listados.
struct PosterImage: View {
    let url: String?
    var cornerRadius: CGFloat = 12
    @State private var loaded: UIImage?
    @ObservedObject private var network = Network.shared

    private var resolved: URL? { url.flatMap(URL.init(string:)) }

    var body: some View {
        // Lo ya descargado se pinta al momento, sin pasar por el hueco gris
        let image = loaded ?? resolved.flatMap { PosterLoader.shared.cached($0) }
        Color.clear
            .aspectRatio(2 / 3, contentMode: .fit)
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    Theme.card.overlay {
                        Image(systemName: "film")
                            .font(.title3)
                            .foregroundStyle(Theme.textSecondary.opacity(0.5))
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius))
            // Se repite cada vez que la carátula vuelve a aparecer: una que falló se reintenta sola
            .task(id: "\(url ?? "")|\(network.online)") {
                // También se repite al volver la conexión
                if loaded != nil { return }
                guard let resolved else { return }
                loaded = await PosterLoader.shared.load(resolved)
            }
            .onChange(of: url) { _, _ in loaded = nil }
    }
}

/// Valoración de IMDb para las carátulas: estrella pequeña y número en un solo texto, para que
/// comparta la línea de base con el año que tiene al lado.
struct RatingText: View {
    let rating: String

    var body: some View {
        (Text(Image(systemName: "star.fill")).font(.system(size: 9)).baselineOffset(0.5) + Text(" \(rating)"))
            .fixedSize()
    }
}
