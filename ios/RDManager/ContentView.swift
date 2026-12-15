import SwiftUI

struct ContentView: View {
    @EnvironmentObject var app: AppState
    @AppStorage("castEnabled") private var castEnabled = false
    @State private var tab = 0
    /// Cambia cada vez que se entra en Biblioteca desde otra pestaña, para empezar siempre en el listado
    @State private var libraryVisit = 0

    var body: some View {
        if app.isLoggedIn {
            TabView(selection: $tab) {
                BibliotecaView()
                    .id(libraryVisit)
                    .tabItem { Label("Biblioteca", systemImage: "books.vertical") }
                    .tag(0)

                ExplorarView()
                    .tabItem { Label("Explorar", systemImage: "safari") }
                    .tag(1)

                FuentesView()
                    .tabItem { Label("Fuentes", systemImage: "folder") }
                    .tag(2)

                DescargasView()
                    .tabItem { Label("Descargas", systemImage: "arrow.down.circle") }
                    .tag(3)

                AccountView()
                    .tabItem { Label("Cuenta", systemImage: "person.crop.circle") }
                    .tag(4)
            }
            .tint(Theme.accent)
            .onChange(of: tab) { _, new in
                if new == 0 { libraryVisit += 1 }
            }
            .task {
                // Como la web: al abrir la app se sincroniza en silencio si DMM Cast está activado
                if castEnabled { await CastStore.shared.sync() }
            }
        } else {
            LoginView()
        }
    }
}
