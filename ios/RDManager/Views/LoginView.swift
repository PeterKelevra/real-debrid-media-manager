import SwiftUI

struct LoginView: View {
    @EnvironmentObject var app: AppState
    @State private var token = ""
    @State private var working = false
    @State private var errorText: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Image("Logo")
                .resizable()
                .frame(width: 88, height: 88)
                .clipShape(RoundedRectangle(cornerRadius: 20))
            Text("RD Media Manager").font(.largeTitle.bold())
            Text("Pega tu API token de Real-Debrid (real-debrid.com/apitoken). Se guarda solo en este dispositivo.")
                .font(.subheadline)
                .foregroundStyle(Theme.textSecondary)
            SecureField("API token", text: $token)
                .textFieldStyle(.roundedBorder)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button {
                Task { await enter() }
            } label: {
                if working { ProgressView() } else { Text("Entrar").frame(maxWidth: .infinity) }
            }
            .buttonStyle(AppButtonStyle(color: Theme.accent, prominent: true))
            .disabled(token.trimmingCharacters(in: .whitespaces).isEmpty || working)
            if let errorText {
                ErrorNotice(message: errorText, need: "Iniciar sesión necesita conexión a internet.")
            }
            Spacer()
        }
        .padding()
        .themed()
    }

    private func enter() async {
        working = true
        errorText = nil
        defer { working = false }
        do {
            try await app.login(token: token.trimmingCharacters(in: .whitespacesAndNewlines))
        } catch {
            errorText = error.userMessage
        }
    }
}
