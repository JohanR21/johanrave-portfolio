#!/usr/bin/env bash
# scripts/verify-remote.sh — comprueba que el sitio publicado es, byte a byte, el
# release descrito por un manifiesto SHA-256 de `npm run release`.
#
#   scripts/verify-remote.sh <https://host> [releases/<commit>.sha256]
#
# Qué hace
#   - Valida la URL (solo https://host: sin puerto, ruta, consulta ni credenciales) y
#     cada línea del manifiesto ("<sha256>  <ruta>") antes de hacer la primera petición.
#   - Descarga cada archivo una vez, sin seguir redirecciones ni descomprimir
#     (Accept-Encoding: identity), con una pausa entre peticiones, y compara su SHA-256.
#     Lo descargado no se ejecuta y vive solo en un directorio temporal que se borra.
#   - Traduce rutas como Cloudflare Pages: index.html → /, x/index.html → /x/ y
#     404.html → una ruta inexistente que debe responder 404 con ese mismo cuerpo.
#     _headers y _redirects son configuración de Pages, no archivos servidos: OMITE.
#     Las cabeceras se revisan aparte (README: "Verificar las cabeceras").
#
# Sin manifiesto explícito usa releases/<HEAD>.sha256. Después de versionar el
# manifiesto, HEAD avanza: pasa entonces la ruta que imprimió npm run release.
#
# Pruebas locales: http://127.0.0.1[:puerto] o http://localhost[:puerto], solo con
# VERIFY_ALLOW_LOCAL_HTTP=1 (por ejemplo contra npm run serve:dist).
#
# Salida: 0 todo coincide · 1 al menos una FALLA · 2 error de uso o de entrada.

set -euo pipefail
IFS=$'\n\t'
umask 077
export LC_ALL=C

usage_error() {
  printf 'verify-remote: %s\n' "$*" >&2
  exit 2
}

(($# >= 1 && $# <= 2)) || usage_error "uso: scripts/verify-remote.sh <https://host> [releases/<commit>.sha256]"
for tool in curl sha256sum od; do
  command -v "$tool" >/dev/null || usage_error "falta la herramienta $tool"
done

# --- Sitio ----------------------------------------------------------------------------------
site=$1
label='[a-z0-9]([a-z0-9-]*[a-z0-9])?'
if [[ $site =~ ^https://${label}(\.${label})+$ ]]; then
  protocols='=https'
elif [[ ${VERIFY_ALLOW_LOCAL_HTTP:-} == 1 && $site =~ ^http://(127\.0\.0\.1|localhost)(:([0-9]{1,5}))?$ ]]; then
  port=${BASH_REMATCH[3]:-80}
  ((10#$port >= 1 && 10#$port <= 65535)) || usage_error "puerto fuera de rango: $port"
  protocols='=http'
elif [[ $site =~ ^http:// ]]; then
  usage_error "http:// solo se acepta para 127.0.0.1 o localhost con VERIFY_ALLOW_LOCAL_HTTP=1"
else
  usage_error "la URL debe ser https://host, sin puerto, ruta, consulta ni credenciales (recibido: $site)"
fi

# --- Manifiesto -----------------------------------------------------------------------------
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
if (($# == 2)); then
  manifest=$2
else
  head=$(git -C "$repo" rev-parse --verify HEAD 2>/dev/null) || usage_error "no pude leer HEAD: indica el manifiesto"
  manifest="$repo/releases/$head.sha256"
  [[ -f $manifest ]] || usage_error "no existe releases/$head.sha256; si ya versionaste el manifiesto, pasa su ruta: scripts/verify-remote.sh $site releases/<commit>.sha256"
fi
[[ -f $manifest && -r $manifest ]] || usage_error "no puedo leer el manifiesto: $manifest"
(($(wc -c <"$manifest") <= 1048576)) || usage_error "el manifiesto supera 1 MiB: $manifest"

segment='[A-Za-z0-9._-]+'
declare -a hashes=() paths=()
declare -A seen=()
line_no=0
while IFS= read -r line || [[ -n $line ]]; do
  line_no=$((line_no + 1))
  [[ $line =~ ^([0-9a-f]{64})\ \ (${segment}(/${segment})*)$ ]] ||
    usage_error "línea $line_no mal formada en $manifest"
  path=${BASH_REMATCH[2]}
  [[ /$path/ != */./* && /$path/ != */../* ]] || usage_error "línea $line_no: ruta no permitida ($path)"
  [[ -z ${seen[$path]:-} ]] || usage_error "línea $line_no: ruta repetida ($path)"
  seen[$path]=1
  hashes+=("${BASH_REMATCH[1]}")
  paths+=("$path")
done <"$manifest"
((${#paths[@]} > 0)) || usage_error "el manifiesto está vacío: $manifest"
((${#paths[@]} <= 5000)) || usage_error "el manifiesto tiene más de 5000 archivos: $manifest"

# --- Descarga y comparación ------------------------------------------------------------------
workdir=$(mktemp -d)
trap 'rm -rf -- "$workdir"' EXIT
body="$workdir/body"
missing_path="/verify-remote-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')-no-existe"

printf 'Sitio:       %s\n' "$site"
printf 'Manifiesto:  %s (%d archivos)\n\n' "$manifest" "${#paths[@]}"

ok=0 failed=0 skipped=0
for i in "${!paths[@]}"; do
  path=${paths[$i]}
  expected_status=200
  case $path in
    _headers | _redirects)
      printf 'OMITE  %s (configuración de Pages, no se sirve como archivo)\n' "$path"
      skipped=$((skipped + 1))
      continue
      ;;
    404.html)
      url_path=$missing_path
      expected_status=404
      ;;
    index.html) url_path=/ ;;
    */index.html) url_path="/${path%index.html}" ;;
    *) url_path="/$path" ;;
  esac

  rm -f -- "$body"
  status=$(curl --silent --show-error --proto "$protocols" --tlsv1.2 --max-redirs 0 \
    --max-time 20 --max-filesize 20971520 --header 'Accept-Encoding: identity' \
    --user-agent 'verify-remote/1.0' --output "$body" --write-out '%{http_code}' \
    -- "$site$url_path" 2>"$workdir/err") || status=error

  if [[ $status == error ]]; then
    printf 'FALLA  %s (%s: error de red: %s)\n' "$path" "$url_path" "$(head -c 200 "$workdir/err" | tr '\n' ' ')"
    failed=$((failed + 1))
  elif [[ $status != "$expected_status" ]]; then
    printf 'FALLA  %s (%s: HTTP %s, se esperaba %s)\n' "$path" "$url_path" "$status" "$expected_status"
    failed=$((failed + 1))
  else
    actual=$(sha256sum -- "$body")
    actual=${actual%% *}
    if [[ $actual == "${hashes[$i]}" ]]; then
      printf 'OK     %s\n' "$path"
      ok=$((ok + 1))
    else
      printf 'FALLA  %s (%s: SHA-256 distinto: %s)\n' "$path" "$url_path" "$actual"
      failed=$((failed + 1))
    fi
  fi
  sleep 0.2
done

printf '\nResultado: %d OK · %d con fallas · %d omitidos\n' "$ok" "$failed" "$skipped"
((failed == 0)) || exit 1
