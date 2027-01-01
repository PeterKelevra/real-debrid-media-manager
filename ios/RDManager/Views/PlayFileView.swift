import SwiftUI
import UIKit

/// Reproductor (misma interfaz que el de webdav-player): siempre a pantalla completa, sin barra de estado
/// ni barra de pestañas. Un toque muestra u oculta los controles y un doble toque salta ±10 s.
/// El vídeo se ajusta al ancho en vertical y llena la pantalla al girar el móvil.
struct PlayFileView: View {
    let title: String
    var link: String? = nil
    var directURL: URL? = nil
    /// Id de IMDb del título, para buscar subtítulos en OpenSubtitles (como en la web)
    var imdbId: String? = nil
    var mediaType: MediaType = .movie
    /// Clave estable del archivo, para guardar y retomar la posición
    var progressKey: String? = nil

    @Environment(\.dismiss) private var dismiss
    @StateObject private var player = PlayerController()
    /// Con pantalla externa el vídeo va allí y aquí solo quedan los controles
    @ObservedObject private var external = ExternalDisplay.shared
    @State private var url: URL?
    @State private var errorText: String?
    @ObservedObject private var network = Network.shared
    @State private var showControls = true
    @State private var sheet: PlayerSheet?
    /// Posición mientras el dedo arrastra la barra (nil = no se arrastra)
    @State private var scrubbing: Double?
    @State private var hideTask: Task<Void, Never>?

