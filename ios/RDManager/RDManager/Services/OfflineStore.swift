import Foundation

/// Archivo guardado para verlo sin conexión (en Application Support de la app).
struct OfflineItem: Codable, Identifiable, Hashable {
    let id: String
    /// Hash del torrent y archivo ("hash|fileId")
    let key: String
    let title: String
    let ext: String
    let size: Int64
    let createdAt: Date

    var localURL: URL { OfflineStore.directory.appendingPathComponent("\(id).\(ext)") }
}

struct RunningDownload: Identifiable {
    let id: String
    let key: String
    let title: String
    var progress: Double
    var error: String?
}

/// Descargas para ver sin conexión. Usan una sesión de fondo de iOS: siguen aunque la app se cierre,
/// y al volver a abrirla se recuperan las que estaban en curso.
@MainActor
final class OfflineStore: ObservableObject {
    static let shared = OfflineStore()
    nonisolated static let sessionIdentifier = "com.pedropena.rdmanager.offline"
    private static let pendingKey = "offline.pending"

    @Published private(set) var items: [OfflineItem] = []
    @Published private(set) var running: [RunningDownload] = []

    /// Descargas en curso (persistidas: sobreviven al cierre de la app)
    private var pending: [String: OfflineItem] = [:]
    private let session: URLSession

    nonisolated static var directory: URL {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("offline", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    nonisolated static func key(hash: String, fileId: Int) -> String { "\(hash.lowercased())|\(fileId)" }

    private init() {
        let index = Self.directory.appendingPathComponent("index.json")
        if let data = try? Data(contentsOf: index), let saved = try? JSONDecoder().decode([OfflineItem].self, from: data) {
            items = saved
        }
        if let data = UserDefaults.standard.data(forKey: Self.pendingKey),
           let saved = try? JSONDecoder().decode([String: OfflineItem].self, from: data) {
            pending = saved
        }
        let config = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
        config.sessionSendsLaunchEvents = true
        session = URLSession(configuration: config, delegate: DownloadDelegate(), delegateQueue: nil)
        running = pending.values
            .sorted { $0.createdAt > $1.createdAt }
            .map { RunningDownload(id: $0.id, key: $0.key, title: $0.title, progress: 0, error: nil) }
        reconnect()
    }

    /// Tras reabrir la app: las descargas que el sistema sigue haciendo se vuelven a enlazar;
    /// las que ya no existen se marcan como interrumpidas.
    private func reconnect() {
        session.getAllTasks { [weak self] tasks in
            let alive = Set(tasks.compactMap { $0.taskDescription?.split(separator: "|").first.map(String.init) })
            Task { @MainActor in
                guard let self else { return }
                for id in self.pending.keys where !alive.contains(id) {
                    self.fail(id, "La descarga se interrumpió")
                }
            }
        }
    }

    func saved(_ key: String) -> OfflineItem? { items.first { $0.key == key } }
    func download(_ key: String) -> RunningDownload? { running.first { $0.key == key && $0.error == nil } }

    func start(key: String, title: String, link: String) async {
        let tempId = UUID().uuidString
        running.append(RunningDownload(id: tempId, key: key, title: title, progress: 0, error: nil))
        do {
            let u = try await RealDebridAPI.shared.unrestrict(link: link)
            guard let url = URL(string: u.download) else { throw URLError(.badURL) }
            let ext = (u.filename as NSString).pathExtension.lowercased()
            let item = OfflineItem(id: tempId, key: key, title: title, ext: ext.isEmpty ? "mkv" : ext,
                                   size: u.filesize, createdAt: Date())
            pending[tempId] = item
            savePending()
            let task = session.downloadTask(with: url)
            task.taskDescription = "\(tempId)|\(item.ext)"
            task.resume()
        } catch {
            fail(tempId, error.localizedDescription)
        }
    }

    func updateProgress(_ id: String, _ fraction: Double) {
        if let i = running.firstIndex(where: { $0.id == id }) { running[i].progress = fraction }
    }

    func completed(_ id: String) {
        guard let item = pending.removeValue(forKey: id) else { return }
        savePending()
        running.removeAll { $0.id == id }
        items.insert(item, at: 0)
        save()
    }

    func fail(_ id: String, _ message: String) {
        pending[id] = nil
        savePending()
        if let i = running.firstIndex(where: { $0.id == id }) {
            running[i].error = message
        } else if let p = pending.values.first(where: { $0.id == id }) {
            running.append(RunningDownload(id: id, key: p.key, title: p.title, progress: 0, error: message))
        }
    }

    /// Quita una descarga de la lista; si sigue en curso, también se cancela.
    func dismiss(_ id: String) {
        running.removeAll { $0.id == id }
        pending[id] = nil
        savePending()
        session.getAllTasks { tasks in
            for t in tasks where t.taskDescription?.hasPrefix(id) == true { t.cancel() }
        }
    }

    func remove(_ item: OfflineItem) {
        try? FileManager.default.removeItem(at: item.localURL)
        items.removeAll { $0.id == item.id }
        save()
    }

    private func save() {
        let data = try? JSONEncoder().encode(items)
        try? data?.write(to: Self.directory.appendingPathComponent("index.json"))
    }

    private func savePending() {
        UserDefaults.standard.set(try? JSONEncoder().encode(pending), forKey: Self.pendingKey)
    }
}

/// Recibe el progreso del sistema en su hilo y lo pasa a OfflineStore.
final class DownloadDelegate: NSObject, URLSessionDownloadDelegate {
    /// Lo entrega el sistema al despertar la app para una sesión de fondo; hay que llamarlo al terminar.
    nonisolated(unsafe) static var backgroundCompletion: (() -> Void)?

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let id = Self.parse(downloadTask).id, totalBytesExpectedToWrite > 0 else { return }
        let fraction = Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)
        Task { @MainActor in OfflineStore.shared.updateProgress(id, fraction) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        let (idOpt, extOpt) = Self.parse(downloadTask)
        guard let id = idOpt, let ext = extOpt else { return }
        // El archivo temporal se borra al volver de este método: se mueve aquí mismo
        if let http = downloadTask.response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            Task { @MainActor in OfflineStore.shared.fail(id, "Real-Debrid respondió \(http.statusCode)") }
            return
        }
        let dest = OfflineStore.directory.appendingPathComponent("\(id).\(ext)")
        do {
            try? FileManager.default.removeItem(at: dest)
            try FileManager.default.moveItem(at: location, to: dest)
            Task { @MainActor in OfflineStore.shared.completed(id) }
        } catch {
            Task { @MainActor in OfflineStore.shared.fail(id, error.localizedDescription) }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error, (error as NSError).code != NSURLErrorCancelled, let id = Self.parse(task).id else { return }
        Task { @MainActor in OfflineStore.shared.fail(id, error.localizedDescription) }
    }

    /// Todos los eventos de la sesión de fondo se entregaron: se avisa al sistema.
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            let handler = DownloadDelegate.backgroundCompletion
            DownloadDelegate.backgroundCompletion = nil
            handler?()
        }
    }

    private static func parse(_ task: URLSessionTask) -> (id: String?, ext: String?) {
        let parts = (task.taskDescription ?? "").split(separator: "|").map(String.init)
        return (parts.first, parts.count > 1 ? parts[1] : nil)
    }
}
