import SwiftUI

/// Cuenta: datos de Real-Debrid y cerrar sesión (con confirmación).
struct AccountView: View {
    @EnvironmentObject var app: AppState
    @State private var user: RDUser?
    @State private var torrentCount: Int?
    @State private var errorText: String?
    @State private var confirmLogout = false
    @AppStorage("castEnabled") private var castEnabled = false
    @ObservedObject private var cast = CastStore.shared

    var body: some View {
        NavigationStack {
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
                            NavigationLink {
                                CastHistoryView()
                            } label: {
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
                    Section { Text(errorText).foregroundStyle(.red) }
                }
                Section {
                    Button("Cerrar sesión", role: .destructive) { confirmLogout = true }
                } footer: {
                    Text("RD Media Manager · uso personal")
                }
            }
            .themed()
            .task { await load() }
            .refreshable { await load() }
            .confirmationDialog("¿Cerrar sesión?", isPresented: $confirmLogout, titleVisibility: .visible) {
                Button("Cerrar sesión", role: .destructive) { app.logout() }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("Se borrará el token de este dispositivo. Tus torrents en Real-Debrid no se tocan.")
            }
        }
    }

    private func load() async {
        do {
            user = try await RealDebridAPI.shared.user()
            torrentCount = try? await RealDebridAPI.shared.torrents().count
        } catch {
            errorText = error.localizedDescription
        }
    }
}
