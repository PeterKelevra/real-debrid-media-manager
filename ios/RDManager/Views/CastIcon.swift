import SwiftUI

/// Icono de DMM Cast igual que en la web (Lucide "cast"): marco con dos ondas y un punto.
struct CastIcon: View {
    var size: CGFloat = 14
    var color: Color = .white

    var body: some View {
        CastShape()
            .stroke(color, style: StrokeStyle(lineWidth: 2 * size / 24, lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size)
    }
}

/// Trazado del icono en una rejilla de 24×24, escalado al tamaño pedido.
private struct CastShape: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        var p = Path()

        func point(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x * Double(s), y: y * Double(s)) }
        /// Añade un arco de círculo (ángulos en radianes, y hacia abajo como en la pantalla)
        func arc(cx: Double, cy: Double, r: Double, from: Double, to: Double) {
            let steps = 16
            for i in 0...steps {
                let t = from + (to - from) * Double(i) / Double(steps)
                p.addLine(to: point(cx + r * cos(t), cy + r * sin(t)))
            }
        }

        // Marco de la pantalla
        p.move(to: point(2, 8))
        p.addLine(to: point(2, 6))
        arc(cx: 4, cy: 6, r: 2, from: .pi, to: 1.5 * .pi)
        p.addLine(to: point(20, 4))
        arc(cx: 20, cy: 6, r: 2, from: -.pi / 2, to: 0)
        p.addLine(to: point(22, 18))
        arc(cx: 20, cy: 18, r: 2, from: 0, to: .pi / 2)
        p.addLine(to: point(14, 20))

        // Primera onda
        p.move(to: point(2, 12))
        arc(cx: 10, cy: 12, r: 8, from: .pi, to: .pi / 2)

        // Segunda onda
        p.move(to: point(2, 16))
        arc(cx: 2, cy: 20, r: 4, from: -.pi / 2, to: 0)

        // Punto
        p.move(to: point(2, 20))
        p.addLine(to: point(2.01, 20))
        return p
    }
}
