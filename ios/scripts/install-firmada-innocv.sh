#!/usr/bin/env bash
# Compila la app firmada con el equipo de desarrollo de INNOCV y la instala en el iPhone conectado
# (por cable o en la misma red). No pasa por SideStore: SideStore volvería a firmarla con el Apple ID
# gratuito y caducaría a los 7 días.
#   - Necesita en Xcode (Ajustes → Cuentas) un Apple ID del equipo con acceso a certificados y perfiles.
#   - Se instala con otro identificador (com.pedropena.rdmanager.pro) porque el original ya está
#     registrado en el equipo personal gratuito; es una app distinta de la de SideStore.
#   - Caduca cuando lo haga el certificado de desarrollo con el que se firme, no el perfil.
# Uso: ios/scripts/install-firmada-innocv.sh [UDID del dispositivo]
#   Variables opcionales: TEAM_ID (equipo de firma), BUNDLE_ID (identificador de la app).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"          # .../ios
REPO_ROOT="$(git -C "$ROOT" rev-parse --show-toplevel)"
TEAM_ID="${TEAM_ID:-TJ49UEPPHN}"
BUNDLE_ID="${BUNDLE_ID:-com.pedropena.rdmanager.pro}"
DERIVED="$ROOT/DerivedData"
LOG="$DERIVED/build-firmada.log"
BUILD="$(git -C "$REPO_ROOT" rev-list --count HEAD)"

# Dispositivo: el indicado o el primer iPhone/iPad emparejado y al alcance (el túnel se abre al usarlo)
DEVICE="${1:-}"
if [ -z "$DEVICE" ]; then
  JSON="$(mktemp)"
  xcrun devicectl list devices --json-output "$JSON" >/dev/null 2>&1
  DEVICE="$(python3 - "$JSON" <<'PY'
import json, sys
for d in json.load(open(sys.argv[1]))["result"]["devices"]:
    hw, conn = d["hardwareProperties"], d["connectionProperties"]
    if hw.get("platform") == "iOS" and conn.get("pairingState") == "paired" and conn.get("tunnelState") != "unavailable":
        print(hw["udid"])
        break
PY
)"
  rm -f "$JSON"
fi
[ -n "$DEVICE" ] || { echo "No hay ningún iPhone emparejado al alcance (desbloquéalo o conéctalo por cable)."; exit 1; }

mkdir -p "$DERIVED"
cd "$ROOT"
xcodegen generate >/dev/null
echo "Compilando y firmando con el equipo $TEAM_ID para ${DEVICE}…"
xcodebuild -project RDManager.xcodeproj -scheme RDManager -configuration Release \
  -destination "id=$DEVICE" -derivedDataPath "$DERIVED" \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  CODE_SIGN_STYLE=Automatic DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_IDENTITY="Apple Development" \
  PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" CURRENT_PROJECT_VERSION="$BUILD" build >"$LOG" 2>&1 \
  || { grep -E "error:" "$LOG" | sort -u; tail -5 "$LOG"; exit 1; }

APP="$DERIVED/Build/Products/Release-iphoneos/RDManager.app"
xcrun devicectl device install app --device "$DEVICE" "$APP" >>"$LOG" 2>&1 \
  || { tail -15 "$LOG"; exit 1; }

# Caducidad real: la primera que llegue entre el perfil y el certificado de firma
PERFIL="$(security cms -D -i "$APP/embedded.mobileprovision" 2>/dev/null \
  | plutil -extract ExpirationDate raw -o - - 2>/dev/null || true)"
FIRMA="$(codesign -dvv "$APP" 2>&1 | sed -nE 's/^Authority=(Apple Development.*)/\1/p' | head -1)"
CERT="$(security find-certificate -c "$FIRMA" -p 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || true)"
VERSION="$(sed -nE 's/.*MARKETING_VERSION: "?([^"]+)"?.*/\1/p' "$ROOT/project.yml" | head -1)"

echo "Instalada: $BUNDLE_ID, versión $VERSION (build $BUILD)"
echo "Firma: $FIRMA"
echo "El perfil caduca: ${PERFIL:-desconocido}"
echo "El certificado caduca: ${CERT:-desconocido}"
