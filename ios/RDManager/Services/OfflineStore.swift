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
    /// Enlace de Real-Debrid de origen, para poder reintentar la descarga
    let link: String?

    var localURL: URL { OfflineStore.directory.appendingPathComponent("\(id).\(ext)") }
}

struct RunningDownload: Identifiable {
    let id: String
    let key: String
    let title: String
    let link: String?
    var progress: Double
    var error: String?
    /// Pausada por el usuario (se puede reanudar con los datos guardados por iOS)
    var paused: Bool = false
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
    /// Datos que iOS devuelve al pausar una descarga, para reanudarla donde se quedó
    private var resumeData: [String: Data] = [:]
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
            .map { RunningDownload(id: $0.id, key: $0.key, title: $0.title, link: $0.link, progress: 0, error: nil) }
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
                    self.interrupt(id)
                }
            }
        }
    }

    func saved(_ key: String) -> OfflineItem? { items.first { $0.key == key } }
    func download(_ key: String) -> RunningDownload? { running.first { $0.key == key && $0.error == nil } }

    func start(key: String, title: String, link: String) async {
        DownloadNotifier.shared.prepare()
        // La carátula se guarda ya, para que el título se vea en la Biblioteca sin conexión
        Task { await PosterLoader.shared.prefetch([OfflineLibraryView.meta(key, index: LibraryIndex.shared)?.poster]) }
        let tempId = UUID().uuidString
        running.append(RunningDownload(id: tempId, key: key, title: title, link: link, progress: 0, error: nil))
        do {
            let u = try await RealDebridAPI.shared.unrestrict(link: link)
            guard let url = URL(string: u.download) else { throw URLError(.badURL) }
            let ext = (u.filename as NSString).pathExtension.lowercased()
            let item = OfflineItem(id: tempId, key: key, title: title, ext: ext.isEmpty ? "mkv" : ext,
                                   size: u.filesize, createdAt: Date(), link: link)
            pending[tempId] = item
            savePending()
            let task = session.downloadTask(with: url)
            task.taskDescription = "\(tempId)|\(item.ext)"
            task.resume()
        } catch {
            fail(tempId, error.userMessage)
        }
    }

    func updateProgress(_ id: String, _ fraction: Double) {
        // Si llega progreso, la descarga sigue viva: se quita cualquier marca de interrumpida
        if let i = running.firstIndex(where: { $0.id == id }) {
            running[i].progress = fraction
            running[i].error = nil
        }
    }

    func completed(_ id: String) {
        guard let item = pending.removeValue(forKey: id) else { return }
        savePending()
        running.removeAll { $0.id == id }
        items.insert(item, at: 0)
        save()
        DownloadNotifier.shared.notifyCompleted(title: item.title)
    }

    func fail(_ id: String, _ message: String) {
        pending[id] = nil
        savePending()
        if let i = running.firstIndex(where: { $0.id == id }) {
            running[i].error = message
        } else if let p = pending.values.first(where: { $0.id == id }) {
            running.append(RunningDownload(id: id, key: p.key, title: p.title, link: p.link, progress: 0, error: message))
        }
    }

    /// Pausa una descarga: la tarea queda suspendida y conserva lo ya descargado.
    func pause(_ id: String) {
        session.getAllTasks { tasks in
            guard let task = tasks.first(where: { $0.taskDescription?.hasPrefix(id + "|") == true }) else { return }
            task.suspend()
            Task { @MainActor in OfflineStore.shared.setPaused(id, true) }
        }
    }

    /// Reanuda una descarga pausada desde donde se quedó. Si la tarea ya no existe, usa los datos guardados
    /// y, si tampoco hay, empieza de nuevo.
    func resume(_ id: String) async {
        let existing: URLSessionTask? = await withCheckedContinuation { cont in
            session.getAllTasks { tasks in
                cont.resume(returning: tasks.first { $0.taskDescription?.hasPrefix(id + "|") == true })
            }
        }
        if let existing {
            existing.resume()
            setPaused(id, false)
            return
        }
        guard let item = pending[id] else { return }
        guard let data = resumeData.removeValue(forKey: id) else {
            await retry(id)
            return
        }
        let task = session.downloadTask(withResumeData: data)
        task.taskDescription = "\(id)|\(item.ext)"
        task.resume()
        setPaused(id, false)
    }

    private func setPaused(_ id: String, _ paused: Bool) {
        if let i = running.firstIndex(where: { $0.id == id }) { running[i].paused = paused }
    }

    /// Marca una descarga como interrumpida sin quitarla (puede seguir viva en el sistema).
    private func interrupt(_ id: String) {
        if let i = running.firstIndex(where: { $0.id == id }) {
            running[i].error = "La descarga se interrumpió"
        } else if let p = pending[id] {
            running.append(RunningDownload(id: id, key: p.key, title: p.title, link: p.link, progress: 0, error: "La descarga se interrumpió"))
        }
    }

    /// Vuelve a intentar una descarga que falló o se interrumpió (empieza desde el principio).
    func retry(_ id: String) async {
        guard let r = running.first(where: { $0.id == id }), let link = r.link else { return }
        dismiss(id)
        await start(key: r.key, title: r.title, link: link)
    }

    /// Quita una descarga de la lista; si sigue en curso, también se cancela.
    func dismiss(_ id: String) {
        running.removeAll { $0.id == id }
        pending[id] = nil
        resumeData[id] = nil
        savePending()
        session.getAllTasks { tasks in
            for t in tasks where t.taskDescription?.hasPrefix(id) == true { t.cancel() }
        }
    }

    /// Cancela las descargas en curso de un torrent (sus archivos "hash|fileId"). Las ya guardadas no se tocan.
    func cancelDownloads(hash: String) {
        let prefix = hash.lowercased() + "|"
        for d in running where d.key.lowercased().hasPrefix(prefix) {
            dismiss(d.id)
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
            Task { @MainActor in OfflineStore.shared.fail(id, error.userMessage) }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error, (error as NSError).code != NSURLErrorCancelled, let id = Self.parse(task).id else { return }
        Task { @MainActor in OfflineStore.shared.fail(id, error.userMessage) }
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
