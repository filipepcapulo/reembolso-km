#!/usr/bin/env python3
"""Migração sem perda do Reembolso KM: backup (JSON) -> base nova.

  ./scripts/migrar.py local|remoto backup/origem-...        copia e confere
  ./scripts/migrar.py local|remoto backup/origem-... --so-conferir

Copia linha a linha (jsonb_populate_recordset: cada coluna vai com o valor exato do backup), preservando chave/id,
ordem, atualizado_em e gerado_em. Recusa se o destino já tiver dados. Depois roda scripts/hash-origem.sql no destino
e compara com backup/.../conferencia.json (os mesmos hashes e somas calculados na origem).
"""
import json, os, subprocess, sys, tempfile

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TAG = "$rkm_migra$"

def sql(alvo, texto, multi=False):
    with tempfile.NamedTemporaryFile("w", suffix=".sql", delete=False) as f:
        f.write(texto); nome = f.name
    try:
        r = subprocess.run([os.path.join(RAIZ, "scripts/sql.sh"), alvo, nome] + (["multi"] if multi else []), capture_output=True, text=True)
    finally:
        os.remove(nome)
    if r.returncode: sys.exit("ERRO no banco:\n" + (r.stdout + r.stderr)[-1500:])
    if multi: return []
    t = r.stdout
    return json.JSONDecoder().raw_decode(t[t.index("{"):])[0].get("rows", [])

def bloco(tabela, linhas):
    j = json.dumps(linhas, ensure_ascii=False)
    assert TAG not in j
    return f"insert into app.{tabela} select * from jsonb_populate_recordset(null::app.{tabela}, {TAG}{j}{TAG}::jsonb);\n"

def main():
    if len(sys.argv) < 3 or sys.argv[1] not in ("local", "remoto"): sys.exit(__doc__)
    alvo, pasta = sys.argv[1], sys.argv[2]
    ler = lambda n: json.load(open(os.path.join(pasta, n), encoding="utf-8"))
    origem = ler("conferencia.json")
    if "--so-conferir" not in sys.argv:
        agenda, clientes, config, rel = ler("agenda.json"), ler("clientes.json"), ler("config.json"), ler("relatorios.json")
        novo = os.path.join(pasta, "config-pmo-novo.json")
        if os.path.exists(novo):   # o PMO novo só difere do antigo nestes campos da config
            n = ler("config-pmo-novo.json")
            config[0]["valores"]["syncPedido"] = n["syncPedido"]; config[0]["atualizado_em"] = n["atualizado_em"]
        donos = {l["usuario_id"] for t in (agenda, clientes, config, rel) for l in t}
        if len(donos) != 1: sys.exit(f"PARE: o backup tem linhas de {len(donos)} usuários.")
        dono = donos.pop()
        t = "begin;\n"
        t += ("do $$ begin\n"
              f"  if not exists (select 1 from app.dono where usuario_id = '{dono}') then raise exception 'O dono da base não é o usuário do backup.'; end if;\n"
              "  if exists (select 1 from app.rkm_agenda) or exists (select 1 from app.rkm_clientes) or exists (select 1 from app.rkm_relatorios)\n"
              "     or exists (select 1 from app.rkm_config) then raise exception 'Destino já tem dados: nada foi copiado.'; end if;\nend $$;\n")
        t += bloco("rkm_clientes", clientes) + bloco("rkm_agenda", agenda) + bloco("rkm_config", config)
        t += f"insert into app.rkm_relatorios overriding system value select * from jsonb_populate_recordset(null::app.rkm_relatorios, {TAG}{json.dumps(rel, ensure_ascii=False)}{TAG}::jsonb);\n"
        t += "select setval(pg_get_serial_sequence('app.rkm_relatorios', 'id'), (select max(id) from app.rkm_relatorios));\n"
        t += "commit;\nselect (select count(*) from app.rkm_agenda) agenda;\n"
        sql(alvo, t, multi=True)
        print(f"copiado: {len(agenda)} agendas, {len(clientes)} clientes, {len(config)} config, {len(rel)} relatórios")
    destino = sql(alvo, open(os.path.join(RAIZ, "scripts/hash-origem.sql"), encoding="utf-8").read())[0]
    ok = True
    for k in sorted(origem):
        igual = origem[k] == destino.get(k)
        ok &= igual
        if k != "km_por_mes": print(("ok   " if igual else "DIFERE"), k, origem[k], "" if igual else f"-> destino {destino.get(k)}")
    print("ok   " if origem["km_por_mes"] == destino.get("km_por_mes") else "DIFERE", "km_por_mes")
    for m in destino.get("km_por_mes") or []: print("      ", m["mes"], f"{m['agendas']} agendas, {m['presenciais']} presenciais, {m['km']} km")
    json.dump(destino, open(os.path.join(pasta, f"conferencia-destino-{alvo}.json"), "w"), ensure_ascii=False, indent=1)
    print("\nCONFERÊNCIA", "FECHADA: origem = destino" if ok else "NÃO FECHOU")
    sys.exit(0 if ok else 1)

main()
