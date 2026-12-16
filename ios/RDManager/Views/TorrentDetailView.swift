import SwiftUI

/// Detalle de un torrent como en la web: estado, archivos (reproducir, guardar sin conexión, cambiar selección),
/// reinsertar y borrar.
struct TorrentDetailView: View {
    let torrent: RDTorrent
    /// Título identificado (carátula y descripción); si no hay, se muestra el nombre del torrent
    var meta: MetaPreview? = nil
    /// Colecciones: la pantalla se centra en un solo archivo (una película del torrent) y `meta` es su título.
    /// Solo se muestra y se descarga ese archivo; Cast, Reinsertar y la selección quedan en el torrent completo.
    var fileId: Int? = nil
    private var focused: Bool { fileId != nil }
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var offline = OfflineStore.shared
    @State private var info: RDTorrentInfo?
    @State private var errorText: String?
    /// Archivos elegidos mientras se cambia la selección (nil = no se está cambiando)
    @State private var selection: Set<Int>?
    @State private var busy = false
    @State private var confirmDelete = false
    @State private var playTarget: PlayTarget?
    @State private var description: String?
    @State private var backdrop: String?
    @ObservedObject private var cast = CastStore.shared
    @AppStorage("castEnabled") private var castEnabled = false
    @State private var castMessage: String?
    @State private var notice: String?
    @State private var shareItem: ShareItem?
    @State private var fileMenu: FileMenu?
    @Environment(\.openURL) private var openURL
    @State private var askImdb = false
    @State private var imdbInput = ""

    /// Archivo cuyas opciones (tres puntos) se están mostrando
    struct FileMenu: Identifiable {
        let id = UUID()
        let name: String
        let link: String
        let key: String
    }

    struct ShareItem: Identifiable {
        let id = UUID()
        let url: URL
    }

    struct PlayTarget: Identifiable {
        let id = UUID()
        let name: String
        let link: String
        var progressKey: String? = nil
    }

