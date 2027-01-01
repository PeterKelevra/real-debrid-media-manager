import Foundation
import SwiftUI
import VLCKit
import UIKit
import AVFoundation

/// Posición guardada de cada archivo, para continuar donde se dejó.
enum PlaybackProgress {
    private static let storeKey = "playback.progress"

    static func position(_ key: String) -> Double? {
        all()[key]
    }

    /// Guarda la posición. Si el archivo está en su último minuto, se olvida (se considera visto).
    static func save(_ key: String, seconds: Double, duration: Double) {
        var map = all()
        if duration > 0 && duration - seconds < 60 {
            map[key] = nil
        } else {
            map[key] = seconds
        }
        UserDefaults.standard.set(map, forKey: storeKey)
    }

    /// Olvida la posición de un archivo (al quitarlo de "Seguir viendo").
    static func forget(_ key: String) {
        var map = all()
        map[key] = nil
        UserDefaults.standard.set(map, forKey: storeKey)
    }

    private static func all() -> [String: Double] {
        UserDefaults.standard.dictionary(forKey: storeKey) as? [String: Double] ?? [:]
    }
}

/// Subtítulo de OpenSubtitles descargado para un archivo.
struct SavedSubtitle: Codable, Identifiable, Hashable {
    /// Dirección del SRT en OpenSubtitles
    let url: String
    let label: String
    var id: String { url }
}

/// Tamaño de letra de los subtítulos (se recuerda para todos los vídeos).
enum SubtitleSize: Int, CaseIterable, Identifiable {
    case smallest, small, normal, large, largest
    var id: Int { rawValue }

    /// Escala que se le pasa a VLC (1 = tamaño normal)
    var scale: Float { [0.65, 0.8, 1, 1.25, 1.6][rawValue] }
    var name: String { ["Muy pequeño", "Pequeño", "Normal", "Grande", "Muy grande"][rawValue] }

    static var saved: SubtitleSize {
        get {
            let defaults = UserDefaults.standard
            guard defaults.object(forKey: "subtitleSize") != nil else { return .normal }
            return SubtitleSize(rawValue: defaults.integer(forKey: "subtitleSize")) ?? .normal
        }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: "subtitleSize") }
    }
}

/// Preferencias de cada archivo: subtítulo, audio y retraso de subtítulos.
struct PlaybackPrefs: Codable {
    /// "off", "name:<pista embebida>" o "ext:<url del SRT de OpenSubtitles>"
    var subtitle: String?
    /// Nombre de la pista de audio elegida
    var audio: String?
    /// Retraso de subtítulos en segundos (positivo = más tarde)
    var delay: Double = 0
    /// Nombre con el que se eligió el subtítulo externo (el de OpenSubtitles, no "Track N")
    var subtitleLabel: String?
    /// Subtítulos de OpenSubtitles descargados para este archivo (quedan guardados en el dispositivo)
    var downloaded: [SavedSubtitle]?
}

enum PlaybackPrefsStore {
    private static let storeKey = "playback.prefs"

    static func get(_ key: String) -> PlaybackPrefs? { all()[key] }

    static func set(_ key: String, _ prefs: PlaybackPrefs) {
        var map = all()
        map[key] = prefs
        if let data = try? JSONEncoder().encode(map) {
            UserDefaults.standard.set(data, forKey: storeKey)
        }
    }

    private static func all() -> [String: PlaybackPrefs] {
        guard let data = UserDefaults.standard.data(forKey: storeKey),
              let map = try? JSONDecoder().decode([String: PlaybackPrefs].self, from: data) else { return [:] }
        return map
    }
}

/// Controla VLCKit: reproducción, posición, pistas de audio y subtítulos, velocidad y ajuste de imagen.
@MainActor
final class PlayerController: ObservableObject {
    let vlc = VLCMediaPlayer()
    /// Vista donde VLC pinta el vídeo. Es siempre la misma: pasa del iPhone a la pantalla externa y vuelve
    let videoView = UIView()

    init() {
        videoView.backgroundColor = .black
        videoView.isUserInteractionEnabled = false
        vlc.drawable = videoView
    }

