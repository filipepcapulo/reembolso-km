#!/usr/bin/env bash
# Publica a base num projeto Supabase JÁ CRIADO (plano free, região São Paulo, na conta do dono):
#
#   ./scripts/publicar-base.sh <ref do projeto> <e-mail do dono> <uuid do dono no PMO> <pasta do backup>
#
# Passos (cada um pode ser repetido sem estragar o anterior):
#   1. vincula o CLI ao projeto e aplica as migrações (supabase db push)
#   2. envia a configuração de login (cadastro fechado, e-mail com código)
#   3. gera o par VAPID — a chave privada vai direto para os segredos da função e não fica em disco nem na tela —
#      e publica a Edge Function "avisos"
#   4. grava no banco o endereço da função (para o pg_cron)
#   5. cria o dono, copia os dados do backup e confere contagens, somas e hashes com a origem
#   6. grava em config.js o endereço, a chave pública (anon) e a chave VAPID pública
# Nenhuma chave privada é impressa nem gravada no repositório.
set -euo pipefail
ref="${1:?ref do projeto}"; email="${2:?e-mail do dono}"; dono="${3:?uuid do dono}"; backup="${4:?pasta do backup}"
cd "$(dirname "$0")/.."
export PATH="$PATH:/Applications/OrbStack.app/Contents/MacOS/xbin"
quieto() { grep -v "new version\|recommend updating" || true; }

echo "== 1. vincular e migrar"
supabase link --project-ref "$ref" </dev/null 2>&1 | quieto | tail -2
supabase db push --linked --yes 2>&1 | quieto | tail -4

echo "== 2. configuração de login"
supabase config push --project-ref "$ref" --yes 2>&1 | quieto | tail -15

echo "== 3. chave VAPID e função"
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT; chmod 600 "$tmp"
tem=$(supabase secrets list --project-ref "$ref" -o json 2>/dev/null | python3 -c "import json,sys; t=sys.stdin.read(); print('s' if 'VAPID_PRIVATE_KEY' in t else 'n')")
if [[ "$tem" == "s" && -n "$(python3 -c "import re;print(re.search(r\"vapid: '([^']+)'\", open('config.js').read()).group(1) if re.search(r\"vapid: '([^']+)'\", open('config.js').read()) else '')")" ]]; then
  echo "par VAPID já existe: mantido"
  vapid=$(python3 -c "import re;print(re.search(r\"vapid: '([^']+)'\", open('config.js').read()).group(1))")
else
  npx --yes web-push@3.6.7 generate-vapid-keys --json | python3 -c "
import json,sys
p=json.load(sys.stdin)
open('$tmp','w').write(f\"VAPID_PUBLIC_KEY={p['publicKey']}\nVAPID_PRIVATE_KEY={p['privateKey']}\nVAPID_SUBJECT=mailto:$email\n\")
open('$tmp.pub','w').write(p['publicKey'])"
  supabase secrets set --project-ref "$ref" --env-file "$tmp" 2>&1 | quieto | tail -1
  vapid=$(cat "$tmp.pub"); rm -f "$tmp.pub"; : > "$tmp"
  echo "par VAPID novo gravado nos segredos"
fi
supabase functions deploy avisos --project-ref "$ref" --no-verify-jwt 2>&1 | quieto | tail -2

echo "== 4. endereço da função no banco"
cat > "$tmp" <<SQL
insert into app.sistema (chave, valor) values ('funcao_url', 'https://$ref.supabase.co/functions/v1/avisos')
on conflict (chave) do update set valor = excluded.valor;
SQL
./scripts/sql.sh remoto "$tmp" multi >/dev/null && echo ok

echo "== 5. dono, migração e conferência"
./scripts/criar-dono.sh remoto "$email" "$dono" 2>&1 | quieto | tail -1 | sed 's/|.*//'
cat > "$tmp" <<SQL
select (select count(*) from app.rkm_agenda) + (select count(*) from app.rkm_clientes) + (select count(*) from app.rkm_relatorios) + (select count(*) from app.rkm_config) as n;
SQL
n=$(./scripts/sql.sh remoto "$tmp" 2>/dev/null | python3 -c "import json,sys; t=sys.stdin.read(); print(json.JSONDecoder().raw_decode(t[t.index('{'):])[0]['rows'][0]['n'])")
if [[ "$n" == "0" ]]; then ./scripts/migrar.py remoto "$backup"; else ./scripts/migrar.py remoto "$backup" --so-conferir; fi

echo "== 6. config.js"
supabase projects api-keys --project-ref "$ref" -o json 2>/dev/null | python3 -c "
import json,sys,re
t=sys.stdin.read(); ks=json.JSONDecoder().raw_decode(t[t.index('['):])[0]
pub=[k for k in ks if k.get('type')=='publishable' and k.get('api_key')] or [k for k in ks if k.get('name')=='anon']
chave=pub[0]['api_key']
assert not chave.startswith('sb_secret') and 'service_role' not in json.dumps(pub[0]), 'chave errada'
p='config.js'; c=open(p).read()
c=re.sub(r\"url: '[^']*'\", \"url: 'https://$ref.supabase.co'\", c); c=re.sub(r\"anon: '[^']*'\", f\"anon: '{chave}'\", c); c=re.sub(r\"vapid: '[^']*'\", \"vapid: '$vapid'\", c)
open(p,'w').write(c); print('config.js gravado (', pub[0].get('name'), ')')"
echo "Pronto. Falta: publicar o PWA (git push) e colocar RKM_SUPABASE_URL / RKM_SUPABASE_KEY nas Propriedades do motor."
