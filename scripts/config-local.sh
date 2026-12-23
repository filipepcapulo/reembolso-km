#!/usr/bin/env bash
# Prepara o teste local: grava config.local.js (endereço e chave pública da base de teste + chave VAPID pública de
# teste) e supabase/functions/.env.local (par VAPID de teste). Os dois ficam fora do git.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PATH:/Applications/OrbStack.app/Contents/MacOS/xbin"
eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY)=')"
arq=supabase/functions/.env.local
if [[ ! -f "$arq" ]]; then
  par=$(npx --yes web-push@3.6.7 generate-vapid-keys --json)
  python3 - "$arq" <<PY
import json,sys
p=json.loads('''$par''')
open(sys.argv[1],'w').write(f"VAPID_PUBLIC_KEY={p['publicKey']}\nVAPID_PRIVATE_KEY={p['privateKey']}\nVAPID_SUBJECT=mailto:teste@example.com\n")
PY
  chmod 600 "$arq"
fi
pub=$(grep '^VAPID_PUBLIC_KEY=' "$arq" | cut -d= -f2)
cat > config.local.js <<JS
// Gerado por scripts/config-local.sh (fora do git): base de teste local.
self.RKM_CONFIG = { url: '${API_URL/127.0.0.1/localhost}', anon: '$ANON_KEY', vapid: '$pub' };
JS
echo "config.local.js e $arq prontos"
