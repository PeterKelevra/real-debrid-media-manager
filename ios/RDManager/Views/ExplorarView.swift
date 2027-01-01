import SwiftUI

/// Géneros, etiquetas y años como en la web (api/catalog.ts).
enum CatalogGenres {
    static let movie = ["Action", "Adventure", "Animation", "Biography", "Comedy", "Crime", "Documentary", "Drama",
                        "Family", "Fantasy", "History", "Horror", "Mystery", "Romance", "Sci-Fi", "Sport", "Thriller",
                        "War", "Western"]
    static let series = movie + ["Reality-TV", "Talk-Show", "Game-Show"]
    static let labels: [String: String] = [
        "Action": "Acción", "Adventure": "Aventura", "Animation": "Animación", "Biography": "Biografía",
        "Comedy": "Comedia", "Crime": "Crimen", "Documentary": "Documental", "Drama": "Drama", "Family": "Familia",
        "Fantasy": "Fantasía", "History": "Historia", "Horror": "Terror", "Mystery": "Misterio", "Romance": "Romance",
        "Sci-Fi": "Ciencia ficción", "Sport": "Deporte", "Thriller": "Suspense", "War": "Bélica", "Western": "Western",
        "Reality-TV": "Reality", "Talk-Show": "Talk show", "Game-Show": "Concursos",
    ]

    static func genres(for type: MediaType) -> [String] { type == .movie ? movie : series }
    static func label(_ genre: String) -> String { labels[genre] ?? genre }
    /// Años para el listado "Novedades" (Cinemeta los exige)
    static var years: [String] {
        let y = Calendar.current.component(.year, from: Date())
        return (0..<40).map { String(y - $0) }
    }
}