    @Published private(set) var isPlaying = false
    /// Cargando: aún no ha empezado o la reproducción se ha quedado esperando datos
    @Published private(set) var isBuffering = true
    @Published private(set) var errorMessage: String?
    /// Posición 0...1
    @Published private(set) var position: Double = 0
    @Published private(set) var currentTime: Double = 0
    @Published private(set) var duration: Double = 0
    @Published private(set) var subtitleIndexes: [Int32] = []
    @Published private(set) var subtitleNames: [String] = []
    @Published private(set) var activeSubtitle: Int32 = -1
    @Published private(set) var audioIndexes: [Int32] = []
    @Published private(set) var audioNames: [String] = []
    @Published private(set) var activeAudio: Int32 = -1
    /// Retraso de subtítulos en segundos (positivo = más tarde)
    @Published private(set) var subtitleDelay: Double = 0
    @Published private(set) var playbackRate: Float = 1
    /// Rellenar la pantalla recortando (en vez de encajar con barras negras). Vale para todos los vídeos
    @Published private(set) var fillScreen = UserDefaults.standard.bool(forKey: "playerFillScreen")
    @Published private(set) var subtitleSize = SubtitleSize.saved
    /// Subtítulos de OpenSubtitles descargados para este archivo
    @Published private(set) var downloadedSubtitles: [SavedSubtitle] = []
    /// El archivo se reproduce desde el dispositivo (descargado)
    private(set) var isLocal = false
    /// Subtítulo externo activo (URL del SRT de OpenSubtitles), si lo hay
    private(set) var externalSubtitle: String?
    /// Subtítulo externo guardado que hay que volver a cargar al abrir el archivo
    private(set) var pendingExternalSubtitle: String?
    /// Nombre del subtítulo externo activo (el de OpenSubtitles)
    private(set) var externalLabel: String?
    /// Nombre del subtítulo externo guardado, pendiente de volver a cargar
    private(set) var pendingExternalLabel: String?
    /// Pista de VLC → subtítulo descargado que contiene (VLC las llama "Track N")
    private var externalTracks: [Int32: SavedSubtitle] = [:]

    private var timer: Timer?
    /// Clave estable del archivo (para guardar su posición)
    private var progressKey: String?
    /// Posición a la que volver al empezar (segundos), hasta que VLC conozca la duración
    private var resumeAt: Double?
    private var lastSaved: Double = 0
    /// Preferencias guardadas del archivo, pendientes de aplicar cuando VLC conozca sus pistas
    private var pendingPrefs: PlaybackPrefs?
    /// Para detectar que la reproducción se ha quedado parada esperando datos
    private var lastTickTime: Double = -1
    /// Último factor de escala puesto en VLC (0 = automático)
    private var appliedFactor: Float = 0
    /// Rellenar está activado pero VLC aún no conoce el tamaño del vídeo
    private var fillPending = false
    private var stalledTicks = 0

    /// Datos del archivo para apuntarlo en "Seguir viendo" (sin ellos solo se recuerda la posición)
    private var watch: WatchSource?

    func load(_ url: URL, progressKey: String?, watch: WatchSource? = nil) {
        self.progressKey = progressKey
        self.watch = watch
        isLocal = url.isFileURL
        resumeAt = progressKey.flatMap { PlaybackProgress.position($0) }
        pendingPrefs = progressKey.flatMap { PlaybackPrefsStore.get($0) }
        downloadedSubtitles = pendingPrefs?.downloaded ?? []
        if let external = pendingPrefs?.subtitle, external.hasPrefix("ext:") {
            // Se mantiene como subtítulo externo elegido hasta que se vuelva a cargar, para no perderlo al guardar
            let url = String(external.dropFirst(4))
            pendingExternalSubtitle = url
            pendingExternalLabel = pendingPrefs?.subtitleLabel
            externalSubtitle = url
            externalLabel = pendingExternalLabel
        }
        // La sesión de audio debe estar activa; si no, iOS puede silenciar la salida de VLC
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .moviePlayback, policy: .longFormVideo)
        try? session.setActive(true)

