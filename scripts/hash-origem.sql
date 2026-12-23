-- Conferência: um hash por tabela (mesma consulta na origem e no destino; ver MIGRACAO.md).
select
 (select md5(string_agg(md5(concat_ws('|', chave, data, inicio, fim, titulo, descricao, local, cliente_id, status, coalesce(km::text,'NULO'), obs, origem, removido, meet, to_char(atualizado_em at time zone 'UTC','YYYY-MM-DD HH24:MI:SS.US'))), '' order by chave)) from app.rkm_agenda) agenda,
 (select md5(string_agg(md5(concat_ws('|', id, nome, unidade, km::text, palavras, ativo, obs, ordem, to_char(atualizado_em at time zone 'UTC','YYYY-MM-DD HH24:MI:SS.US'))), '' order by id)) from app.rkm_clientes) clientes,
 (select md5(string_agg(md5(concat_ws('|', id, gerado_em, de, ate, visitas, total_km::text, valor_km::text, total_rs::text, enviado_para)), '' order by id)) from app.rkm_relatorios) relatorios,
 (select md5((valores - 'syncPedido')::text) from app.rkm_config) config_sem_pedido,
 (select count(*) from app.rkm_agenda) n_agenda, (select count(*) from app.rkm_clientes) n_clientes,
 (select count(*) from app.rkm_relatorios) n_relatorios, (select count(*) from app.rkm_config) n_config,
 (select count(distinct usuario_id) from (select usuario_id from app.rkm_agenda union all select usuario_id from app.rkm_clientes union all select usuario_id from app.rkm_config union all select usuario_id from app.rkm_relatorios) x) usuarios,
 (select jsonb_agg(x order by mes) from (select to_char(a.data,'YYYY-MM') mes, count(*) agendas, count(*) filter (where a.status='PRESENCIAL') presenciais,
    sum(case when a.status='PRESENCIAL' then coalesce(a.km,c.km,0) else 0 end) km
    from app.rkm_agenda a left join app.rkm_clientes c on c.usuario_id=a.usuario_id and c.id=a.cliente_id group by 1) x) km_por_mes;
