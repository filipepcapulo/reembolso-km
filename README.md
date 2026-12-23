# Reembolso KM

App pessoal de reembolso de quilometragem: lê a Google Agenda, você marca cada agenda como presencial,
remoto/interno ou ignorada, e no fim do mês gera o PDF de reembolso. Nasceu como módulo do app PMO e agora vive
sozinho, com base própria.

> **Conferência fechada: não** (23/12/2026). O app, a base e a migração estão prontos e ensaiados numa base de
> teste local com os dados reais (contagens, somas e hashes iguais aos da origem), mas o projeto Supabase real
> ainda não foi criado — ver [O que falta](#o-que-falta-para-o-dono). **Não retirar o módulo do PMO antes de isto
> virar "sim".** Detalhes em `MIGRACAO.md` (só nesta máquina, fora do git, junto com `backup/`).

## Peças

| Peça | Onde |
|---|---|
| PWA (HTML/JS puro, sem build) | raiz deste repositório → GitHub Pages `https://filipepcapulo.github.io/reembolso-km/` |
| Base | projeto Supabase `reembolso-km` (São Paulo, free): `supabase/migrations/` |
| Aviso diário e teste de push | Edge Function `supabase/functions/avisos` + `pg_cron` |
| Motor da Google Agenda | Apps Script "App Reembolso KM" (fora deste repositório) |

- O PWA só chama `public.rkm` e `public.push` (dono logado). As tabelas ficam no schema `app`, fora da API, com RLS.
- Login por e-mail com código de 6 dígitos; cadastro fechado — só o dono (linha única em `app.dono`) entra.
- `config.js` tem só o endereço da base, a chave pública (anon) e a chave VAPID pública. Nenhuma chave privada
  entra no repositório: a VAPID privada fica nos segredos da função e a chave de serviço, nas Propriedades do motor.

## Instalar no iPhone e ativar a notificação

1. No **Safari** do iPhone abra `https://filipepcapulo.github.io/reembolso-km/`.
2. Toque em **Compartilhar** (quadrado com seta) › **Adicionar à Tela de Início** › Adicionar.
3. Abra o app **pelo ícone** da Tela de Início (no iPhone o push só funciona no app instalado, iOS 16.4 ou mais novo).
4. Digite seu e-mail, toque em **Enviar código por e-mail** e digite o código de 6 dígitos que chegar.
   (Em Ajustes › Acesso dá para definir uma senha e entrar com ela nas próximas vezes.)
5. Vá em **Ajustes › Notificações neste aparelho › Ativar notificações** e toque em **Permitir**.
6. Toque em **Enviar teste**: a notificação "Teste: as notificações deste aparelho estão funcionando" deve chegar.
7. Em Ajustes › Aviso diário escolha o horário (padrão 18h) e se quer aviso no fim de semana.

Como o aviso funciona: nos dias comuns só sai se houver agenda a classificar; no dia 1º sai sempre ("Relatório de
KM de MM/AAAA"). Se o envio falhar, tenta de novo a cada meia hora no mesmo dia; o dia só conta como avisado depois
que o push saiu. Toda vez que o app abre ele confere a inscrição do aparelho (o iOS às vezes a descarta) e a renova.

**PDF no iPhone:** em Relatório › **Gerar PDF** o arquivo é criado no próprio aparelho; toque em **Compartilhar
PDF** para mandar por e-mail/WhatsApp ou salvar em Arquivos. "Versão para impressão" abre o relatório dentro do app.

## O que falta para o dono

1. **Criar o projeto Supabase** (o agente não pôde: a organização existente é compartilhada e está no limite de
   projetos grátis, e criar uma organização nova ficou para aprovação do dono):
   em supabase.com, na conta pessoal do dono, criar uma organização pessoal (plano Free) e nela o
   projeto `reembolso-km`, região **South America (São Paulo)**. Depois, nesta pasta:
   ```bash
   ./scripts/publicar-base.sh <ref-do-projeto> <seu-e-mail> <uuid-do-dono-no-PMO> backup/origem-...
   ```
   (o comando com os valores exatos está em `MIGRACAO.md`, que fica só nesta máquina, fora do git)
   ```bash
   git add config.js && git commit -m "Base configurada" && git push
   ```
   O script aplica as migrações, fecha o cadastro, gera o par VAPID (a privada vai direto para os segredos),
   publica a função, cria o dono, copia os dados, confere com a origem e grava o `config.js`.
2. **Publicar o PWA** (o modo automático também não deixou o agente criar o repositório público):
   ```bash
   gh auth switch --user filipepcapulo
   ```
   ```bash
   gh repo create filipepcapulo/reembolso-km --public --source . --remote origin --push
   ```
   ```bash
   gh api -X POST repos/filipepcapulo/reembolso-km/pages -f 'source[branch]=main' -f 'source[path]=/'
   ```
   ```bash
   gh auth switch --user filipecapulo-sk
   ```
   O repositório precisa ser público para o Pages grátis; o código não tem chave privada nem dado pessoal
   (`backup/` e `MIGRACAO.md` ficam fora do git).
3. **Motor da Google Agenda**: no editor do Apps Script "App Reembolso KM" › Configurações do projeto ›
   Propriedades do script, criar `RKM_SUPABASE_URL` (`https://<ref>.supabase.co`) e `RKM_SUPABASE_KEY` (Supabase ›
   Project Settings › API Keys › chave secreta / `service_role`). Publicar o código novo (`motor/Código.js`, com
   `clasp --user sankhya push`) e rodar `instalarMotor` uma vez pelo editor.
4. **Instalar no iPhone e ativar a notificação** (passos acima) e tocar em "Enviar teste".
5. Conferir que o e-mail com o código chega (o envio padrão do Supabase é limitado a poucos e-mails por hora e só
   entrega para membros da organização do projeto — por isso o projeto precisa estar na conta do próprio dono).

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
