import SwiftUI

/// Enviados a DMM Cast (lista del historial sincronizado).
struct CastHistoryView: View {
    @ObservedObject private var store = CastStore.shared

    var body: some View {
        List(store.records.sorted { $0.at > $1.at }) { r in
            VStack(alignment: .leading, spacing: 4) {
                Text(r.title).lineLimit(2)
                HStack(spacing: 6) {
                    if let file = r.file { Text(file).lineLimit(1) }
                    if let size = r.size {
                        Text(ByteCountFormatter.string(fromByteCount: size, countStyle: .file))
                    }
                }
                .font(.caption)
                .foregroundStyle(Theme.textSecondary)
            }
        }
        .overlay {
            if store.records.isEmpty {
                ContentUnavailableView("Sin envíos", systemImage: "cast",
                                       description: Text("Pulsa Sincronizar con DMM en Cuenta."))
            }
        }
        .navigationTitle("Enviados a DMM Cast")
        .navigationBarTitleDisplayMode(.inline)
        .themed()
    }
}
