import UIKit

/// Recibe el aviso del sistema cuando hay descargas de fondo terminadas mientras la app estaba cerrada.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        DownloadDelegate.backgroundCompletion = completionHandler
    }
}
