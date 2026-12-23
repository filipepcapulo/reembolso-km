-- Exporta as 4 tabelas inteiras (somente leitura), uma linha JSON por tabela.
select (select jsonb_agg(to_jsonb(a) order by a.chave) from app.rkm_agenda a) agenda,
       (select jsonb_agg(to_jsonb(c) order by c.ordem, c.id) from app.rkm_clientes c) clientes,
       (select jsonb_agg(to_jsonb(g)) from app.rkm_config g) config,
       (select jsonb_agg(to_jsonb(r) order by r.id) from app.rkm_relatorios r) relatorios;