    var body: some View {
        List {
            if let info {
                Section {
                    header(info)
                    if !focused, (castEnabled && info.status == "downloaded") || castRecord(info) != nil {
                        HStack(spacing: 8) {
                            if castEnabled, info.status == "downloaded" {
                                Button {
                                    Task { await sendToCast(info) }
                                } label: {
                                    HStack(spacing: 4) {
                                        CastIcon(size: 16, color: Theme.accent)
                                        Text(castRecord(info) == nil ? "Enviar a DMM Cast" : "Reenviar a DMM Cast")
                                            .lineLimit(1)
                                            .minimumScaleFactor(0.8)
                                    }
                                    .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(AppButtonStyle(color: Theme.accent))
                                .disabled(busy)
                            }
                            if let record = castRecord(info) {
                                Button(role: .destructive) {
                                    Task { await cast.remove(record) }
                                } label: {
                                    HStack(spacing: 4) {
                                        Image(systemName: "xmark.circle")
                                            .font(.footnote)
                                        Text("Quitar de DMM Cast")
                                    }
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                                    .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(AppButtonStyle(color: .red))
                            }
                        }
                    }
                    // Cuando ya está todo guardado, el botón desaparece: lo indica el disco junto al estado
                    if info.status == "downloaded", !selectedFiles(info).isEmpty, !allSaved(info) {
                        Button {
                            Task { await saveOffline(info) }
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "arrow.down.circle")
                                    .font(.footnote)
                                Text("Descargar para ver sin conexión")
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(AppButtonStyle(color: Theme.accent, outline: true))
                    }
                    if let castMessage {
                        Text(castMessage).font(.caption).foregroundStyle(Theme.textSecondary)
                    }
                    if let notice {
                        Text(notice).font(.caption).foregroundStyle(Theme.accent)
                    }
                    if let errorText {
                        ErrorNotice(message: errorText, need: "Esta acción necesita conexión a internet.")
                    }
                }
                // Sin tarjeta, separadores ni márgenes extra, como la cabecera de la ficha de Explorar
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                if focused {
                    Section {
                        ForEach(sortedFiles(info), id: \.id) { f in
                            fileRow(f, info: info)
                                .listRowInsets(EdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 8))
                        }
                    } header: {
                        Text("Archivo")
                    }
                    Section {
                        NavigationLink(value: LibraryRoute.torrent(torrent)) {
                            HStack(spacing: 12) {
                                Image(systemName: "shippingbox").foregroundStyle(Theme.accent)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Ver el torrent completo")
                                    Text("\(info.files.filter { isVideo($0.path) }.count) vídeos · \(info.filename)")
                                        .font(.caption)
                                        .foregroundStyle(Theme.textSecondary)
                                        .lineLimit(1)
                                }
                            }
                        }
                        .listRowInsets(EdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 8))
                    } header: {
                        Text("Colección")
                    }
                } else {
                Section {
                    ForEach(sortedFiles(info), id: \.id) { f in
                        fileRow(f, info: info)
                            .listRowInsets(EdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 8))
                    }
                } header: {
                    // Como en la web: título a la izquierda y "Cambiar selección" a la derecha
                    let chosen = info.files.filter { $0.selected == 1 }.count
                    let total = info.files.count
                    HStack {
                        Text("Archivos (\(chosen)/\(total))")
                        Spacer()
                        if info.files.count > 1 {
                            Button {
                                selection = selection == nil ? Set(info.files.filter { $0.selected == 1 }.map(\.id)) : nil
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: selection == nil ? "checklist" : "xmark")
                                    Text(selection == nil ? "Cambiar selección" : "Cancelar")
                                }
                                .font(.subheadline)
                                .foregroundStyle(Theme.accent)
                                .textCase(nil)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                }
            }
        }
        .overlay {
            if info == nil && errorText == nil { ProgressView() }
            // Sin datos del torrent: aviso a pantalla completa. Con datos, el aviso va en la cabecera
            if let errorText, info == nil {
                ErrorNotice(message: errorText, style: .full, need: "Ver este torrent necesita conexión a internet.")
            }
        }
        .safeAreaInset(edge: .bottom) {
            if let selection, let info {
                HStack(spacing: 12) {
                    Button(selection.count == info.files.count ? "Ninguno" : "Todos") {
                        self.selection = selection.count == info.files.count ? [] : Set(info.files.map(\.id))
                    }
                    .buttonStyle(AppButtonStyle(color: Theme.textSecondary))
                    Button("\(info.status == "waiting_files_selection" ? "Descargar" : "Aplicar") (\(selection.count))") {
                        Task { await apply(Array(selection).sorted(), info: info) }
                    }
                    .buttonStyle(AppButtonStyle(color: Theme.accent, prominent: true))
                    .disabled(selection.isEmpty || busy)
                }
                .frame(maxWidth: .infinity)
                .padding()
                .background(.ultraThinMaterial)
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(.compact)
        .background(alignment: .top) {
            backdropView
                .frame(height: 380)
                .clipped()
                .ignoresSafeArea(edges: .top)
        }
        .sheet(item: $shareItem) { ShareSheet(items: [$0.url]) }
        .sheet(item: $fileMenu) { m in
            fileOptionsSheet(m)
                .presentationDetents([.height(380)])
                .presentationDragIndicator(.visible)
        }
        .alert("ID de IMDb", isPresented: $askImdb) {
            TextField("tt1234567", text: $imdbInput)
                .textInputAutocapitalization(.never)
            Button("Enviar") {
                if let info { Task { await sendToCast(info, imdbId: imdbInput.trimmingCharacters(in: .whitespaces)) } }
            }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("DMM no conoce este título. Escribe su ID de IMDb (tt…).")
        }
        .navigationTitle(focused ? (meta?.type == .series ? "Serie" : "Película") : "Torrent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(role: .destructive) {
                    confirmDelete = true
                } label: {
                    Image(systemName: "trash")
                }
                .accessibilityLabel("Borrar torrent")
            }
        }
        .confirmationDialog(focused ? "¿Borrar el torrent entero?" : "¿Borrar este torrent?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Borrar", role: .destructive) { Task { await delete() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            if focused, let info {
                // No se puede borrar un solo archivo en Real-Debrid: se van todos los del torrent
                Text("Esta película forma parte de una colección. Se borrarán sus \(info.files.filter { $0.selected == 1 }.count) archivos, no solo este.\n\(info.filename)")
            } else {
                Text(info?.filename ?? torrent.filename)
            }
        }
        .fullScreenCover(item: $playTarget) { t in
            NavigationStack {
                PlayFileView(title: t.name, link: t.link, imdbId: meta?.id, mediaType: meta?.type ?? .movie,
                             progressKey: t.progressKey)
            }
        }
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
        .themed()
    }

    // MARK: - Partes de la vista

    /// Fondo difuminado de la ficha, como en Explorar.
    @ViewBuilder
    private var backdropView: some View {
        if let backdrop, let url = URL(string: backdrop) {
            AsyncImage(url: url) { image in
                image.resizable().scaledToFill().blur(radius: 24).opacity(0.35)
            } placeholder: {
                Color.clear
            }
            .overlay(LinearGradient(colors: [.clear, Theme.background], startPoint: .top, endPoint: .bottom))
            .clipped()
        } else {
            Color.clear
        }
    }

    @ViewBuilder
    private func header(_ info: RDTorrentInfo) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let meta {
                HStack(alignment: .top, spacing: 14) {
                    PosterImage(url: meta.poster)
                        .frame(width: 110, height: 165)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(meta.name).font(.title3.bold())
                        HStack(spacing: 6) {
                            if let year = meta.releaseInfo { Text(year) }
                            if let rating = meta.imdbRating {
                                Label(rating, systemImage: "star.fill").labelStyle(.titleAndIcon)
                            }
                        }
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                        if let description {
                            Text(description).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            } else {
                // El nombre de un torrent puede ser muy largo: dos líneas como mucho
                Text(info.filename.wrapFriendly)
                    .font(.headline)
                    .lineLimit(2)
                    .truncationMode(.tail)
            }
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Text(statusLabel(info.status))
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(info.status == "downloaded" ? Theme.accent : Theme.textSecondary)
                        if allSaved(info) {
                            Image(systemName: "internaldrive.fill")
                                .font(.caption)
                                .foregroundStyle(Theme.accent)
                                .accessibilityLabel("Disponible sin conexión")
                        }
                        if !focused, castRecord(info) != nil {
                            HStack(spacing: 4) {
                                CastIcon(size: 11, color: Color(red: 0.76, green: 0.71, blue: 1.0))
                                Text("En Cast")
                            }
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(Color(red: 0.76, green: 0.71, blue: 1.0))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.purple.opacity(0.2), in: RoundedRectangle(cornerRadius: 6))
                        }
                    }
                    HStack(spacing: 6) {
                        Text(ByteCountFormatter.string(fromByteCount: focusedFile(info)?.bytes ?? info.bytes, countStyle: .file))
                        if let added = addedText(info.added) { Text("· \(added)") }
                        if let seeders = info.seeders, seeders > 0 { Text("· \(seeders) seeds") }
                    }
                    .font(.caption)
                    .foregroundStyle(Theme.textSecondary)
                }
                Spacer(minLength: 0)
                if selection == nil, !focused {
                    HStack(spacing: 8) {
                        if let record = castRecord(info), let url = CastStore.stremioURL(record) {
                            Link(destination: url) {
                                HStack(spacing: 4) {
                                    Image(systemName: "play.tv").font(.footnote)
                                    Text("Stremio")
                                }
                                .lineLimit(1)
                            }
                            .buttonStyle(AppButtonStyle(color: Color(red: 0x5B / 255, green: 0x7C / 255, blue: 0xF5 / 255), fullWidth: false))
                        }
                        Button {
                            Task { await reinsert(info) }
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "arrow.clockwise").font(.footnote)
                                Text("Reinsertar")
                            }
                            .lineLimit(1)
                        }
                        .buttonStyle(AppButtonStyle(color: Theme.accent, fullWidth: false))
                        .disabled(busy)
                    }
                }
            }
            if isActive(info.status) {
                ProgressView(value: Double(info.progress), total: 100)
                    .tint(Theme.accent)
                HStack {
                    Text("\(info.progress)%")
                    Spacer()
                    if let speed = info.speed, speed > 0 {
                        Text("\(ByteCountFormatter.string(fromByteCount: Int64(speed), countStyle: .file))/s")
                    }
                }
                .font(.caption)
                .foregroundStyle(Theme.textSecondary)
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func fileRow(_ f: RDTorrentFile, info: RDTorrentInfo) -> some View {
        let link = info.linkByFile[f.id]
        let key = OfflineStore.key(hash: info.hash, fileId: f.id)
        let name = (f.path as NSString).lastPathComponent
        let folder = f.path.split(separator: "/").dropLast().dropFirst().joined(separator: "/")
        let checked = selection?.contains(f.id) ?? false

        ZStack(alignment: .trailing) {
            Button {
                if selection != nil {
                    toggle(f.id)
                } else if let link {
                    playTarget = PlayTarget(name: name, link: link, progressKey: key)
                }
            } label: {
                HStack(spacing: 12) {
                    if selection != nil {
                        Image(systemName: checked ? "checkmark.square.fill" : "square")
                            .foregroundStyle(checked ? Theme.accent : Theme.textSecondary)
                    } else {
                        Image(systemName: isVideo(name) ? "film" : "doc")
                            .foregroundStyle(link != nil ? Theme.accent : Theme.textSecondary)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name.wrapFriendly)
                            .lineLimit(2)
                            .fixedSize(horizontal: false, vertical: true)
                        HStack(spacing: 4) {
                            Text(ByteCountFormatter.string(fromByteCount: f.bytes, countStyle: .file))
                            if offline.saved(key) != nil {
                                Image(systemName: "internaldrive.fill").foregroundStyle(Theme.accent)
                            }
                            if !folder.isEmpty { Text("· \(folder)").lineLimit(1) }
                        }
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                        if selection == nil, let d = offline.download(key) {
                            ProgressView(value: d.progress).tint(Theme.accent)
                            Text("Guardando para ver sin conexión · \(Int(d.progress * 100))%")
                                .font(.caption2)
                                .foregroundStyle(Theme.accent)
                        }
                    }
                    Spacer(minLength: 0)
                    if selection == nil, link != nil {
                        Image(systemName: "play.fill")
                            .font(.body)
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .contentShape(Rectangle())
                .padding(.trailing, selection == nil && link != nil ? 40 : 0)
            }
            .buttonStyle(.plain)

            // Opciones del archivo: botón de tres puntos, como en la web
            if selection == nil, let link {
                Button {
                    fileMenu = FileMenu(name: name, link: link, key: key)
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.body.weight(.semibold))
                        .rotationEffect(.degrees(90))
                        .foregroundStyle(Theme.textSecondary)
                        .frame(width: 40, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .opacity(selection == nil && f.selected == 0 ? 0.4 : 1)
    }

    /// Hoja de opciones que sale desde abajo, como en la web.
    private func fileOptionsSheet(_ m: FileMenu) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(m.name.wrapFriendly)
                .font(.headline)
                .lineLimit(2)
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 12)
            Divider()
            optionRow("play.fill", "Ver") {
                playTarget = PlayTarget(name: m.name, link: m.link, progressKey: m.key)
            }
            if offline.saved(m.key) == nil, offline.download(m.key) == nil {
                optionRow("arrow.down.circle", "Guardar para ver sin conexión") {
                    Task { await offline.start(key: m.key, title: m.name, link: m.link) }
                }
            }
            optionRow("doc.on.doc", "Copiar enlace") {
                Task {
                    guard let url = await downloadURL(m.link) else { return }
                    UIPasteboard.general.string = url.absoluteString
                    notice = "Enlace copiado"
                }
            }
            optionRow("square.and.arrow.up", "Compartir enlace") {
                Task {
                    guard let url = await downloadURL(m.link) else { return }
                    shareItem = ShareItem(url: url)
                }
            }
            optionRow("arrow.down.to.line", "Descargar archivo") {
                Task {
                    guard let url = await downloadURL(m.link) else { return }
                    openURL(url)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.bottom, 16)
    }

    /// Una opción de la hoja: icono, texto y, al pulsarla, la hoja se cierra antes de ejecutarla.
    private func optionRow(_ icon: String, _ title: String, action: @escaping () -> Void) -> some View {
        Button {
            fileMenu = nil
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 400_000_000)
                action()
            }
        } label: {
            HStack(spacing: 14) {
                Image(systemName: icon)
                    .frame(width: 24)
                    .foregroundStyle(Theme.textSecondary)
                Text(title)
                Spacer()
            }
            .font(.body)
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    /// Desbloquea el enlace de un archivo para copiarlo, compartirlo o descargarlo.
    private func downloadURL(_ link: String) async -> URL? {
        do {
            let u = try await RealDebridAPI.shared.unrestrict(link: link)
            guard let url = URL(string: u.download) else { throw URLError(.badURL) }
            return url
        } catch {
            errorText = error.userMessage
            return nil
        }
    }

    // MARK: - Lógica

    private func toggle(_ id: Int) {
        guard var s = selection else { return }
        if s.contains(id) { s.remove(id) } else { s.insert(id) }
        selection = s
    }

    /// Archivo en el que se centra la pantalla (colecciones).
    private func focusedFile(_ info: RDTorrentInfo) -> RDTorrentFile? {
        guard let fileId else { return nil }
        return info.files.first { $0.id == fileId }
    }

    private func sortedFiles(_ info: RDTorrentInfo) -> [RDTorrentFile] {
        if let f = focusedFile(info) { return [f] }
        return info.files.sorted { a, b in
            a.selected != b.selected ? a.selected > b.selected : a.path.localizedCompare(b.path) == .orderedAscending
        }
    }

    private func load() async {
        if let meta, description == nil, let detail = try? await Cinemeta.shared.meta(type: meta.type, id: meta.id) {
            description = detail.description
            backdrop = detail.background
        }
        do {
            let next = try await RealDebridAPI.shared.torrentInfo(id: torrent.id)
            info = next
            errorText = nil
            // Si espera selección de archivos, se propone la selección por defecto (vídeos) como en la web
            if next.status == "waiting_files_selection", selection == nil, !focused {
                let videos = next.files.filter { isVideo($0.path) }.map(\.id)
                selection = Set(videos.isEmpty ? next.files.map(\.id) : videos)
            }
        } catch {
            errorText = error.userMessage
        }
    }

    private func apply(_ ids: [Int], info: RDTorrentInfo) async {
        busy = true
        defer { busy = false }
        do {
            if info.status == "waiting_files_selection" {
                try await RealDebridAPI.shared.selectFiles(id: info.id, files: ids)
                selection = nil
                await load()
            } else {
                _ = try await RealDebridAPI.shared.reinsert(hash: info.hash, name: info.filename, oldId: info.id, fileIds: ids)
                dismiss()
            }
        } catch {
            errorText = error.userMessage
        }
    }

    private func reinsert(_ info: RDTorrentInfo) async {
        busy = true
        defer { busy = false }
        let ids = info.files.filter { $0.selected == 1 }.map(\.id)
        do {
            _ = try await RealDebridAPI.shared.reinsert(hash: info.hash, name: info.filename, oldId: info.id, fileIds: ids)
            dismiss()
        } catch {
            errorText = error.userMessage
        }
    }

    private func castRecord(_ info: RDTorrentInfo) -> CastRecord? {
        cast.records.first { $0.hash == info.hash.lowercased() }
    }

    /// Archivos seleccionados de un torrent que tienen enlace de descarga (los que se guardan sin conexión).
    private func selectedFiles(_ info: RDTorrentInfo) -> [RDTorrentFile] {
        info.files.filter { $0.selected == 1 && info.linkByFile[$0.id] != nil && (fileId == nil || $0.id == fileId) }
    }

    /// Todos los archivos seleccionados están ya guardados para ver sin conexión.
    private func allSaved(_ info: RDTorrentInfo) -> Bool {
        let files = selectedFiles(info)
        return !files.isEmpty && files.allSatisfy { offline.saved(OfflineStore.key(hash: info.hash, fileId: $0.id)) != nil }
    }

    /// Guarda sin conexión todos los archivos seleccionados que aún no están guardados ni descargándose.
    private func saveOffline(_ info: RDTorrentInfo) async {
        for f in selectedFiles(info) {
            guard let link = info.linkByFile[f.id] else { continue }
            let key = OfflineStore.key(hash: info.hash, fileId: f.id)
            guard offline.saved(key) == nil, offline.download(key) == nil else { continue }
            await offline.start(key: key, title: (f.path as NSString).lastPathComponent, link: link)
        }
    }

    private func sendToCast(_ info: RDTorrentInfo, imdbId: String? = nil) async {
        busy = true
        defer { busy = false }
        castMessage = nil
        do {
            // Se envía con el id de la serie identificada en Biblioteca (si no, DMM adivina otro)
            switch try await CastStore.shared.cast(info: info, imdbId: imdbId ?? meta?.id) {
            case .done:
                castMessage = "Enviado a DMM Cast. Ya aparece en Stremio."
            case .needImdb:
                askImdb = true
            }
        } catch {
            errorText = error.userMessage
        }
    }

    private func delete() async {
        guard let info else { return }
        do {
            try await RealDebridAPI.shared.deleteTorrent(id: info.id)
            dismiss()
        } catch {
            errorText = error.userMessage
        }
    }

    private func isVideo(_ path: String) -> Bool {
        let ext = (path as NSString).pathExtension.lowercased()
        return ["mkv", "mp4", "avi", "m4v", "mov", "webm", "ts", "m2ts", "wmv", "flv", "mpg", "mpeg", "iso"].contains(ext)
    }

    private func isActive(_ status: String) -> Bool {
        ["downloading", "uploading", "magnet_conversion", "queued", "compressing"].contains(status)
    }

    private func statusLabel(_ status: String) -> String {
        switch status {
        case "downloaded": return "Listo"
        case "downloading": return "Descargando"
        case "waiting_files_selection": return "Esperando selección de archivos"
        case "magnet_conversion": return "Convirtiendo magnet"
        case "queued": return "En cola"
        case "uploading": return "Subiendo"
        case "compressing": return "Comprimiendo"
        case "magnet_error": return "Error de magnet"
        case "error", "virus", "dead": return "Error"
        default: return status
        }
    }

    private func addedText(_ value: String?) -> String? {
        guard let value else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = f.date(from: value) ?? ISO8601DateFormatter().date(from: value)
        return date?.formatted(date: .abbreviated, time: .omitted)
    }
}
