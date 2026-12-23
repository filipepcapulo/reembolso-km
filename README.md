# Reembolso KM

App pessoal de reembolso de quilometragem: lê a Google Agenda, você marca cada agenda como presencial,
remoto/interno ou ignorada, e no fim do mês gera o PDF de reembolso. Nasceu como módulo do app PMO e agora vive
sozinho, com base própria.

> **Conferência fechada: sim** (23/12/2026). Base real (`xogeytehjlcowyfmhrmt`, organização "Filipe Capulo -
> pessoal", conta do dono) com os dados iguais aos da origem (contagens, KM por mês e hashes por tabela); dono
> logado com senha; motor da agenda instalado e sincronizando. **Notificação: em verificação** — o dono relatou o
> teste recebido, mas a base ficou sem nenhum aparelho inscrito logo depois; o aviso diário só sai com aparelho inscrito. Detalhes em
> `MIGRACAO.md` (só nesta máquina, fora do git, junto com `backup/`).

## Peças

| Peça | Onde |
|---|---|
| PWA (HTML/JS puro, sem build) | raiz deste repositório → GitHub Pages `https://filipepcapulo.github.io/reembolso-km/` |
| Base | projeto Supabase `reembolso-km` (São Paulo, free): `supabase/migrations/` |
| Aviso diário e teste de push | Edge Function `supabase/functions/avisos` + `pg_cron` |
| Motor da Google Agenda | Apps Script "App Reembolso KM" (fora deste repositório) |

- O PWA só chama `public.rkm` e `public.push` (dono logado). As tabelas ficam no schema `app`, fora da API, com RLS.
- Login por e-mail (link de acesso) ou e-mail e senha; cadastro fechado — só o dono (linha única em `app.dono`) entra.
  O código de 6 dígitos no e-mail depende de SMTP próprio (o plano grátis não aceita modelo de e-mail): ver `supabase/config.toml`.
- `config.js` tem só o endereço da base, a chave pública (anon) e a chave VAPID pública. Nenhuma chave privada
  entra no repositório: a VAPID privada fica nos segredos da função e a chave de serviço, nas Propriedades do motor.

## Instalar no iPhone e ativar a notificação

1. No **Safari** do iPhone abra `https://filipepcapulo.github.io/reembolso-km/`, digite seu e-mail e toque em
   **Enviar código por e-mail**. O e-mail ("Your Magic Link", do Supabase) traz um **link**: abra-o no Safari do
   iPhone; o app abre já logado.
2. Ainda no Safari, vá em **Ajustes › Acesso**, defina uma **senha** (10 caracteres ou mais) e salve.
3. Toque em **Compartilhar** (quadrado com seta) › **Adicionar à Tela de Início** › Adicionar.
4. Abra o app **pelo ícone** da Tela de Início (no iPhone o push só funciona no app instalado, iOS 16.4 ou mais
   novo), toque em **Entrar com senha** e entre com e-mail e senha. (O app instalado não divide o login com o Safari.)
5. Vá em **Ajustes › Notificações neste aparelho › Ativar notificações** e toque em **Permitir**.
6. Toque em **Enviar teste**: a notificação "Teste: as notificações deste aparelho estão funcionando" deve chegar.
7. Em Ajustes › Aviso diário escolha o horário (padrão 18h) e se quer aviso no fim de semana.

Como o aviso funciona: nos dias comuns só sai se houver agenda a classificar; no dia 1º sai sempre ("Relatório de
KM de MM/AAAA"). Se o envio falhar, tenta de novo a cada meia hora no mesmo dia; o dia só conta como avisado depois
que o push saiu. Toda vez que o app abre ele confere a inscrição do aparelho (o iOS às vezes a descarta) e a renova.

**PDF no iPhone:** em Relatório › **Gerar PDF** o arquivo é criado no próprio aparelho; toque em **Compartilhar
PDF** para mandar por e-mail/WhatsApp ou salvar em Arquivos. "Versão para impressão" abre o relatório dentro do app.

## O que falta para o dono

1. ~~Motor da Google Agenda~~ — feito em 23/12: v4.0.1 (versão 7), propriedades gravadas, `instalarMotor` rodado
   pela conta dona da agenda; primeira sincronização trouxe as agendas de 12 a 23/12 sem apagar nada. O editor
   precisa estar na conta dona da agenda (o motor recusa outra conta); `diagnostico` mostra conta, endereço e tipo
   da chave sem revelá-la; `desinstalarMotor` remove gatilhos criados por engano em outra conta.
2. **Notificação no iPhone**: conferir em Ajustes › Notificações neste aparelho se o iPhone aparece na lista; se não,
   Ativar de novo e Enviar teste (em 23/12 a base ficou sem aparelho inscrito depois do teste).
3. O envio de e-mail padrão do Supabase é limitado a 2 e-mails por hora: se o link não chegar, esperar antes de
   pedir outro.

Já feito: organização e projeto Supabase, migração, cadastro fechado, par VAPID (privada só nos segredos da
função), função `avisos`, `pg_cron` a cada meia hora, dono, cópia e conferência dos dados, `config.js` e Pages.

## Desenvolvimento e testes

```bash
supabase start -x studio,imgproxy,storage-api,logflare,vector,realtime,postgres-meta,supavisor   # base de teste (portas 553xx)
./scripts/criar-dono.sh local <e-mail> <uuid>            # dono de teste
./scripts/migrar.py local backup/origem-...              # copia o backup e confere
./scripts/sql.sh local supabase/tests/regras.sql multi   # 31 testes das regras (BEGIN … ROLLBACK)
deno test supabase/functions/avisos/logica.test.ts       # texto do aviso diário
./scripts/config-local.sh                                # config.local.js + chaves VAPID de teste (fora do git)
supabase functions serve --env-file supabase/functions/.env.local
python3 -m http.server 4180 --bind 127.0.0.1             # abrir http://localhost:4180 (o código chega no mailpit, porta 55324)
```

Ao mudar `app.js`, `relatorio.js`, `estilos.css` ou `config.js`, aumente o `?v=` no `index.html` e o `CACHE` no `sw.js`.
