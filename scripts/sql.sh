#!/usr/bin/env bash
# Roda um arquivo SQL na base: ./scripts/sql.sh local|remoto arquivo.sql [multi]
#   local  = base de teste (supabase start nesta pasta)      remoto = projeto vinculado (supabase link)
#   multi  = o arquivo tem vários comandos (no local vai pelo psql do contêiner; a saída é texto)
# Sem "multi" a saída é o JSON do CLI, com "rows".
set -euo pipefail
alvo="${1:?local|remoto}"; arq="${2:?arquivo.sql}"; multi="${3:-}"
cd "$(dirname "$0")/.."
export PATH="$PATH:/Applications/OrbStack.app/Contents/MacOS/xbin"
if [[ "$alvo" == "local" && -n "$multi" ]]; then
  docker exec -i supabase_db_reembolso-km psql -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt < "$arq"
elif [[ "$alvo" == "local" ]]; then
  supabase db query --local -f "$arq"
else
  supabase db query --linked -f "$arq"
fi
