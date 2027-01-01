import UIKit

/// Recibe el aviso del sistema cuando hay descargas de fondo terminadas mientras la app estaba cerrada.
final class AppDelegate: NSObject, UIApplicationDelegate {
    /// La pantalla externa (AirPlay) tiene su propio delegado; la del iPhone la sigue gestionando SwiftUI.
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        if session.role == .windowExternalDisplayNonInteractive {
            configuration.delegateClass = ExternalDisplaySceneDelegate.self
        }
        return configuration
    }

    func application(_ application: UIApplication,
                     handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        DownloadDelegate.backgroundCompletion = completionHandler
    }
}
