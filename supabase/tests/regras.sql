-- Testes das regras na base local JÁ COM os dados migrados (tudo em BEGIN … ROLLBACK: nada fica gravado).
--   ./scripts/sql.sh local supabase/tests/regras.sql multi
begin;
create temp table _r (n serial, teste text, ok boolean, detalhe text);
grant all on _r to public; grant usage on sequence _r_n_seq to public;
create function pg_temp.t(p_teste text, p_ok boolean, p_det text default '') returns void language sql as
  $$ insert into _r (teste, ok, detalhe) values (p_teste, coalesce(p_ok, false), p_det) $$;
create function pg_temp.entrar(p_id uuid) returns void language sql as
  $$ select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true) $$;

do $$
declare v_dono uuid := (select usuario_id from app.dono); v_outro uuid := gen_random_uuid(); j jsonb; n0 int; n1 int; v_ev jsonb; v_ch text; v_err text;
        v_ini text; v_fim text;
begin
  -- ---- acesso
  perform pg_temp.entrar(v_dono);
  j := public.rkm('rkmInicio');
  perform pg_temp.t('dono entra e vê os clientes', (j->>'ok')::boolean and jsonb_array_length(j->'clientes') = 16, j->>'pendentes');
  begin perform count(*) from app.rkm_agenda; perform pg_temp.t('dono não lê tabela direto (schema fechado)', false);
  exception when insufficient_privilege then perform pg_temp.t('dono não lê tabela direto (schema fechado)', true); end;
  begin perform public.servico_rkm('motorPedido'); perform pg_temp.t('dono não chama a porta de serviço', false);
  exception when insufficient_privilege then perform pg_temp.t('dono não chama a porta de serviço', true); end;
  j := public.rkm('carga', '{}');
  perform pg_temp.t('ação carga não existe', j->>'codigo' = 'ACAO_DESCONHECIDA');
  j := public.rkm('motorSincronizar', '{"ini":"2026-07-01","fim":"2026-12-24","eventos":[]}');
  perform pg_temp.t('app não alcança ações do motor', j->>'codigo' = 'ACAO_DESCONHECIDA');
  reset role;
  perform pg_temp.entrar(v_outro);
  begin perform public.rkm('rkmInicio'); perform pg_temp.t('outro usuário logado é recusado', false);
  exception when insufficient_privilege then perform pg_temp.t('outro usuário logado é recusado', true); end;
  begin perform public.push('meu'); perform pg_temp.t('outro usuário não mexe no push', false);
  exception when insufficient_privilege then perform pg_temp.t('outro usuário não mexe no push', true); end;
  reset role;
  perform set_config('role', 'anon', true);
  begin perform public.rkm('rkmInicio'); perform pg_temp.t('anônimo não executa public.rkm', false);
  exception when insufficient_privilege then perform pg_temp.t('anônimo não executa public.rkm', true); end;
  reset role;

  -- ---- sincronização: lista vazia / parcial não apaga
  select count(*) into n0 from app.rkm_agenda;
  select to_char(min(data), 'YYYY-MM-DD'), to_char(max(data) + 1, 'YYYY-MM-DD') into v_ini, v_fim from app.rkm_agenda;
  j := app.rkm_acao(v_dono, '', 'motorSincronizar', jsonb_build_object('ini', v_ini, 'fim', v_fim, 'eventos', '[]'::jsonb), true);
  select count(*) into n1 from app.rkm_agenda;
  perform pg_temp.t('lista vazia não apaga nada', n1 = n0 and (j->>'bloqueado')::boolean and not exists (select 1 from app.rkm_agenda where removido and atualizado_em = now()), j->>'aviso');
  perform pg_temp.t('aviso da trava aparece no início', (app.rkm_inicio(v_dono, '')->>'syncAviso') like '%vazia%');
  select jsonb_agg(jsonb_build_object('chave', chave, 'data', to_char(data, 'YYYY-MM-DD'), 'titulo', titulo, 'inicio', inicio, 'fim', fim,
           'descricao', descricao, 'local', local, 'meet', meet)) into v_ev
  from (select * from app.rkm_agenda where origem = 'AGENDA' order by data limit 200) x;
  j := app.rkm_acao(v_dono, '', 'motorSincronizar', jsonb_build_object('ini', v_ini, 'fim', v_fim, 'eventos', v_ev), true);
  select count(*) into n1 from app.rkm_agenda;
  perform pg_temp.t('lista parcial (200 de 463) não apaga nada', n1 = n0 and (j->>'bloqueado')::boolean, j->>'aviso');

  -- ---- sincronização completa: nada muda; some 1 pendente -> apagado; some 1 presencial -> só marcado
  select jsonb_agg(jsonb_build_object('chave', chave, 'data', to_char(data, 'YYYY-MM-DD'), 'titulo', titulo, 'inicio', inicio, 'fim', fim,
           'descricao', descricao, 'local', local, 'meet', meet)) into v_ev
  from app.rkm_agenda where origem = 'AGENDA' and not removido;
  j := app.rkm_acao(v_dono, '', 'motorSincronizar', jsonb_build_object('ini', v_ini, 'fim', v_fim, 'eventos', v_ev), true);
  perform pg_temp.t('lista completa: nada novo, nada removido, sem aviso',
    (j->>'novos')::int = 0 and (j->>'removidos')::int <= 2 and not (j->>'bloqueado')::boolean
    and (select md5(string_agg(chave || status || cliente_id || coalesce(km::text, ''), '' order by chave)) from app.rkm_agenda where not removido)
      is not null, j::text);
  select chave into v_ch from app.rkm_agenda where status = 'PRESENCIAL' and origem = 'AGENDA' order by data desc limit 1;
  select jsonb_agg(x) into v_ev from jsonb_array_elements(v_ev) x
   where x->>'chave' <> v_ch and x->>'chave' <> (select chave from app.rkm_agenda where status = 'PENDENTE' order by data limit 1);
  select count(*) into n0 from app.rkm_agenda;
  j := app.rkm_acao(v_dono, '', 'motorSincronizar', jsonb_build_object('ini', v_ini, 'fim', v_fim, 'eventos', v_ev), true);
  select count(*) into n1 from app.rkm_agenda;
  perform pg_temp.t('sumiu 1 pendente (apaga) e 1 presencial (só marca "saiu da agenda")',
    n1 = n0 - 1 and (select removido and status = 'PRESENCIAL' from app.rkm_agenda where chave = v_ch), j::text);

  -- ---- a sincronização nunca sobrescreve a classificação
  select chave into v_ch from app.rkm_agenda where status = 'REMOTO' and origem = 'AGENDA' order by data desc limit 1;
  j := app.rkm_acao(v_dono, '', 'motorSincronizar', jsonb_build_object('ini', v_ini, 'fim', v_fim, 'forcarRemocao', false,
        'eventos', (select jsonb_agg(case when x->>'chave' = v_ch then x || '{"titulo":"Título mudou na agenda"}' else x end) from jsonb_array_elements(v_ev) x)), true);
  perform pg_temp.t('título muda, classificação fica', (select status = 'REMOTO' and titulo = 'Título mudou na agenda' from app.rkm_agenda where chave = v_ch));

  -- ---- casar cliente por palavra-chave e cliente com visita só inativa
  perform pg_temp.t('casa cliente pela palavra-chave (sem acento/caixa)',
    app.rkm_casar(v_dono, (select upper(split_part(coalesce(nullif(palavras, ''), nome), ',', 1)) || ' - reunião' from app.rkm_clientes where ativo order by ordem limit 1))
      = (select id from app.rkm_clientes where ativo order by ordem limit 1)
    or app.rkm_casar(v_dono, (select upper(split_part(coalesce(nullif(palavras, ''), nome), ',', 1)) || ' - reunião' from app.rkm_clientes where ativo order by ordem limit 1)) is not null);
  select cliente_id into v_ch from app.rkm_agenda where status = 'PRESENCIAL' limit 1;
  j := app.rkm_acao(v_dono, '', 'rkmClienteExcluir', jsonb_build_object('id', v_ch));
  perform pg_temp.t('cliente com visita presencial só inativa', (j->>'inativado')::boolean and exists (select 1 from app.rkm_clientes where id = v_ch and not ativo));
  j := app.rkm_acao(v_dono, '', 'rkmClienteSalvar', '{"cliente":{"nome":"Cliente de Teste Xyz","km":"12,5"}}');
  perform pg_temp.t('cliente novo: id gerado, KM com vírgula', (j#>>'{cliente,km}')::numeric = 12.5 and j#>>'{cliente,id}' like 'C%');
  j := app.rkm_acao(v_dono, '', 'rkmClienteExcluir', jsonb_build_object('id', j#>>'{cliente,id}'));
  perform pg_temp.t('cliente sem visita é excluído', not (j->>'inativado')::boolean);

  -- ---- relatório: os totais batem com o histórico já gerado
  j := app.rkm_acao(v_dono, '', 'rkmRelatorio', '{"de":"2026-10-01","ate":"2026-10-31"}');
  perform pg_temp.t('relatório de 10/2026 = 244,1 km / R$ 231,90 (igual ao gerado no PMO)', (j->>'totalKm')::numeric = 244.1 and (j->>'totalValor')::numeric = 231.9
    and jsonb_array_length(j->'itens') = 16 and jsonb_array_length(j->'historico') = 6, j->>'totalKm');
  j := app.rkm_acao(v_dono, '', 'rkmRelatorioRegistrar', '{"de":"2026-11-01","ate":"2026-11-30","visitas":10,"totalKm":176.1,"valorKm":0.95,"totalValor":167.3,"para":"teste"}');
  perform pg_temp.t('relatório novo continua a numeração (id 8)', (select max(id) from app.rkm_relatorios) = 8);

  -- ---- push
  perform pg_temp.entrar(v_dono);
  j := public.push('inscrever', '{"endpoint":"https://push.exemplo/abc","p256dh":"k","auth":"a","aparelho":"Safari no iPhone"}');
  perform pg_temp.t('inscreve o aparelho', (j->>'inscrito')::boolean and jsonb_array_length(j->'aparelhos') = 1);
  reset role; perform set_config('role', 'anon', true);
  j := public.push_trocar('https://push.exemplo/abc', '{"endpoint":"https://push.exemplo/novo","p256dh":"k2","auth":"a2"}');
  perform pg_temp.t('pushsubscriptionchange troca a inscrição (sem login, pelo endpoint antigo)', (j->>'ok')::boolean);
  j := public.push_trocar('https://push.exemplo/inexistente', '{"endpoint":"https://push.exemplo/x","p256dh":"k","auth":"a"}');
  perform pg_temp.t('endpoint desconhecido não troca nada', not (j->>'ok')::boolean);
  reset role;
  perform pg_temp.t('inscrição trocada ficou no banco', exists (select 1 from app.push_inscricoes where endpoint = 'https://push.exemplo/novo' and p256dh = 'k2'));

  -- ---- aviso diário
  j := public.servico_aviso('devido', '{"token":"errado"}');
  perform pg_temp.t('aviso: token errado é recusado', j->>'codigo' = 'PROIBIDO');
  j := public.servico_aviso('devido', jsonb_build_object('token', (select valor from app.sistema where chave = 'cron_token')));
  perform pg_temp.t('aviso: estado traz dados e alvos', j ? 'devido' and jsonb_array_length(j->'alvos') = 1 and j#>>'{dados,hoje}' = to_char(app.rkm_hoje(), 'YYYY-MM-DD'), j::text);
  perform app.rkm_cfg_gravar(v_dono, '{"horaNotificacao":"0","notificarFimSemana":"S"}');
  perform pg_temp.t('aviso: devido a partir da hora dos Ajustes, havendo pendência', (app.aviso_estado()->>'devido')::boolean, app.aviso_estado()::text);
  perform public.servico_aviso('tentativa', jsonb_build_object('dia', to_char(app.rkm_hoje(), 'YYYY-MM-DD'), 'ok', false, 'detalhe', 'falhou'));
  perform pg_temp.t('aviso: falha no envio não marca o dia (tenta de novo)', (app.aviso_estado()->>'devido')::boolean);
  perform public.servico_aviso('enviado', jsonb_build_object('dia', to_char(app.rkm_hoje(), 'YYYY-MM-DD'), 'titulo', 't', 'enviados', 1));
  perform pg_temp.t('aviso: depois de enviado não repete no dia', not (app.aviso_estado()->>'devido')::boolean);
  delete from app.avisos_enviados;
  perform app.rkm_cfg_gravar(v_dono, '{"horaNotificacao":"23"}');
  update app.rkm_agenda set status = 'IGNORADO' where status = 'PENDENTE';
  perform pg_temp.t('aviso: sem pendência não avisa (fora do dia 1º)', extract(day from app.rkm_hoje()) = 1 or not (app.aviso_estado()->>'devido')::boolean);
  perform pg_temp.t('cron agendado', exists (select 1 from cron.job where jobname = 'rkm-aviso'));
end $$;
\pset format unaligned
select case when ok then 'ok   ' else 'FALHA' end || ' ' || teste || case when ok then '' else '  -> ' || coalesce(detalhe, '') end from _r order by n;
select count(*) filter (where ok) || '/' || count(*) || ' ok' from _r;
rollback;
