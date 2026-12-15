import Foundation
import UserNotifications

/// Avisa con una notificación local cuando termina una descarga guardada sin conexión.
final class DownloadNotifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = DownloadNotifier()

    private var requested = false

    /// Pide permiso una sola vez, la primera vez que se empieza una descarga.
    func prepare() {
        guard !requested else { return }
        requested = true
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    func notifyCompleted(title: String) {
        let content = UNMutableNotificationContent()
        content.title = "Descarga completada"
        content.body = title
        content.sound = .default
        let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request)
    }

    /// Muestra el aviso también si la app está abierta.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
}
