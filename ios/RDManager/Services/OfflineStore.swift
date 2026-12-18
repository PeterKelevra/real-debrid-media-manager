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

/// Descargas para ver sin conexión. Usan una sesión de fondo de iOS: siguen aunque el sistema cierre la app,
/// y al volver a abrirla se recuperan las que estaban en curso. Si es el usuario quien cierra la app
/// (deslizándola), iOS cancela las descargas pero entrega sus datos de reanudación: con ellos continúan
/// donde se quedaron (las que estaban en pausa siguen en pausa).
@MainActor
final class OfflineStore: ObservableObject {
    static let shared = OfflineStore()
    nonisolated static let sessionIdentifier = "com.pedropena.rdmanager.offline"
    private static let pendingKey = "offline.pending"
    private static let pausedKey = "offline.paused"
    private static let progressKey = "offline.progress"

    @Published private(set) var items: [OfflineItem] = []
    @Published private(set) var running: [RunningDownload] = []

    /// Descargas en curso (persistidas: sobreviven al cierre de la app)
    private var pending: [String: OfflineItem] = [:]
    /// Descargas que el usuario dejó en pausa (persistido: al reabrir la app siguen en pausa)
    private var pausedIds: Set<String> = []
    /// Último progreso conocido de cada descarga (persistido, para mostrarlo al reabrir la app)
    private var savedProgress: [String: Double] = [:]
    /// Descargas que se están reanudando ahora mismo (para no crear dos tareas de la misma)
    private var resuming: Set<String> = []
    private let session: URLSession

