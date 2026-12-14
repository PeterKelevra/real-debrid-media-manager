import Foundation
import SwiftUI

/// Estado global: si hay sesión iniciada (token guardado en el Keychain).
@MainActor
final class AppState: ObservableObject {
    @Published var isLoggedIn: Bool

    init() {
        let token = Keychain.loadToken()
        isLoggedIn = token != nil
        Task { await RealDebridAPI.shared.setToken(token) }
    }

    func login(token: String) async throws {
        Keychain.saveToken(token)
        await RealDebridAPI.shared.setToken(token)
        do {
            _ = try await RealDebridAPI.shared.user()
        } catch {
            // Token no válido: se descarta
            Keychain.deleteToken()
            await RealDebridAPI.shared.setToken(nil)
            throw error
        }
        isLoggedIn = true
    }

    func logout() {
        Keychain.deleteToken()
        Task { await RealDebridAPI.shared.setToken(nil) }
        isLoggedIn = false
    }
}
