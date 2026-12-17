import SwiftUI
import UniformTypeIdentifiers

/// Pantallas que se apilan desde Cuenta.
enum AccountRoute: Hashable {
    case castHistory
}

/// Cuenta: datos de Real-Debrid y cerrar sesión (con confirmación).
struct AccountView: View {
    @EnvironmentObject var app: AppState
    @State private var user: RDUser?
    @State private var torrentCount: Int?
    @State private var errorText: String?
    @State private var confirmLogout = false
    @ObservedObject private var network = Network.shared
    @AppStorage("castEnabled") private var castEnabled = false
    @ObservedObject private var cast = CastStore.shared
    @State private var exportFile: URL?
    @State private var showExport = false
    @State private var showImporter = false
    @State private var assignmentsText: String?

    /// Pila de navegación de la pestaña (la vacía ContentView para volver a la pantalla principal)
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let user {
                    Section {
                        HStack(spacing: 12) {
                            AsyncImage(url: user.avatar.flatMap(URL.init(string:))) { image in
                                image.resizable().scaledToFill()
                            } placeholder: {
                                Theme.card
                            }
                            .frame(width: 56, height: 56)
                            .clipShape(Circle())
                            VStack(alignment: .leading, spacing: 2) {
                                Text(user.username).font(.headline)
                                if let email = user.email {
                                    Text(email).font(.caption).foregroundStyle(Theme.textSecondary)
                                }
                            }
                        }
                    }
                    Section("Real-Debrid") {
                        LabeledContent("Tipo", value: user.type == "premium" ? "Premium" : "Free")
                        if let days = user.premiumDays {
                            LabeledContent("Días premium", value: "\(days)")
                        }
                        if let expiration = user.expiration {
                            LabeledContent("Premium hasta", value: String(expiration.prefix(10)))
                        }
                        if let points = user.points {
                            LabeledContent("Puntos", value: "\(points)")
                        }
                        if let torrentCount {
                            LabeledContent("Torrents", value: "\(torrentCount)")
                        }
                    }
                    Section {
                        HStack(spacing: 12) {
                            Button { exportAssignments() } label: {
                                Label("Exportar", systemImage: "square.and.arrow.up")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(AppButtonStyle(color: Theme.accent))
                            Button { showImporter = true } label: {
                                Label("Importar", systemImage: "square.and.arrow.down")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(AppButtonStyle(color: Theme.accent))
                        }
                        .tint(Theme.accent)
                        if let assignmentsText {
                            Text(assignmentsText).font(.caption).foregroundStyle(Theme.textSecondary)
                        }
                    } header: {
                        Text("Asignaciones de biblioteca")
                    } footer: {
                        Text("Títulos que has asociado a mano a tus torrents. Sirven para copiarlas entre la app y la web.")
                    }
                    Section {
                        Link("Renovar premium", destination: URL(string: "https://real-debrid.com/premium")!)
                    }
                    Section {
                        Toggle("Activar DMM Cast", isOn: $castEnabled)
                        Link("Configurar / instalar el addon en DMM", destination: DMMCast.setupURL)
                        if castEnabled {
                            Button {
                                Task { await cast.sync() }
                            } label: {
                                HStack {
                                    Label("Sincronizar con DMM", systemImage: "arrow.triangle.2.circlepath")
                                    Spacer()
                                    if cast.syncing { ProgressView() }
                                }
                            }
                            .disabled(cast.syncing)
                            if let status = cast.status {
                                Text(status).font(.caption).foregroundStyle(Theme.textSecondary)
                            }
                            NavigationLink(value: AccountRoute.castHistory) {
                                HStack {
                                    Text("Enviados a DMM Cast")
                                    Spacer()
                                    Text("\(cast.records.count)").foregroundStyle(Theme.textSecondary)
                                }
                            }
                        }
                    } header: {
                        Text("DMM Cast (Stremio)")
                    } footer: {
                        Text("Muestra el botón para enviar torrents al addon DMM Cast de Stremio. Tu token de Real-Debrid se envía a debridmediamanager.com.")
                    }
                }
                if let errorText {
                    Section { ErrorNotice(message: errorText, need: "Los datos de tu cuenta necesitan conexión a internet.") }
                }
                Section("Aplicación") {
                    LabeledContent("Versión", value: BuildInfo.version)
                    if let date = BuildInfo.date {
                        LabeledContent("Compilada", value: date.formatted(date: .abbreviated, time: .shortened))
                    }
                    LabeledContent("Identificador", value: BuildInfo.identifier)
                        .textSelection(.enabled)
                }
                Section {
                    Button("Cerrar sesión", role: .destructive) { confirmLogout = true }
                } footer: {
                    Text("RD Media Manager · uso personal")
                }
            }
            .contentMargins(.top, 0, for: .scrollContent)
            .navigationDestination(for: AccountRoute.self) { _ in CastHistoryView() }
            .themed()
            .fileImporter(isPresented: $showImporter, allowedContentTypes: [.json]) { result in
                importAssignments(result)
            }
            .sheet(isPresented: $showExport) {
                if let exportFile { ShareSheet(items: [exportFile]) }
            }
            .task { await load() }
            .onChange(of: network.online) { _, online in
                if online, user == nil { Task { await load() } }
            }
            .refreshable { await load() }
            .confirmationDialog("¿Cerrar sesión?", isPresented: $confirmLogout, titleVisibility: .visible) {
                Button("Cerrar sesión", role: .destructive) { app.logout() }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("Se borrará el token de este dispositivo. Tus torrents en Real-Debrid no se tocan.")
            }
        }
        // Las pantallas apiladas heredan el color de aquí (la barra inferior cambia el suyo)
        .tint(Theme.accent)
    }

    /// Escribe las asignaciones a mano en un JSON temporal y abre la hoja de compartir.
    private func exportAssignments() {
        let file = LibraryIndex.AssignmentFile(version: 1, assignments: LibraryIndex.shared.exportedAssignments())
        guard let data = try? JSONEncoder().encode(file) else { return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("asignaciones-biblioteca.json")
        do {
            try data.write(to: url, options: .atomic)
            exportFile = url
            showExport = true
            assignmentsText = "\(file.assignments.count) asignaciones exportadas"
        } catch {
            assignmentsText = error.userMessage
        }
    }

    /// Lee un JSON exportado (de la app o de la web) y aplica sus asignaciones.
    private func importAssignments(_ result: Result<URL, Error>) {
        do {
            let url = try result.get()
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let file = try JSONDecoder().decode(LibraryIndex.AssignmentFile.self, from: Data(contentsOf: url))
            Task {
                let count = await LibraryIndex.shared.importAssignments(file.assignments)
                assignmentsText = "\(count) asignaciones importadas"
            }
        } catch {
            assignmentsText = "No se pudo importar: \(error.userMessage)"
        }
    }

    private func load() async {
        errorText = nil
        do {
            user = try await RealDebridAPI.shared.user()
            torrentCount = try? await RealDebridAPI.shared.torrents().count
        } catch {
            errorText = error.userMessage
        }
    }
}

/// Datos de la build instalada, para saber qué versión y qué copia (SideStore o firmada) se está usando.
enum BuildInfo {
    /// Versión y número de build, p. ej. «1.6.1 (136)»
    static var version: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        return "\(version) (\(build))"
    }

    /// Fecha del ejecutable: la de compilación (si la app se vuelve a firmar al instalarla, la de esa firma)
    static var date: Date? {
        guard let url = Bundle.main.executableURL else { return nil }
        return try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    }

    static var identifier: String { Bundle.main.bundleIdentifier ?? "?" }
}
