import SwiftUI
import UIKit

/// Pantalla externa (AirPlay con duplicación de pantalla, o cable). Mientras el reproductor está abierto
/// se pone en ella una ventana propia solo con el vídeo, y el iPhone se queda con los controles.
/// Al cerrar el reproductor se quita la ventana y la pantalla vuelve a duplicar el iPhone.
@MainActor
final class ExternalDisplay: ObservableObject {
    static let shared = ExternalDisplay()

    @Published private(set) var connected = false
    private var scene: UIWindowScene?
    private var window: UIWindow?

    func connect(_ scene: UIWindowScene) {
        self.scene = scene
        connected = true
    }

    func disconnect(_ scene: UIScene) {
        guard scene === self.scene else { return }
        hide()
        self.scene = nil
        connected = false
    }

    /// Lleva el vídeo del reproductor a la pantalla externa.
    func show(_ player: PlayerController) {
        guard let scene else { return }
        let controller = UIViewController()
        controller.view = VideoSurface.Container(controller: player)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.isHidden = false
        self.window = window
    }

    func hide() {
        window?.isHidden = true
        window = nil
    }
}

final class ExternalDisplaySceneDelegate: NSObject, UIWindowSceneDelegate {
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        if let scene = scene as? UIWindowScene { ExternalDisplay.shared.connect(scene) }
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        ExternalDisplay.shared.disconnect(scene)
    }
}
