import Foundation
import Network

/// Estado de la conexión del dispositivo. Las pantallas lo observan para avisar y para volver a cargar
/// cuando la conexión regresa.
@MainActor
final class Network: ObservableObject {
    static let shared = Network()

    @Published private(set) var online = true
    private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { path in
            let ok = path.status == .satisfied
            Task { @MainActor in
                if Network.shared.online != ok { Network.shared.online = ok }
            }
        }
        monitor.start(queue: DispatchQueue(label: "network.monitor"))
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
        if isConnectionError { return "Sin conexión a internet" }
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
