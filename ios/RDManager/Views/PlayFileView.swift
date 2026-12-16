import SwiftUI
import UIKit

/// Reproductor: vídeo a pantalla completa con controles (cerrar, ±10 s, progreso, subtítulos y pantalla completa).
/// Admite vertical y horizontal; los controles se adaptan al giro.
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
    @State private var url: URL?
    @State private var errorText: String?
    @State private var controlsVisible = true
    @State private var fullscreen = false
    @State private var showSubtitles = false
    @State private var showAudio = false
    @State private var subtitleOptions: [Subtitles.Option] = []
    @State private var subtitleError: String?
    /// Posición mientras el dedo arrastra la barra (nil = no se arrastra)
    @State private var scrubbing: Double?
    @State private var hideTask: Task<Void, Never>?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if url != nil {
                VideoSurface(controller: player)
                    .ignoresSafeArea()
                    .allowsHitTesting(false)
            } else if let errorText {
                ErrorNotice(message: errorText, style: .full, need: "Este archivo no está descargado: reproducirlo necesita conexión a internet.", onDark: true)
            } else {
                ProgressView("Generando enlace…").tint(.white).foregroundStyle(.white)
            }
            // Un toque en el vídeo solo muestra u oculta los controles (nunca pausa)
            Color.black.opacity(0.001)
                .ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture { toggleControls() }
            if url != nil && controlsVisible {
                controls
                    .transition(.opacity)
            }
        }
        .statusBarHidden(fullscreen)
        .toolbar(.hidden, for: .navigationBar)
        .animation(.easeInOut(duration: 0.2), value: controlsVisible)
        .task { await load() }
        .onAppear { Orientation.allowAll() }
        .onDisappear {
            hideTask?.cancel()
            player.stop()
            Orientation.portraitOnly()
        }
        .sheet(isPresented: $showSubtitles) { subtitleSheet }
        .sheet(isPresented: $showAudio) { audioSheet }
    }

    // MARK: - Controles

    private var controls: some View {
        VStack {
            HStack(spacing: 4) {
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(.white)
                        .frame(width: 44, height: 44)
                        .background(.black.opacity(0.45), in: Circle())
                }
                .accessibilityLabel("Cerrar")
                .padding(.trailing, 8)
                Text(title)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                Spacer()
                // Arriba a la derecha: audio y subtítulos
                // El altavoz solo sale si el archivo trae más de una pista de audio
                if player.audioNames.count > 1 {
                    Button {
                        showAudio = true
                    } label: {
                        Image(systemName: "speaker.wave.2")
                            .font(.title3)
                            .frame(width: 40, height: 40)
                    }
                    .accessibilityLabel("Audio")
                }
                Button {
                    showSubtitles = true
                } label: {
                    Image(systemName: "captions.bubble")
                        .font(.title3)
                        .frame(width: 40, height: 40)
                }
                .accessibilityLabel("Subtítulos")
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 16)
            .padding(.top, 8)

            Spacer()

            HStack(spacing: 56) {
                Button { skip(-10) } label: {
                    Image(systemName: "gobackward.10")
                        .font(.system(size: 34))
                }
                Button { togglePlay() } label: {
                    Image(systemName: player.isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 44))
                }
                Button { skip(10) } label: {
                    Image(systemName: "goforward.10")
                        .font(.system(size: 34))
                }
            }
            .foregroundStyle(.white)
            .buttonStyle(.plain)

            Spacer()

            // Barra de progreso con los tiempos debajo y, a su derecha, pantalla completa (como en la web)
            HStack(alignment: .top, spacing: 8) {
                VStack(spacing: 6) {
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
                    .tint(Theme.accent)

                    // Debajo de la barra: transcurrido a la izquierda y duración a la derecha
                    HStack {
                        Text(format(scrubbing.map { $0 * player.duration } ?? player.currentTime))
                        Spacer()
                        Text(format(player.duration))
                    }
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.white)

                }
                Button {
                    toggleFullscreen()
                } label: {
                    Image(systemName: fullscreen ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
                        .font(.title3)
                        .foregroundStyle(.white)
                        .frame(width: 40, height: 32)
                }
                .accessibilityLabel(fullscreen ? "Salir de pantalla completa" : "Pantalla completa")
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 12)
        }
        .background(
            LinearGradient(colors: [.black.opacity(0.55), .clear, .clear, .black.opacity(0.55)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .allowsHitTesting(false)
        )
    }

    private var subtitleSheet: some View {
        NavigationStack {
            List {
                Section {
                    HStack {
                        Button {
                            player.adjustSubtitleDelay(by: -0.5)
                        } label: {
                            Label("Adelantar", systemImage: "minus.circle")
                        }
                        Spacer()
                        Text(String(format: "%+.1f s", player.subtitleDelay))
                            .font(.body.monospacedDigit())
                        Spacer()
                        Button {
                            player.adjustSubtitleDelay(by: 0.5)
                        } label: {
                            Label("Retrasar", systemImage: "plus.circle")
                        }
                    }
                    .buttonStyle(.borderless)
                    if player.subtitleDelay != 0 {
                        Button("Restablecer sincronía") {
                            player.resetSubtitleDelay()
                        }
                    }
                } header: {
                    Text("Sincronía de subtítulos")
                }
                Section("En el vídeo") {
                    Button {
                        player.selectSubtitle(-1)
                        showSubtitles = false
                    } label: {
                        row("Desactivados", selected: player.activeSubtitle == -1)
                    }
                    ForEach(Array(zip(player.subtitleIndexes, player.subtitleNames)), id: \.0) { index, name in
                        Button {
                            player.selectSubtitle(index)
                            showSubtitles = false
                        } label: {
                            row(name, selected: player.activeSubtitle == index)
                        }
                    }
                }
                Section("OpenSubtitles") {
                    if imdbId == nil {
                        Text("Este archivo no tiene un título identificado para buscar subtítulos.")
                            .foregroundStyle(Theme.textSecondary)
                    } else if subtitleOptions.isEmpty {
                        Text(subtitleError ?? "No hay subtítulos en español o inglés.")
                            .foregroundStyle(Theme.textSecondary)
                    }
                    ForEach(subtitleOptions) { option in
                        Button {
                            Task { await addExternal(option) }
                        } label: {
                            row(option.label, selected: player.externalSubtitle == option.url.absoluteString)
                        }
                    }
                }
            }
            .navigationTitle("Subtítulos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cerrar") { showSubtitles = false }
                }
            }
            .task { await loadSubtitles() }
            .themed()
        }
        .presentationDetents([.medium, .large])
    }

    /// Pistas de audio del archivo (idiomas o versiones). Se abre con el botón del altavoz.
    private var audioSheet: some View {
        NavigationStack {
            List {
                ForEach(Array(zip(player.audioIndexes, player.audioNames)), id: \.0) { index, name in
                    Button {
                        player.selectAudio(index)
                        showAudio = false
                    } label: {
                        row(name, selected: player.activeAudio == index)
                    }
                }
            }
            .navigationTitle("Audio")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cerrar") { showAudio = false }
                }
            }
            .themed()
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ text: String, selected: Bool) -> some View {
        HStack {
            Text(text).lineLimit(2)
            Spacer()
            if selected {
                Image(systemName: "checkmark").foregroundStyle(Theme.accent)
            }
        }
        .contentShape(Rectangle())
    }

    // MARK: - Acciones

    private func toggleControls() {
        controlsVisible.toggle()
        if controlsVisible { scheduleHide() }
    }

    private func scheduleHide() {
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if !Task.isCancelled && scrubbing == nil && !showSubtitles && !showAudio {
                controlsVisible = false
            }
        }
    }

    private func togglePlay() {
        player.togglePlay()
        scheduleHide()
    }

    private func skip(_ seconds: Int32) {
        player.skip(seconds)
        scheduleHide()
    }

    private func toggleFullscreen() {
        fullscreen.toggle()
        Orientation.set(landscape: fullscreen)
        scheduleHide()
    }

    private func addExternal(_ option: Subtitles.Option) async {
        showSubtitles = false
        do {
            let file = try await Subtitles.download(option.url)
            player.addSubtitle(file, source: option.url.absoluteString, label: option.label)
        } catch {
            errorText = "No se pudo cargar el subtítulo"
        }
    }

    private func loadSubtitles() async {
        guard let imdbId else { return }
        subtitleOptions = await Subtitles.find(type: mediaType, imdbId: imdbId)
        if subtitleOptions.isEmpty { subtitleError = nil }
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
        let total = Int(max(0, seconds))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

/// Orientación de la pantalla: el reproductor permite girar el móvil; al salir vuelve a vertical.
@MainActor
enum Orientation {
    private static var scene: UIWindowScene? {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    }

    static func allowAll() { apply(.allButUpsideDown) }
    static func portraitOnly() { apply(.portrait) }
    static func set(landscape: Bool) { apply(landscape ? .landscape : .allButUpsideDown) }

    private static func apply(_ mask: UIInterfaceOrientationMask) {
        guard let scene else { return }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
        scene.windows.first?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
    }
}