    enum PlayerSheet: String, Identifiable {
        case audio, subtitles, options
        var id: String { rawValue }
    }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Color.black.ignoresSafeArea()
                if url != nil {
                    // Sin «Rellenar pantalla», en horizontal el vídeo se queda entre los márgenes seguros para que
                    // la cámara (isla o muesca) no tape la imagen; rellenando ocupa toda la pantalla
                    if external.connected {
                        VStack(spacing: 10) {
                            Image(systemName: "airplayvideo").font(.system(size: 44, weight: .light))
                            Text("Reproduciendo en la pantalla externa").font(.subheadline)
                        }
                        .foregroundStyle(.white.opacity(0.6))
                        // Debajo de los botones centrales
                        .offset(y: 110)
                        .onAppear { external.show(player) }
                        .onDisappear { external.hide() }
                    } else {
                        VideoSurface(controller: player)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .ignoresSafeArea(.container, edges: player.fillScreen ? .all : .vertical)
                            .allowsHitTesting(false)
                    }

                    // Capa transparente que recibe los toques (la vista de VLC no los recibe)
                    Color.clear
                        .contentShape(Rectangle())
                        .ignoresSafeArea()
                        .gesture(tapGesture(width: geo.size.width))

                    if let error = player.errorMessage {
                        errorOverlay(error)
                    } else if player.isBuffering {
                        ProgressView().controlSize(.large).tint(.white)
                    }
                    if showControls || external.connected {
                        controls
                            .frame(width: geo.size.width, height: geo.size.height)
                            .transition(.opacity)
                    }
                } else {
                    // Aún sin vídeo (generando el enlace o con error): solo se puede cerrar
                    Group {
                        if let errorText {
                            ErrorNotice(message: errorText, style: .full, need: "Este archivo no está descargado: reproducirlo necesita conexión a internet.", onDark: true)
                        } else {
                            ProgressView("Generando enlace…").tint(.white).foregroundStyle(.white)
                        }
                    }
                    .frame(width: geo.size.width, height: geo.size.height)
                    PlayerCircleButton(systemImage: "xmark", accessibilityLabel: "Cerrar") { dismiss() }
                        .foregroundStyle(.white)
                        .padding(.horizontal)
                        .padding(.top, 8)
                        .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
                }
            }
        }
        .environment(\.colorScheme, .dark)
        .statusBarHidden(true)
        .persistentSystemOverlays(.hidden)
        // Al abrirse dentro de una pestaña (seguir viendo, descargas, historial) también tapa la barra inferior
        .toolbar(.hidden, for: .navigationBar, .tabBar)
        .task { await load() }
        .onChange(of: network.online) { _, online in
            if online, url == nil, errorText != nil {
                errorText = nil
                Task { await load() }
            }
        }
        .onAppear {
            Orientation.allowAll()
            UIApplication.shared.isIdleTimerDisabled = true
            #if DEBUG
            // Para probar en el simulador: `-debugLandscape` gira el reproductor a horizontal
            if ProcessInfo.processInfo.arguments.contains("-debugLandscape") {
                // Con el vídeo ya en marcha, para comprobar que se adapta al giro
                Task { try? await Task.sleep(nanoseconds: 8_000_000_000); Orientation.debugLandscape() }
            }
            #endif
        }
        .onDisappear {
            hideTask?.cancel()
            player.stop()
            external.hide()
            Orientation.portraitOnly()
            UIApplication.shared.isIdleTimerDisabled = false
        }
        .sheet(item: $sheet, onDismiss: scheduleHide) { which in
            switch which {
            case .audio: TracksSheet(player: player, kind: .audio, imdbId: imdbId, mediaType: mediaType)
            case .subtitles: TracksSheet(player: player, kind: .subtitles, imdbId: imdbId, mediaType: mediaType)
            case .options: PlayerOptionsSheet(player: player)
            }
        }
    }

    // MARK: - Controles

    private var controls: some View {
        VStack {
            HStack(spacing: 14) {
                PlayerCircleButton(systemImage: "xmark", accessibilityLabel: "Cerrar") { dismiss() }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.headline).lineLimit(1)
                    if player.isLocal {
                        Label("Descargado", systemImage: "arrow.down.circle.fill").font(.caption).foregroundStyle(.green)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                PlayerCircleButton(systemImage: "captions.bubble", accessibilityLabel: "Subtítulos") { open(.subtitles) }
                PlayerCircleButton(systemImage: "speaker.wave.2", accessibilityLabel: "Audio") { open(.audio) }
                PlayerCircleButton(systemImage: "gearshape", accessibilityLabel: "Opciones") { open(.options) }
            }
            .padding(.horizontal)
            .padding(.top, 8)

            Spacer()

            HStack(spacing: 40) {
                PlayerCircleButton(systemImage: "gobackward.10", size: 64, iconSize: 26, accessibilityLabel: "Retroceder 10 segundos") {
                    player.skip(-10); scheduleHide()
                }
                PlayerCircleButton(systemImage: player.isPlaying ? "pause.fill" : "play.fill", size: 84, iconSize: 38,
                                   accessibilityLabel: player.isPlaying ? "Pausa" : "Reproducir") {
                    player.togglePlay(); scheduleHide()
                }
                PlayerCircleButton(systemImage: "goforward.30", size: 64, iconSize: 26, accessibilityLabel: "Avanzar 30 segundos") {
                    player.skip(30); scheduleHide()
                }
            }

            Spacer()

            progressBar
                .padding()
        }
        .foregroundStyle(.white)
        .background(
            LinearGradient(colors: [.black.opacity(0.7), .clear, .clear, .black.opacity(0.7)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .allowsHitTesting(false)
        )
    }

    /// Barra de progreso con el tiempo transcurrido a la izquierda y el que queda a la derecha.
    private var progressBar: some View {
        VStack(spacing: 4) {
            Slider(
                value: Binding(
                    get: { scrubbing ?? player.position },
                    set: { scrubbing = $0 }
                ),
                in: 0...1,
                onEditingChanged: { editing in
                    if editing {
                        hideTask?.cancel()
                    } else {
                        if let s = scrubbing { player.seek(to: s) }
                        scrubbing = nil
                        scheduleHide()
                    }
                }
            )
            .tint(.white)
            HStack {
                let shown = scrubbing.map { $0 * player.duration } ?? player.currentTime
                Text(format(shown))
                Spacer()
                Text("-" + format(max(0, player.duration - shown)))
            }
            .font(.caption.monospacedDigit())
        }
    }

    private func errorOverlay(_ message: String) -> some View {
        VStack(spacing: 16) {
            Image(systemName: "exclamationmark.triangle").font(.largeTitle)
            Text(message).multilineTextAlignment(.center)
            Button("Cerrar") { dismiss() }.buttonStyle(.borderedProminent).tint(Theme.accent)
        }
        .foregroundStyle(.white)
        .padding()
    }

    // MARK: - Acciones

    private func open(_ which: PlayerSheet) {
        hideTask?.cancel()          // que los controles no se oculten con el panel abierto
        sheet = which
    }

    /// Un toque muestra u oculta los controles (nunca pausa); doble toque salta ±10 s según el lado.
    private func tapGesture(width: CGFloat) -> some Gesture {
        SpatialTapGesture(count: 2)
            .onEnded { value in
                player.skip(value.location.x < width / 2 ? -10 : 10)
                if showControls { scheduleHide() }
            }
            .exclusively(before: TapGesture().onEnded { toggleControls() })
    }

    private func toggleControls() {
        withAnimation(.easeInOut(duration: 0.2)) { showControls.toggle() }
        if showControls { scheduleHide() }
    }

    /// Oculta los controles a los 4 s, salvo en pausa, arrastrando la barra o con un panel abierto.
    private func scheduleHide() {
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard !Task.isCancelled, player.isPlaying, scrubbing == nil, sheet == nil else { return }
            withAnimation(.easeInOut(duration: 0.2)) { showControls = false }
        }
    }

    private func load() async {
        if let directURL {
            url = directURL
        } else if let link {
            do {
                let u = try await RealDebridAPI.shared.unrestrict(link: link)
                url = URL(string: u.download)
                if url == nil { errorText = "Enlace de descarga no válido" }
            } catch {
                errorText = error.userMessage
                return
            }
        } else {
            errorText = "No hay archivo que reproducir"
            return
        }
        if let url {
            // Las copias del dispositivo se vuelven a buscar por su clave: su ruta cambia entre instalaciones
            let direct = link == nil && !url.isFileURL ? url.absoluteString : nil
            player.load(url, progressKey: progressKey,
                        watch: WatchSource(title: title, link: link, directURL: direct, imdbId: imdbId, mediaType: mediaType))
            // Volver a cargar el subtítulo de OpenSubtitles que se eligió para este archivo
            if let external = player.takePendingExternalSubtitle(), let u = URL(string: external),
               let file = try? await Subtitles.download(u) {
                player.addSubtitle(file, source: external, label: player.pendingExternalLabel)
            }
            scheduleHide()
        }
    }

    private func format(_ seconds: Double) -> String {
        guard seconds.isFinite else { return "--:--" }
        let total = Int(max(0, seconds))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

/// Orientación de la pantalla: el reproductor permite girar el móvil; al salir vuelve a vertical.
@MainActor
enum Orientation {
    private static var scene: UIWindowScene? {
        // La del iPhone, no la de la pantalla externa
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.session.role == .windowApplication }
    }

    static func allowAll() { apply(.allButUpsideDown) }
    static func portraitOnly() { apply(.portrait) }
    #if DEBUG
    static func debugLandscape() { apply(.landscapeRight) }
    #endif

    private static func apply(_ mask: UIInterfaceOrientationMask) {
        guard let scene else { return }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
        scene.windows.first?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
    }
}
