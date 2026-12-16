import Foundation
import SwiftUI
import VLCKit
import UIKit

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

/// Controla VLCKit: reproducción, posición, pistas de subtítulos y saltos de tiempo.
@MainActor
final class PlayerController: ObservableObject {
    let vlc = VLCMediaPlayer()

    @Published private(set) var isPlaying = false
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
    /// Subtítulo externo activo (URL del SRT de OpenSubtitles), si lo hay
    private(set) var externalSubtitle: String?
    /// Subtítulo externo guardado que hay que volver a cargar al abrir el archivo
    private(set) var pendingExternalSubtitle: String?
    /// Nombre del subtítulo externo activo (el de OpenSubtitles)
    private(set) var externalLabel: String?
    /// Nombre del subtítulo externo guardado, pendiente de volver a cargar
    private(set) var pendingExternalLabel: String?
    /// Índice de la pista que corresponde al subtítulo externo
    private var externalIndex: Int32?

    private var timer: Timer?
    /// Clave estable del archivo (para guardar su posición)
    private var progressKey: String?
    /// Posición a la que volver al empezar (segundos), hasta que VLC conozca la duración
    private var resumeAt: Double?
    private var lastSaved: Double = 0
    /// Preferencias guardadas del archivo, pendientes de aplicar cuando VLC conozca sus pistas
    private var pendingPrefs: PlaybackPrefs?

    /// Datos del archivo para apuntarlo en "Seguir viendo" (sin ellos solo se recuerda la posición)
    private var watch: WatchSource?

    func load(_ url: URL, progressKey: String?, watch: WatchSource? = nil) {
        self.progressKey = progressKey
        self.watch = watch
        resumeAt = progressKey.flatMap { PlaybackProgress.position($0) }
        pendingPrefs = progressKey.flatMap { PlaybackPrefsStore.get($0) }
        if let external = pendingPrefs?.subtitle, external.hasPrefix("ext:") {
            // Se mantiene como subtítulo externo elegido hasta que se vuelva a cargar, para no perderlo al guardar
            let url = String(external.dropFirst(4))
            pendingExternalSubtitle = url
            pendingExternalLabel = pendingPrefs?.subtitleLabel
            externalSubtitle = url
            externalLabel = pendingExternalLabel
        }
        vlc.media = VLCMedia(url: url)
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
        externalSubtitle = nil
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

    /// Adelanta (negativo) o retrasa (positivo) los subtítulos, en segundos.
    func adjustSubtitleDelay(by seconds: Double) {
        setSubtitleDelay(subtitleDelay + seconds)
    }

    func resetSubtitleDelay() {
        setSubtitleDelay(0)
    }

    private func setSubtitleDelay(_ seconds: Double) {
        subtitleDelay = (seconds * 10).rounded() / 10
        vlc.currentVideoSubTitleDelay = Int(subtitleDelay * 1_000_000)
        savePrefs()
    }

    /// Carga un subtítulo externo (SRT descargado) y lo deja activo.
    func addSubtitle(_ fileURL: URL, source: String? = nil, label: String? = nil) {
        let before = Set(subtitleIndexes)
        externalSubtitle = source
        externalLabel = label ?? externalLabel
        externalIndex = nil
        _ = vlc.addPlaybackSlave(fileURL, type: .subtitle, enforce: true)
        // VLC tarda un momento en registrar la pista nueva
        Task { @MainActor [weak self] in
            // VLC registra la pista nueva con retraso: se espera a que aparezca (hasta unos 4 s)
            for _ in 0..<13 {
                try? await Task.sleep(nanoseconds: 300_000_000)
                guard let self else { return }
                self.refresh()
                if let added = self.subtitleIndexes.first(where: { !before.contains($0) }) {
                    self.externalIndex = added
                    self.refresh()
                    self.vlc.selectTrack(at: Int(added), type: .text)
                    self.refresh()
                    self.savePrefs()
                    return
                }
            }
        }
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
        let tracks = vlc.textTracks
        subtitleIndexes = tracks.indices.map { Int32($0) }
        // El subtítulo externo muestra el nombre de OpenSubtitles en lugar de "Track N"
        subtitleNames = tracks.enumerated().map { i, t in
            (Int32(i) == externalIndex && externalSubtitle != nil ? externalLabel : nil) ?? t.trackName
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
        } else if activeSubtitle >= 0, subtitleNames.indices.contains(Int(activeSubtitle)) {
            prefs.subtitle = "name:\(subtitleNames[Int(activeSubtitle)])"
        } else {
            prefs.subtitle = "off"
        }
        prefs.delay = subtitleDelay
        prefs.subtitleLabel = externalSubtitle != nil ? externalLabel : nil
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
            Task { @MainActor in self?.refresh() }
        }
    }
}

/// Superficie de vídeo de VLC (solo dibuja el vídeo; los controles van encima en SwiftUI).
struct VideoSurface: UIViewRepresentable {
    let controller: PlayerController

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .black
        // La vista de vídeo no recibe toques: los gestos los gestiona SwiftUI
        view.isUserInteractionEnabled = false
        controller.vlc.drawable = view
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {}
}
