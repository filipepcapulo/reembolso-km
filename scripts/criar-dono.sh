#!/usr/bin/env bash
# ./scripts/criar-dono.sh local|remoto <e-mail> <uuid do usuário no PMO>
set -euo pipefail
alvo="${1:?local|remoto}"; email="${2:?e-mail}"; id="${3:?uuid}"
[[ "$id" =~ ^[0-9a-f-]{36}$ && "$email" =~ ^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$ ]] || { echo "e-mail ou uuid inválido"; exit 1; }
cd "$(dirname "$0")/.."
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
sed -e "s/:ID/$id/" -e "s/:EMAIL/$email/" scripts/criar-dono.sql.modelo > "$tmp"
./scripts/sql.sh "$alvo" "$tmp" multi
