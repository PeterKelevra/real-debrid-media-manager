import Foundation
import SwiftUI
import VLCKit
import UIKit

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

    private var timer: Timer?

    func load(_ url: URL) {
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
        if index < 0 {
            vlc.deselectAllTextTracks()
        } else {
            vlc.selectTrack(at: Int(index), type: .text)
        }
        refresh()
    }

    /// Carga un subtítulo externo (SRT descargado) y lo deja activo.
    func addSubtitle(_ fileURL: URL) {
        let before = Set(subtitleIndexes)
        _ = vlc.addPlaybackSlave(fileURL, type: .subtitle, enforce: true)
        // VLC tarda un momento en registrar la pista nueva
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 800_000_000)
            guard let self else { return }
            self.refresh()
            if let added = self.subtitleIndexes.first(where: { !before.contains($0) }) {
                self.selectSubtitle(added)
            }
        }
    }

    func stop() {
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
        subtitleNames = tracks.map { $0.trackName }
        activeSubtitle = Int32(tracks.firstIndex { $0.isSelected } ?? -1)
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