    nonisolated static var directory: URL {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("offline", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    /// Datos de reanudación que entrega iOS al cancelar una descarga (uno por descarga, en disco).
    private nonisolated static func resumeFile(_ id: String) -> URL {
        let d = directory.appendingPathComponent("resume", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d.appendingPathComponent("\(id).resume")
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
        pausedIds = Set(UserDefaults.standard.stringArray(forKey: Self.pausedKey) ?? [])
        savedProgress = UserDefaults.standard.dictionary(forKey: Self.progressKey) as? [String: Double] ?? [:]
        running = pending.values
            .sorted { $0.createdAt > $1.createdAt }
            .map { RunningDownload(id: $0.id, key: $0.key, title: $0.title, link: $0.link,
                                   progress: savedProgress[$0.id] ?? 0, error: nil, paused: pausedIds.contains($0.id)) }
        reconnect()
    }

    /// Estado de las tareas que el sistema conserva: id de la descarga → (suspendida, fracción descargada).
    private func liveTasks() async -> [String: (suspended: Bool, fraction: Double?)] {
        await withCheckedContinuation { cont in
            session.getAllTasks { tasks in
                var out: [String: (suspended: Bool, fraction: Double?)] = [:]
                for t in tasks where t.state == .running || t.state == .suspended {
                    guard let id = t.taskDescription?.split(separator: "|").first.map(String.init) else { continue }
                    let expected = t.countOfBytesExpectedToReceive
                    out[id] = (t.state == .suspended, expected > 0 ? Double(t.countOfBytesReceived) / Double(expected) : nil)
                }
                cont.resume(returning: out)
            }
        }
    }

    /// Tras reabrir la app: las descargas que el sistema sigue haciendo se vuelven a enlazar (con su pausa
    /// y su progreso); las que iOS canceló al cerrar la app continúan con sus datos de reanudación;
    /// las que ya no se pueden recuperar se marcan como interrumpidas.
    private func reconnect() {
        Task { @MainActor in
            for (id, state) in await liveTasks() {
                guard let i = running.firstIndex(where: { $0.id == id }) else { continue }
                if state.suspended { setPaused(id, true) }
                if let f = state.fraction, f > 0 { running[i].progress = f }
            }
            // El sistema entrega los datos de reanudación de las canceladas poco después de arrancar
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            let alive = await liveTasks()
            for id in Array(pending.keys) where alive[id] == nil {
                if !hasResumeData(id) {
                    interrupt(id)
                } else if pausedIds.contains(id) {
                    setPaused(id, true)
                } else {
                    await resume(id)
                }
            }
        }
    }

    /// iOS canceló la descarga (p. ej. al cerrar el usuario la app) y devolvió con qué reanudarla.
    func interrupted(_ id: String, resumeData: Data) {
        guard pending[id] != nil else { return }
        try? resumeData.write(to: Self.resumeFile(id))
        if let i = running.firstIndex(where: { $0.id == id }) { running[i].error = nil }
        if pausedIds.contains(id) {
            setPaused(id, true)
        } else {
            Task { await resume(id) }
        }
    }

    private func hasResumeData(_ id: String) -> Bool {
        FileManager.default.fileExists(atPath: Self.resumeFile(id).path)
    }

    /// Olvida lo guardado para una descarga que termina, falla o se quita.
    private func forgetState(_ id: String) {
        try? FileManager.default.removeItem(at: Self.resumeFile(id))
        if pausedIds.remove(id) != nil { savePaused() }
        if savedProgress.removeValue(forKey: id) != nil { saveProgress() }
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
        // Se guarda de vez en cuando, para mostrarlo si la app se cierra y se vuelve a abrir
        if pending[id] != nil, abs(fraction - (savedProgress[id] ?? 0)) >= 0.02 {
            savedProgress[id] = fraction
            saveProgress()
        }
    }

    func completed(_ id: String) {
        guard let item = pending.removeValue(forKey: id) else { return }
        savePending()
        forgetState(id)
        running.removeAll { $0.id == id }
        items.insert(item, at: 0)
        save()
        DownloadNotifier.shared.notifyCompleted(title: item.title)
    }

    func fail(_ id: String, _ message: String) {
        pending[id] = nil
        savePending()
        forgetState(id)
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

    /// Reanuda una descarga pausada o cancelada por el sistema desde donde se quedó. Si la tarea ya no
    /// existe, usa los datos de reanudación guardados y, si tampoco hay, empieza de nuevo.
    func resume(_ id: String) async {
        guard !resuming.contains(id) else { return }
        resuming.insert(id)
        defer { resuming.remove(id) }
        let existing: URLSessionTask? = await withCheckedContinuation { cont in
            session.getAllTasks { tasks in
                cont.resume(returning: tasks.first {
                    $0.taskDescription?.hasPrefix(id + "|") == true && ($0.state == .running || $0.state == .suspended)
                })
            }
        }
        if let existing {
            existing.resume()
            setPaused(id, false)
            return
        }
        guard let item = pending[id] else { return }
        guard let data = try? Data(contentsOf: Self.resumeFile(id)) else {
            await retry(id)
            return
        }
        try? FileManager.default.removeItem(at: Self.resumeFile(id))
        let task = session.downloadTask(withResumeData: data)
        task.taskDescription = "\(id)|\(item.ext)"
        task.resume()
        if let i = running.firstIndex(where: { $0.id == id }) { running[i].error = nil }
        setPaused(id, false)
    }

    private func setPaused(_ id: String, _ paused: Bool) {
        if let i = running.firstIndex(where: { $0.id == id }) { running[i].paused = paused }
        let changed = paused ? pausedIds.insert(id).inserted : pausedIds.remove(id) != nil
        if changed { savePaused() }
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
        savePending()
        forgetState(id)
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

    private func savePaused() {
        UserDefaults.standard.set(Array(pausedIds), forKey: Self.pausedKey)
    }

    private func saveProgress() {
        UserDefaults.standard.set(savedProgress, forKey: Self.progressKey)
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
        guard let error, let id = Self.parse(task).id else { return }
        let ns = error as NSError
        if ns.code == NSURLErrorCancelled {
            // Cancelada por el sistema (el usuario cerró la app): trae con qué continuarla.
            // Las que cancela la propia app (quitar una descarga) ya no están pendientes y se ignoran.
            if let data = ns.userInfo[NSURLSessionDownloadTaskResumeData] as? Data {
                Task { @MainActor in OfflineStore.shared.interrupted(id, resumeData: data) }
            }
            return
        }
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
