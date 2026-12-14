import SwiftUI

struct ContentView: View {
    @EnvironmentObject var app: AppState
    @AppStorage("castEnabled") private var castEnabled = false

    var body: some View {
        if app.isLoggedIn {
            TabView {
                BibliotecaView()
                    .tabItem { Label("Biblioteca", systemImage: "books.vertical") }

                ExplorarView()
                    .tabItem { Label("Explorar", systemImage: "safari") }

                FuentesView()
                    .tabItem { Label("Fuentes", systemImage: "folder") }

                DescargasView()
                    .tabItem { Label("Descargas", systemImage: "arrow.down.circle") }

                AccountView()
                    .tabItem { Label("Cuenta", systemImage: "person.crop.circle") }
            }
            .tint(Theme.accent)
            .task {
                // Como la web: al abrir la app se sincroniza en silencio si DMM Cast está activado
                if castEnabled { await CastStore.shared.sync() }
            }
        } else {
            LoginView()
        }
    }
}