        let media = VLCMedia(url: url)
        // Más caché de red para vídeos remotos grandes (ms)
        media?.addOption(":network-caching=\(isLocal ? 300 : 3000)")
        media?.addOption(":file-caching=300")
        vlc.media = media
        vlc.currentSubTitleFontScale = subtitleSize.scale
        fillPending = fillScreen
        vlc.play()
        startTimer()
        refresh()
    }

    func togglePlay() {
        if vlc.isPlaying { vlc.pause() } else { vlc.play() }
        refresh()
    }

    func skip(_ seconds: Int32) {
        if seconds >= 0 { vlc.jumpForward(Double(seconds)) } else { vlc.jumpBackward(Double(-seconds)) }
        refresh()
    }

    func seek(to fraction: Double) {
        vlc.position = min(max(fraction, 0), 1)
        refresh()
    }

    /// Elige una pista de subtítulos (-1 = desactivados).
    func selectSubtitle(_ index: Int32) {
        let external = externalTracks[index]
        externalSubtitle = external?.url
        externalLabel = external?.label
        if index < 0 {
            vlc.deselectAllTextTracks()
        } else {
            vlc.selectTrack(at: Int(index), type: .text)
        }
        refresh()
        savePrefs()
    }

    /// Elige una pista de audio.
    func selectAudio(_ index: Int32) {
        vlc.selectTrack(at: Int(index), type: .audio)
        refresh()
        savePrefs()
    }

    /// Adelanta (negativo) o retrasa (positivo) los subtítulos, en segundos. Se recuerda para este archivo.
    func adjustSubtitleDelay(by seconds: Double) {
        setSubtitleDelay(subtitleDelay + seconds)
    }

    func setSubtitleDelay(_ seconds: Double) {
        // Pasos de 0,1 s, hasta ±60 s
        subtitleDelay = (max(-60, min(60, seconds)) * 10).rounded() / 10
        vlc.currentVideoSubTitleDelay = Int(subtitleDelay * 1_000_000)
        savePrefs()
    }

    func setRate(_ rate: Float) {
        vlc.rate = rate
        playbackRate = rate
    }

    /// Tamaño de letra de los subtítulos. No afecta a los que traen estilo propio (ASS) ni a los de imagen.
    func setSubtitleSize(_ size: SubtitleSize) {
        subtitleSize = size
        SubtitleSize.saved = size
        vlc.currentSubTitleFontScale = size.scale
    }

    /// Encajar (barras negras) o rellenar la pantalla recortando lo que sobra.
    func setFill(_ fill: Bool) {
        fillScreen = fill
        UserDefaults.standard.set(fill, forKey: "playerFillScreen")
        applyFill()
    }

    /// Para rellenar se usa el factor de escala de VLC: amplía el vídeo lo justo para cubrir la pantalla
    /// y recorta lo que sobra. 0 = encajar (automático, se adapta solo al girar el móvil).
    /// Se recalcula cada vez que cambia el tamaño de la vista (p. ej. al girar).
    func applyFill() {
        let view = videoView
        var factor: Float = 0
        let video = vlc.videoSize
        let box = view.bounds.size
        if fillScreen, video.width > 0, video.height > 0, box.width > 0, box.height > 0 {
            let videoRatio = video.width / video.height
            let boxRatio = box.width / box.height
            if abs(videoRatio - boxRatio) > 0.01 {
                let points = videoRatio < boxRatio ? box.width / video.width : box.height / video.height
                // VLC trabaja en píxeles: puntos × densidad de la pantalla
                let density = view.window?.screen.scale ?? view.traitCollection.displayScale
                factor = Float(points * max(density, 1))
            }
        }
        // Sin rellenar no se toca la escala salvo para volver a la automática
        if abs(appliedFactor - factor) > 0.001 {
            vlc.scaleFactor = factor
            appliedFactor = factor
        }
        fillPending = fillScreen && factor == 0 && (video.width == 0 || video.height == 0)
    }

    /// Carga un subtítulo externo (SRT descargado) y lo deja activo.
    func addSubtitle(_ fileURL: URL, source: String? = nil, label: String? = nil) {
        let saved = source.map { SavedSubtitle(url: $0, label: label ?? externalLabel ?? "Subtítulo descargado") }
        if let saved, !downloadedSubtitles.contains(where: { $0.url == saved.url }) {
            downloadedSubtitles.append(saved)
        }
        // Ya estaba cargado en VLC: solo se activa
        if let saved, let existing = externalTracks.first(where: { $0.value.url == saved.url })?.key {
            selectSubtitle(existing)
            return
        }
        let before = Set(subtitleIndexes)
        externalSubtitle = source
        externalLabel = saved?.label
        _ = vlc.addPlaybackSlave(fileURL, type: .subtitle, enforce: true)
        Task { @MainActor [weak self] in
            // VLC registra la pista nueva con retraso: se espera a que aparezca (hasta unos 4 s)
            for _ in 0..<13 {
                try? await Task.sleep(nanoseconds: 300_000_000)
                guard let self else { return }
                self.refresh()
                if let added = self.subtitleIndexes.first(where: { !before.contains($0) }) {
                    if let saved { self.externalTracks[added] = saved }
                    self.vlc.selectTrack(at: Int(added), type: .text)
                    self.refresh()
                    self.savePrefs()
                    return
                }
            }
        }
    }

    /// Borra un subtítulo descargado de este archivo (también su copia en el dispositivo).
    func removeDownloaded(_ sub: SavedSubtitle) {
        downloadedSubtitles.removeAll { $0.url == sub.url }
        if externalSubtitle == sub.url {
            externalSubtitle = nil
            externalLabel = nil
            vlc.deselectAllTextTracks()
        }
        if let u = URL(string: sub.url) { Subtitles.removeCached(u) }
        refresh()
        savePrefs()
    }

    /// Quita el subtítulo externo pendiente tras cargarlo (lo gestiona la vista).
    func takePendingExternalSubtitle() -> String? {
        defer { pendingExternalSubtitle = nil }
        return pendingExternalSubtitle
    }

    func stop() {
        saveProgress(force: true)
        savePrefs()
        timer?.invalidate()
        timer = nil
        vlc.stop()
    }

    func refresh() {
        isPlaying = vlc.isPlaying
        position = Double(vlc.position)
        currentTime = Double(vlc.time.intValue) / 1000
        duration = Double(vlc.media?.length.intValue ?? 0) / 1000
        let state = vlc.state
        if state == .error, errorMessage == nil {
            errorMessage = isLocal ? "No se pudo reproducir este archivo." : "Error al reproducir. Comprueba la conexión a internet."
        }
        let buffering = errorMessage == nil
            && (state == .opening || (duration == 0 && state != .paused) || stalledTicks >= 3)
        if buffering != isBuffering { isBuffering = buffering }

        let tracks = vlc.textTracks
        subtitleIndexes = tracks.indices.map { Int32($0) }
        // El subtítulo externo muestra el nombre de OpenSubtitles en lugar de "Track N"
        subtitleNames = tracks.enumerated().map { i, t in
            externalTracks[Int32(i)].map { "\($0.label) (descargado)" } ?? t.trackName
        }
        activeSubtitle = Int32(tracks.firstIndex { $0.isSelected } ?? -1)
        let audio = vlc.audioTracks
        audioIndexes = audio.indices.map { Int32($0) }
        audioNames = audio.map { $0.trackName }
        activeAudio = Int32(audio.firstIndex { $0.isSelected } ?? -1)

        // Continuar donde se dejó, en cuanto VLC conoce la duración del archivo
        if let resume = resumeAt, duration > 0 {
            resumeAt = nil
            if resume > 5 {
                vlc.position = min(resume / duration, 0.99)
            }
        }
        // Aplicar el audio, el subtítulo y el retraso guardados (cuando VLC ya tiene las pistas)
        if let prefs = pendingPrefs, !audioNames.isEmpty || duration > 0 {
            pendingPrefs = nil
            applyPrefs(prefs)
        }
        if fillPending { applyFill() }
        saveProgress(force: false)
    }

    private func applyPrefs(_ prefs: PlaybackPrefs) {
        if let name = prefs.audio, let i = vlc.audioTracks.firstIndex(where: { $0.trackName == name }) {
            vlc.selectTrack(at: i, type: .audio)
        }
        if let s = prefs.subtitle {
            if s == "off" {
                vlc.deselectAllTextTracks()
            } else if s.hasPrefix("name:"), let i = vlc.textTracks.firstIndex(where: { $0.trackName == String(s.dropFirst(5)) }) {
                vlc.selectTrack(at: i, type: .text)
            }
        }
        if prefs.delay != 0 {
            subtitleDelay = prefs.delay
            vlc.currentVideoSubTitleDelay = Int(prefs.delay * 1_000_000)
        }
        refresh()
    }

    /// Guarda el audio, el subtítulo y el retraso elegidos para este archivo.
    private func savePrefs() {
        guard let key = progressKey, duration > 0 else { return }
        var prefs = PlaybackPrefs()
        prefs.audio = audioNames.indices.contains(Int(activeAudio)) ? audioNames[Int(activeAudio)] : nil
        if let external = externalSubtitle {
            prefs.subtitle = "ext:\(external)"
        } else if activeSubtitle >= 0, let track = vlc.textTracks[safe: Int(activeSubtitle)] {
            prefs.subtitle = "name:\(track.trackName)"
        } else {
            prefs.subtitle = "off"
        }
        prefs.delay = subtitleDelay
        prefs.subtitleLabel = externalSubtitle != nil ? externalLabel : nil
        prefs.downloaded = downloadedSubtitles.isEmpty ? nil : downloadedSubtitles
        PlaybackPrefsStore.set(key, prefs)
    }

    /// Guarda la posición cada 5 segundos y al cerrar el reproductor.
    private func saveProgress(force: Bool) {
        guard let key = progressKey, duration > 0, currentTime > 3 else { return }
        guard force || abs(currentTime - lastSaved) >= 5 else { return }
        lastSaved = currentTime
        PlaybackProgress.save(key, seconds: currentTime, duration: duration)
        if let watch {
            WatchingStore.shared.record(key, source: watch, seconds: currentTime, duration: duration)
        }
    }

    private func startTimer() {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
    }

    private func tick() {
        // Si VLC dice que reproduce pero el tiempo no avanza, está esperando datos
        let now = Double(vlc.time.intValue) / 1000
        stalledTicks = vlc.isPlaying && abs(now - lastTickTime) < 0.01 ? stalledTicks + 1 : 0
        lastTickTime = now
        refresh()
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}

