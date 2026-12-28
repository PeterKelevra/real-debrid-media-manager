import Foundation
import UIKit
import Network

/// Estado de la conexión del dispositivo. Las pantallas lo observan para avisar y para volver a cargar
/// cuando la conexión regresa.
///
/// No basta con lo que dice el sistema: puede dar la red por buena antes de que funcione (o sin salida
/// a internet, por ejemplo con una VPN). Por eso "en línea" significa que una petición real responde.
@MainActor
final class Network: ObservableObject {
    static let shared = Network()

    @Published private(set) var online = true
    private let monitor = NWPathMonitor()
    private var probing: Task<Void, Never>?

    private init() {
        monitor.pathUpdateHandler = { path in
            let ok = path.status == .satisfied
            Task { @MainActor in
                if !ok { Network.shared.set(false) }
                Network.shared.restartProbe()
            }
        }
        monitor.start(queue: DispatchQueue(label: "network.monitor"))
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification,
                                               object: nil, queue: .main) { _ in
            Task { @MainActor in Network.shared.restartProbe() }
        }
    }

    /// Una petición ha fallado por la conexión: se comprueba, aunque el sistema no haya avisado de nada.
    func verify() {
        if probing == nil { restartProbe() }
    }

    private func set(_ value: Bool) {
        if online != value { online = value }
    }

    /// Prueba la conexión y, mientras no la haya, insiste cada pocos segundos.
    private func restartProbe() {
        probing?.cancel()
        probing = Task {
            var delay: UInt64 = 1
            while !Task.isCancelled {
                let ok = await Self.reachable()
                if Task.isCancelled { return }
                set(ok)
                if ok { break }
                try? await Task.sleep(nanoseconds: delay * 1_000_000_000)
                delay = min(delay * 2, 5)
            }
            if !Task.isCancelled { probing = nil }
        }
    }

    /// Cualquier respuesta vale: solo importa que se llegue al servidor (no necesita token).
    private static func reachable() async -> Bool {
        var request = URLRequest(url: URL(string: "https://api.real-debrid.com/rest/1.0/time")!,
                                 cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 6)
        request.httpMethod = "HEAD"
        return (try? await URLSession.shared.data(for: request)) != nil
    }
}

extension Error {
    /// El fallo se debe a que no hay conexión (o a que se cortó a mitad).
    var isConnectionError: Bool {
        guard let e = self as? URLError else { return false }
        switch e.code {
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff,
             .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed:
            return true
        default:
            return false
        }
    }

    /// Mensaje para el usuario, en español. Los errores del sistema llegan en el idioma del dispositivo
    /// (o en inglés), así que los habituales se traducen aquí.
    var userMessage: String {
        if isConnectionError {
            Task { @MainActor in Network.shared.verify() }
            return "Sin conexión a internet"
        }
        if let e = self as? URLError {
            switch e.code {
            case .timedOut: return "El servidor tarda demasiado en responder"
            case .badServerResponse: return "El servidor ha respondido con un error"
            case .userAuthenticationRequired: return "Falta el token de Real-Debrid"
            case .cancelled: return "Operación cancelada"
            case .secureConnectionFailed, .serverCertificateUntrusted: return "No se pudo establecer una conexión segura"
            case .badURL, .unsupportedURL: return "Enlace no válido"
            default: return "No se pudo completar la operación"
            }
        }
        if self is DecodingError { return "La respuesta del servidor no es válida" }
        return localizedDescription
    }
}
