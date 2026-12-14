#!/usr/bin/env bash
# Compila el .ipa sin firmar (SideStore lo firma con el Apple ID de cada usuario) y actualiza ios/source.json.
#   - IPA:        ios/build/RDManager-<versión>.ipa  (para adjuntarlo a la release v<versión> de GitHub)
#   - Fuente:     ios/source.json (la Source de SideStore; se sube a main)
# Las URLs salen del repositorio de GitHub (git remote origin), igual que webdav-player.
# Uso: ios/scripts/build-ipa.sh ["novedades de esta versión"]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"          # .../ios
REPO_ROOT="$(git -C "$ROOT" rev-parse --show-toplevel)"
NOTES="${1:-Nueva versión}"
PROJECT="$ROOT/RDManager"
OUT="$ROOT/build"

REMOTE="$(git -C "$REPO_ROOT" remote get-url origin)"
REPO="$(echo "$REMOTE" | sed -E 's#^(https://github.com/|git@github.com:)##; s#\.git$##')"
VERSION="$(sed -nE 's/.*MARKETING_VERSION: "?([^"]+)"?.*/\1/p' "$PROJECT/project.yml" | head -1)"
BUILD="$(git -C "$REPO_ROOT" rev-list --count HEAD)"
ICON_PATH="ios/RDManager/RDManager/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
ICON_URL="https://raw.githubusercontent.com/$REPO/main/$ICON_PATH"
DOWNLOAD_URL="https://github.com/$REPO/releases/download/v$VERSION/RDManager-$VERSION.ipa"

rm -rf "$OUT" && mkdir -p "$OUT/Payload"
cd "$PROJECT"
xcodegen generate >/dev/null
xcodebuild -project RDManager.xcodeproj -scheme RDManager -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$OUT/DerivedData" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$BUILD" build >"$OUT/build.log" 2>&1 \
  || { tail -20 "$OUT/build.log"; exit 1; }

cp -R "$OUT/DerivedData/Build/Products/Release-iphoneos/RDManager.app" "$OUT/Payload/"
IPA="$OUT/RDManager-$VERSION.ipa"
( cd "$OUT" && zip -qry "$IPA" Payload )
rm -rf "$OUT/Payload" "$OUT/DerivedData"
SIZE="$(stat -f%z "$IPA")"

python3 - "$ROOT/source.json" "$VERSION" "$BUILD" "$SIZE" "$NOTES" "$REPO" "$ICON_URL" "$DOWNLOAD_URL" <<'PY'
import json, sys, os, datetime
path, version, build, size, notes, repo, icon, download = sys.argv[1:]
if os.path.exists(path):
    src = json.load(open(path))
else:
    src = {
        "name": "RD Media Manager",
        "identifier": "com.pedropena.rdmanager.source",
        "subtitle": "Real-Debrid, biblioteca y reproductor",
        "description": "Source de SideStore para instalar y actualizar RD Media Manager.",
        "iconURL": icon,
        "website": f"https://github.com/{repo}",
        "tintColor": "10B981",
        "apps": [{
            "name": "RD Media Manager",
            "bundleIdentifier": "com.pedropena.rdmanager",
            "developerName": "Pedro Peña",
            "subtitle": "Real-Debrid, biblioteca y reproductor",
            "localizedDescription": "Cliente personal de Real-Debrid: biblioteca, fuentes, descargas sin conexión y DMM Cast.",
            "iconURL": icon,
            "tintColor": "10B981",
            "category": "entertainment",
            "versions": [],
        }],
    }
app = src["apps"][0]
app["iconURL"] = icon
app["versions"] = [v for v in app["versions"] if v["version"] != version]
app["versions"].insert(0, {
    "version": version,
    "buildVersion": build,
    "date": datetime.date.today().isoformat(),
    "localizedDescription": notes,
    "downloadURL": download,
    "size": int(size),
    "minOSVersion": "17.0",
})
json.dump(src, open(path, "w"), ensure_ascii=False, indent=2)
open(path, "a").write("\n")
PY

echo "IPA: $IPA ($SIZE bytes), versión $VERSION (build $BUILD)"
echo "Fuente actualizada: $ROOT/source.json"
echo "Descarga (release v$VERSION): $DOWNLOAD_URL"
echo "Repositorio: $REPO"
