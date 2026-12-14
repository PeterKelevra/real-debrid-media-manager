import SwiftUI

/// Marca "En Cast" (como CastBadge de la web).
struct CastBadgeView: View {
    private let tint = Color(red: 0.76, green: 0.71, blue: 1.0)

    var body: some View {
        HStack(spacing: 4) {
            CastIcon(size: 11, color: tint)
            Text("En Cast")
        }
        .font(.caption2.weight(.medium))
        .foregroundStyle(tint)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(Color.purple.opacity(0.2), in: RoundedRectangle(cornerRadius: 6))
    }
}