/// Superficie de vídeo de VLC (solo dibuja el vídeo; los controles van encima en SwiftUI).
/// Va dentro de un contenedor que avisa al cambiar de tamaño (al girar) para recalcular «Rellenar pantalla».
struct VideoSurface: UIViewRepresentable {
    let controller: PlayerController

    final class Container: UIView {
        private let video: UIView
        private weak var controller: PlayerController?

        init(controller: PlayerController) {
            video = controller.videoView
            self.controller = controller
            super.init(frame: .zero)
            backgroundColor = .black
            clipsToBounds = true
            // La vista de vídeo no recibe toques: los gestos los gestiona SwiftUI
            isUserInteractionEnabled = false
            addSubview(video)
        }

        required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            // El vídeo puede haberse ido ya a la otra pantalla
            guard video.superview === self else { return }
            video.frame = bounds
            controller?.applyFill()
        }
    }

    func makeUIView(context: Context) -> Container {
        let view = Container(controller: controller)
        // VLC da a su vista el tamaño del vídeo: que no imponga su tamaño al layout
        for axis in [NSLayoutConstraint.Axis.horizontal, .vertical] {
            view.setContentHuggingPriority(.defaultLow, for: axis)
            view.setContentCompressionResistancePriority(.defaultLow, for: axis)
        }
        return view
    }

    func updateUIView(_ uiView: Container, context: Context) {}

    /// Siempre exactamente el espacio disponible, sea cual sea la resolución del vídeo.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: Container, context: Context) -> CGSize? {
        proposal.replacingUnspecifiedDimensions()
    }
}
