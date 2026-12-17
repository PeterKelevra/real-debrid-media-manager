import SwiftUI

struct ContentView: View {
    @EnvironmentObject var app: AppState
    @AppStorage("castEnabled") private var castEnabled = false
    @State private var tab = 0
    /// Pila de navegación de cada pestaña. Vacía = pantalla principal de la pestaña
    @State private var paths = Array(repeating: NavigationPath(), count: 5)

    /// Dentro de una ficha o un detalle, la pestaña deja de verse marcada
    private var inDetail: Bool { !paths[tab].isEmpty }

    /// Selección de la barra inferior: cada botón lleva siempre a la pantalla principal de su pestaña.
    /// Pulsar la pestaña en la que ya se está cierra el detalle abierto; al cambiar de pestaña,
    /// la que se deja también vuelve a su pantalla principal.
    private var selection: Binding<Int> {
        Binding(
            get: { tab },
            set: { new in
                paths[tab] = NavigationPath()
                paths[new] = NavigationPath()
                tab = new
            }
        )
    }

    var body: some View {
        if app.isLoggedIn {
            TabView(selection: selection) {
                BibliotecaView(path: $paths[0])
                    .tabItem { Label("Biblioteca", systemImage: "books.vertical") }
                    .tag(0)

                ExplorarView(path: $paths[1])
                    .tabItem { Label("Explorar", systemImage: "safari") }
                    .tag(1)

                FuentesView(path: $paths[2])
                    .tabItem { Label("Fuentes", systemImage: "folder") }
                    .tag(2)

                DescargasView(path: $paths[3])
                    .tabItem { Label("Descargas", systemImage: "arrow.down.circle") }
                    .tag(3)

                AccountView(path: $paths[4])
                    .tabItem { Label("Cuenta", systemImage: "person.crop.circle") }
                    .tag(4)
            }
            .tint(inDetail ? Theme.tabInactive : Theme.accent)
            #if DEBUG
            // Para probar el reproductor en el simulador: `-debugResume` abre el primer "Seguir viendo"
            .task {
                guard ProcessInfo.processInfo.arguments.contains("-debugResume"),
                      let entry = WatchingStore.shared.entries.first else { return }
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                paths[0].append(LibraryRoute.resume(entry))
            }
            #endif
            .task {
                // Como la web: al abrir la app se sincroniza en silencio si DMM Cast está activado
                if castEnabled { await CastStore.shared.sync() }
            }
            .task {
                // Las carátulas de lo descargado se guardan en el dispositivo para verlas sin conexión
                await PosterLoader.shared.prefetch(OfflineStore.shared.items.map {
                    OfflineLibraryView.meta($0.key, index: LibraryIndex.shared)?.poster
                })
            }
        } else {
            LoginView()
        }
    }
}