/// Explorar: cabecera con filtros (Listado, Género/Año, restablecer) y buscador, como la web.
struct ExplorarView: View {
    /// Tipo compartido con Biblioteca (como settings.mediaType en la web)
    @AppStorage("mediaType") private var typeRaw = MediaType.movie.rawValue
    private var type: MediaType { MediaType(rawValue: typeRaw) ?? .movie }
    @State private var catalog: CatalogID = .top
    @State private var genre: String?
    @State private var input = ""
    @State private var text = ""
    @State private var items: [MetaPreview] = []
    /// Resultados de la búsqueda de los dos tipos: se filtran al pintar, así cambian con Películas/Series
    @State private var found: [MetaPreview] = []
    private var searchResults: [MetaPreview] { found.filter { $0.type == type } }
    @State private var searching = false
    @State private var loading = false
    @State private var exhausted = false
    @State private var errorText: String?
    /// Listado ya cargado: al volver de una ficha no se recarga (se perdería la posición)
    @State private var loadedKey: String?

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 3)
    @ObservedObject private var cast = CastStore.shared
    @ObservedObject private var network = Network.shared

    /// IMDb ids enviados a DMM Cast (como useCastedImdbIds de la web)
    private var castedIds: Set<String> { Set(cast.records.map { $0.imdbId }) }

    private var filtering: Bool { text.trimmingCharacters(in: .whitespaces).count >= 3 }
    private var effectiveGenre: String? { catalog == .year ? (genre ?? CatalogGenres.years[0]) : genre }
    private var isDefault: Bool { type == .movie && catalog == .top && genre == nil && input.isEmpty }
    private var loadKey: String { "\(type.rawValue)|\(catalog.rawValue)|\(effectiveGenre ?? "")" }

    /// Pila de navegación de la pestaña (la vacía ContentView para volver a la pantalla principal)
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                Group {
                    if filtering { searchBody } else { catalogBody }
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) { header }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: MetaPreview.self) { TitleView(meta: $0) }
            .task(id: loadKey) {
                if loadedKey != loadKey || items.isEmpty { await reload() }
            }
            .task(id: input) {
                // Como la web: la búsqueda se aplica tras una pausa al escribir
                try? await Task.sleep(nanoseconds: 350_000_000)
                if !Task.isCancelled { text = input }
            }
            .task(id: text) { await runSearch() }
            .onChange(of: network.online) { _, online in
                // Al volver la conexión se recarga lo que se quedó sin cargar
                if online, items.isEmpty {
                    Task { await reload() }
                } else if online, errorText != nil {
                    Task { await loadMore() }
                }
                if online, filtering, searchResults.isEmpty { Task { await runSearch() } }
            }
            .themed()
        }
        // Las pantallas apiladas heredan el color de aquí (la barra inferior cambia el suyo)
        .tint(Theme.accent)
    }

    // MARK: - Cabecera

    private var header: some View {
        VStack(spacing: 12) {
            HStack {
                Text("Explorar").font(.title2.weight(.bold))
                Spacer()
                MediaTypeToolbarMenu(selection: Binding(get: { type }, set: changeType))
            }
            HStack(spacing: 8) {
                filterBox("Listado", catalog.label) {
                    ForEach(CatalogID.allCases) { c in
                        Button(c.label) {
                            catalog = c
                            genre = nil
                        }
                    }
                }
                if catalog == .year {
                    filterBox("Año", effectiveGenre ?? "") {
                        ForEach(CatalogGenres.years, id: \.self) { y in
                            Button(y) { genre = y }
                        }
                    }
                } else {
                    filterBox("Género", genre.map(CatalogGenres.label) ?? "Todos") {
                        Button("Todos") { genre = nil }
                        ForEach(CatalogGenres.genres(for: type), id: \.self) { g in
                            Button(CatalogGenres.label(g)) { genre = g }
                        }
                    }
                }
                Button(action: reset) {
                    Image(systemName: "line.3.horizontal.decrease.circle")
                        .font(.title3)
                        .frame(width: 44, height: 44)
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                }
                .disabled(isDefault)
                .foregroundStyle(isDefault ? Theme.textSecondary : Theme.accent)
                .accessibilityLabel("Restablecer filtros")
            }
            searchField
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .background(Theme.background)
    }

    /// Selector con etiqueta pequeña y valor, con el mismo aspecto que los selects de la web.
    private func filterBox<C: View>(_ title: String, _ value: String, @ViewBuilder content: () -> C) -> some View {
        Menu {
            content()
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.caption2)
                    .foregroundStyle(Theme.textSecondary)
                HStack(spacing: 4) {
                    Text(value)
                        .font(.subheadline)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption2)
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
        }
        .frame(maxWidth: .infinity)
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Theme.textSecondary)
            TextField(type == .movie ? "Buscar películas…" : "Buscar series…", text: $input)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            if !input.isEmpty {
                Button { input = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Theme.textSecondary)
                }
                .accessibilityLabel("Borrar búsqueda")
            }
        }
        .padding(.horizontal, 12)
        .frame(height: 44)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
    }

    // MARK: - Contenido

    @ViewBuilder
    private var catalogBody: some View {
        LazyVGrid(columns: columns, spacing: 16) {
            ForEach(items) { m in
                NavigationLink(value: m) {
                    PosterCell(meta: m, casted: castedIds.contains(m.id))
                }
                .buttonStyle(.plain)
                .onAppear {
                    if m.id == items.last?.id { Task { await loadMore() } }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 16)
        .padding(.top, 4)
        if loading { ProgressView().padding() }
        if let errorText {
            ErrorNotice(message: errorText, style: items.isEmpty ? .full : .inline,
                        need: "Explorar el catálogo necesita conexión a internet.",
                        retry: { Task { await reload() } })
                .padding(.horizontal, 16)
        }
        if !loading && items.isEmpty && errorText == nil {
            ContentUnavailableView("No hay títulos en este listado", systemImage: "safari")
                .padding(.top, 40)
        }
    }

    @ViewBuilder
    private var searchBody: some View {
        if searching && searchResults.isEmpty {
            ProgressView().padding(.top, 40)
        } else if searchResults.isEmpty && !network.online {
            ErrorNotice(style: .full, need: "Buscar títulos necesita conexión a internet.")
        } else if searchResults.isEmpty {
            ContentUnavailableView("Sin resultados", systemImage: "magnifyingglass",
                                   description: Text("No hay \(type == .movie ? "películas" : "series") que coincidan con «\(text)»."))
                .padding(.top, 40)
        } else {
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(searchResults) { m in
                    NavigationLink(value: m) {
                        PosterCell(meta: m, casted: castedIds.contains(m.id))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 16)
            .padding(.top, 4)
        }
    }

    // MARK: - Lógica

    private func reset() {
        input = ""
        text = ""
        typeRaw = MediaType.movie.rawValue
        catalog = .top
        genre = nil
    }

    private func changeType(_ next: MediaType) {
        typeRaw = next.rawValue
        if let g = genre, catalog != .year, !CatalogGenres.genres(for: next).contains(g) { genre = nil }
    }

    private func reload() async {
        loadedKey = loadKey
        items = []
        exhausted = false
        errorText = nil
        await loadMore()
    }

    private func loadMore() async {
        guard !loading, !exhausted else { return }
        let (t, c, g) = (type, catalog, effectiveGenre)
        loading = true
        errorText = nil
        defer { loading = false }
        do {
            let next = try await Cinemeta.shared.catalog(type: t, catalog: c, genre: g, skip: items.count)
            // Si el listado cambió mientras se cargaba, se descarta
            guard t == type, c == catalog, g == effectiveGenre else { return }
            let known = Set(items.map(\.id))
            let fresh = next.filter { !known.contains($0.id) }
            if fresh.isEmpty { exhausted = true }
            items += fresh
        } catch {
            errorText = error.userMessage
        }
    }

    private func runSearch() async {
        guard filtering else { return }
        let q = text
        searching = true
        defer { searching = false }
        let results = (try? await Cinemeta.shared.search(q)) ?? []
        guard !Task.isCancelled else { return }
        found = results
    }
}

struct PosterCell: View {
    let meta: MetaPreview
    var casted: Bool = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            PosterImage(url: meta.poster)
                .overlay(alignment: .topTrailing) {
                    if casted {
                        CastIcon(size: 12, color: .white)
                            .padding(5)
                            .background(Color.purple.opacity(0.85), in: Circle())
                            .padding(6)
                            .accessibilityLabel("Enviado a DMM Cast")
                    }
                }
            VStack(alignment: .leading, spacing: 2) {
            Text(meta.name).font(.caption).lineLimit(2)
            // Año a la izquierda y valoración siempre a la derecha, sobre la misma línea de texto
            // (la estrella va dentro del texto para que no lo desplace hacia abajo)
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                if let year = meta.releaseInfo { Text(year).lineLimit(1) }
                Spacer(minLength: 0)
                if let rating = meta.imdbRating, !rating.isEmpty {
                    RatingText(rating: rating)
                }
            }
            .font(.caption2)
            .foregroundStyle(Theme.textSecondary)
            }
        }
    }
}
