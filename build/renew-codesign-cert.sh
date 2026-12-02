#!/usr/bin/env bash
# Regenerate the self-signed Windows code-signing certificate (build/codesign.pfx).
# Use this when signtool fails with "After expiry filter, 0 certs were left".
#
# Requires: openssl (Git Bash / WSL / macOS / Linux)
# The PFX password and subject must match electron-builder.yml > win.signtoolOptions.
set -euo pipefail

PFX_PASSWORD="17d851d7-251f-4aec-9bc5-ae1e498f9988"
DAYS=3650 # 10 years
OUT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

openssl req -x509 -newkey rsa:2048 \
  -keyout "$TMP_DIR/key.pem" -out "$TMP_DIR/cert.pem" \
  -days "$DAYS" -sha256 -nodes \
  -subj "/C=BD/ST=Sylhet/L=Sylhet/O=KEHEM IT/OU=Onuman/CN=com.kehem.onuman/emailAddress=support@kehem.com" \
  -addext "basicConstraints=critical,CA:FALSE" \
  -addext "keyUsage=critical,digitalSignature" \
  -addext "extendedKeyUsage=critical,codeSigning" \
  -addext "subjectKeyIdentifier=hash" 2>/dev/null

# -legacy (SHA1 MAC + 3DES) keeps the PFX readable by every signtool version.
openssl pkcs12 -export -legacy -out "$OUT_DIR/codesign.pfx" \
  -inkey "$TMP_DIR/key.pem" -in "$TMP_DIR/cert.pem" \
  -passout "pass:$PFX_PASSWORD" \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1

echo "Wrote $OUT_DIR/codesign.pfx (valid $DAYS days)"
openssl pkcs12 -in "$OUT_DIR/codesign.pfx" -passin "pass:$PFX_PASSWORD" -nokeys -clcerts 2>/dev/null \
  | openssl x509 -noout -subject -dates
