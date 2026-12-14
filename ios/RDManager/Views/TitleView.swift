import SwiftUI

/// Ficha de un título: fondo difuminado, carátula, descripción bajo el año y fuentes de torrents.
struct TitleView: View {
    let meta: MetaPreview
    @State private var detail: MetaDetail?
    @State private var errorText: String?
    @State private var sources: [TorrentResult] = []
    @State private var sourcesLoading = false
    @State private var sourcesError: String?
    @State private var quality: String?
    @State private var sort: SourceSort = .quality
    @State private var picked: TorrentResult?
    @State private var addMessage: String?
    @ObservedObject private var cast = CastStore.shared

    enum SourceSort: String, CaseIterable, Identifiable {
        case quality, seeders, size
        var id: String { rawValue }
        var label: String {
            switch self {
            case .quality: return "Calidad"
            case .seeders: return "Seeds"
            case .size: return "Tamaño"
            }
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 14) {
                    PosterImage(url: detail?.poster ?? meta.poster, cornerRadius: 12)
                        .frame(width: 120, height: 180)
                        .clipShape(RoundedRectangle(cornerRadius: 12))

                    VStack(alignment: .leading, spacing: 6) {
                        Text(detail?.name ?? meta.name).font(.title3.bold())
                        HStack(spacing: 6) {
                            if let year = detail?.releaseInfo ?? meta.releaseInfo { Text(year) }
                            if let runtime = detail?.runtime { Text("· \(runtime)") }
                            if let rating = detail?.imdbRating ?? meta.imdbRating {
                                Label(rating, systemImage: "star.fill").labelStyle(.titleAndIcon)
                            }
                        }
                        .font(.caption)
                        .foregroundStyle(Theme.textSecondary)
                        if let description = detail?.description {
                            Text(description).font(.subheadline).foregroundStyle(.secondary)
                        }
                        if let genres = detail?.genres, !genres.isEmpty {
                            Text(genres.prefix(3).joined(separator: " · "))
                                .font(.caption2)
                                .foregroundStyle(Theme.textSecondary)
                        }
                    }
                }

                sourcesSection

                if let errorText {
                    Text(errorText).foregroundStyle(.red).font(.footnote)
                }
            }
            .padding()
        }
        .background(alignment: .top) { backdrop }
        .navigationBarTitleDisplayMode(.inline)
        .themed()
        .task { await load() }
        .task { await loadSources() }
        .confirmationDialog(picked?.title ?? "", isPresented: Binding(get: { picked != nil }, set: { if !$0 { picked = nil } }), titleVisibility: .visible) {
            Button("Añadir a Real-Debrid") {
                if let r = picked { Task { await add(r) } }
            }
            Button("Cancelar", role: .cancel) {}
        }
    }

    // MARK: - Fuentes

    private var availableQualities: [String] {
        ["4K", "1080p", "720p", "SD"].filter { q in sources.contains { $0.quality == q } }
    }

    private var shownSources: [TorrentResult] {
        let filtered = sources.filter { quality == nil || $0.quality == quality }
        switch sort {
        case .quality:
            return filtered.sorted { ($0.cachedHint ? 1 : 0, $0.qualityRank, $0.seeders) > ($1.cachedHint ? 1 : 0, $1.qualityRank, $1.seeders) }
        case .seeders:
            return filtered.sorted { $0.seeders > $1.seeders }
        case .size:
            return filtered.sorted { $0.size > $1.size }
        }
    }

    @ViewBuilder
    private var sourcesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Fuentes").font(.headline)
                Spacer()
                Menu {
                    Picker("Orden", selection: $sort) {
                        ForEach(SourceSort.allCases) { Text($0.label).tag($0) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(sort.label).font(.subheadline)
                        Image(systemName: "chevron.up.chevron.down").font(.caption2)
                    }
                    .foregroundStyle(Theme.accent)
                }
            }
            if !availableQualities.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("Todas", active: quality == nil) { quality = nil }
                        ForEach(availableQualities, id: \.self) { q in
                            chip(q, active: quality == q) { quality = q }
                        }
                    }
                }
            }
            if sourcesLoading {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 8)
            } else if let sourcesError {
                Text(sourcesError).font(.footnote).foregroundStyle(Theme.textSecondary)
            } else if shownSources.isEmpty {
                Text("No hay fuentes para este título.").font(.footnote).foregroundStyle(Theme.textSecondary)
            } else {
                ForEach(shownSources) { r in
                    Button {
                        picked = r
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(r.title).font(.subheadline).lineLimit(2)
                            HStack(spacing: 8) {
                                Text(r.quality).bold()
                                if r.cachedHint {
                                    Image(systemName: "bolt.fill").foregroundStyle(Theme.accent)
                                }
                                if !r.sizeLabel.isEmpty { Text(r.sizeLabel) }
                                Label("\(r.seeders)", systemImage: "person.fill")
                                if !r.source.isEmpty { Text(r.source).lineLimit(1) }
                                if castHashes.contains(r.hash.lowercased()) { CastBadgeView() }
                            }
                            .font(.caption)
                            .foregroundStyle(Theme.textSecondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 6)
                    }
                    .buttonStyle(.plain)
                    Divider()
                }
            }
            if let addMessage {
                Text(addMessage).font(.footnote).foregroundStyle(Theme.accent)
            }
        }
    }

    /// Torrents enviados a DMM Cast (como castHashes de la web)
    private var castHashes: Set<String> { Set(cast.records.map { $0.hash.lowercased() }) }

    private func chip(_ title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(.medium))
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(active ? Theme.accent : Theme.card, in: Capsule())
                .foregroundStyle(active ? Color.black : Color.white)
        }
        .buttonStyle(.plain)
    }

    /// Imagen de fondo difuminada, como en la web (opacidad baja con degradado hacia el fondo).
    @ViewBuilder
    private var backdrop: some View {
        if let background = detail?.background, let url = URL(string: background) {
            AsyncImage(url: url) { image in
                image.resizable().scaledToFill().blur(radius: 24).opacity(0.35)
            } placeholder: {
                Color.clear
            }
            .frame(height: 380)
            .overlay(LinearGradient(colors: [.clear, Theme.background], startPoint: .top, endPoint: .bottom))
            .clipped()
            .ignoresSafeArea(edges: .top)
        }
    }

    private func load() async {
        do {
            detail = try await Cinemeta.shared.meta(type: meta.type, id: meta.id)
        } catch {
            errorText = error.localizedDescription
        }
    }

    private func loadSources() async {
        // Solo películas: las series necesitan elegir episodio (pendiente)
        guard meta.type == .movie else {
            sourcesError = "Las fuentes de series se eligen por episodio: pendiente."
            return
        }
        guard let token = Keychain.loadToken() else {
            sourcesError = "Falta el token de Real-Debrid"
            return
        }
        sourcesLoading = true
        defer { sourcesLoading = false }
        do {
            sources = try await Sources.fetchAll(imdbId: meta.id, token: token)
        } catch {
            sourcesError = error.localizedDescription
        }
    }

    private func add(_ r: TorrentResult) async {
        addMessage = "Añadiendo…"
        do {
            _ = try await RealDebridAPI.shared.addAndSelect(hash: r.hash, name: r.title)
            addMessage = "Añadido a tu biblioteca"
        } catch {
            addMessage = error.localizedDescription
        }
    }
}
