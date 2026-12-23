// Reembolso KM — app pessoal (PWA). Abas: Pendentes (classificar presencial, remoto/interno ou ignorar), Agenda do mês,
// Clientes (KM, palavras-chave, sugestões e "não é cliente"), Relatório (PDF) e Ajustes (inclui as notificações).
// Dados e regras ficam no banco (public.rkm); a Google Agenda chega pelo motor (Apps Script).
(() => {
  'use strict';
  const { fmtKm, brl, br, esc, relatorioHtml, relatorioPdf } = window.RKM_REL;
  const $ = (s, r = document) => r.querySelector(s);
  let C = self.RKM_CONFIG || {}, sb = null;

  const ABAS = [['pendentes', 'Pendentes', '📋'], ['agenda', 'Agenda', '🗓️'], ['clientes', 'Clientes', '🏢'], ['relatorio', 'Relatório', '📄'], ['ajustes', 'Ajustes', '⚙️']];
  const STATUS = [['PENDENTE', 'A classificar', '#d97a1f'], ['PRESENCIAL', 'Presencial', '#1f8a44'], ['REMOTO', 'Remoto/Interno', '#2f6fb3'], ['IGNORADO', 'Ignorado', '#87909e']];
  const corStatus = s => (STATUS.find(x => x[0] === s) || [])[2] || '#87909e';
  const rotuloStatus = s => (STATUS.find(x => x[0] === s) || [])[1] || s;
  const OBS_AUTO = ['Ignorado automaticamente', 'Sem cliente cadastrado', 'Não é cliente'];

  // Estado da tela
  const E = {
    sessao: null, ini: null, aba: 'pendentes', erro: '', ocupado: false,
    pend: null, feitos: new Set(), verProximos: false,
    mes: '', filtro: '', agenda: null,
    sug: null, busca: '',
    preset: 'atu', per: null, rel: null, gerando: false,
    push: null, endpoint: '',
    login: { etapa: 'email', email: '', modo: 'codigo', msg: '', ocupado: false },
  };
  let P = null; // popup aberto: { tipo, ...dados, depois }

  // ---------------------------------------------------------------- datas e textos
  const DIA = 864e5;
  const diaNum = iso => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DIA);
  const isoDe = n => new Date(n * DIA).toISOString().slice(0, 10);
  const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  function rotuloDia(iso, hoje) {
    const d = diaNum(iso) - diaNum(hoje);
    const nome = d === 0 ? 'Hoje' : d === -1 ? 'Ontem' : d === 1 ? 'Amanhã' : SEMANA[new Date(iso + 'T12:00:00Z').getUTCDay()];
    return `${nome[0].toUpperCase()}${nome.slice(1)}, ${br(iso).slice(0, 5)}`;
  }
  const nomeMes = mes => `${MESES[+mes.slice(5, 7) - 1]} ${mes.slice(0, 4)}`;
  const textoSync = s => (s ? `Agenda sincronizada em ${br(s.slice(0, 10)).slice(0, 5)} às ${s.slice(11, 16)}` : 'Agenda ainda não sincronizada');
  const erroSync = (erro, ultima) => (erro && erro.slice(0, 19) > (ultima || '') ? erro.slice(20) : '');
  function somarMes(mes, n) {
    const t = +mes.slice(0, 4) * 12 + (+mes.slice(5, 7) - 1) + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  }
  function limitesMes(mes) { return { de: mes + '-01', ate: isoDe(diaNum(somarMes(mes, 1) + '-01') - 1) }; }
  const periodo = (preset, hoje) => limitesMes(preset === 'ant' ? somarMes(hoje.slice(0, 7), -1) : hoje.slice(0, 7));
  const presetPadrao = hoje => (+hoje.slice(8, 10) <= 10 ? 'ant' : 'atu');
  const semKm = cs => cs.filter(c => c.ativo && !c.km).length;
  const nomeCliente = c => (c ? c.nome + (c.unidade ? ' – ' + c.unidade : '') : '');
  const virg = n => String(n).replace('.', ',');
  const agoraBr = () => new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');

  // ---------------------------------------------------------------- banco
  function traduzir(e) {
    const m = String((e && e.message) || e || '');
    if (/failed to fetch|load failed|networkerror/i.test(m)) return 'Sem conexão com a internet. Tente de novo.';
    if (/SEM_PERMISSAO/.test(m)) return 'Este app é de uso pessoal: este login não tem acesso.';
    if (/jwt|token is expired|not authenticated/i.test(m)) return 'Sua sessão expirou. Entre de novo.';
    return m.replace(/^[A-Z_]+:\s*/, '') || 'Não foi possível concluir.';
  }
  async function rpc(fn, acao, req = {}) {
    const { data, error } = await sb.rpc(fn, { p_acao: acao, p_req: req });
    if (error) throw new Error(traduzir(error));
    if (data && data.ok === false) throw new Error(data.erro || 'Não foi possível concluir.');
    return data;
  }
  const rkm = (acao, req) => rpc('rkm', acao, req);

  // ---------------------------------------------------------------- avisos na tela
  function toast(msg, tipo = 'info') {
    const t = document.createElement('div');
    t.className = 'toast ' + tipo; t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), tipo === 'erro' ? 6000 : 3500);
  }
  const falhou = e => toast(traduzir(e), 'erro');

  // ---------------------------------------------------------------- carga
  async function carregarInicio() { E.ini = await rkm('rkmInicio'); if (!E.mes) E.mes = E.ini.hoje.slice(0, 7); }
  async function carregarAba() {
    const a = E.aba;
    if (a === 'pendentes') E.pend = await rkm('rkmPendentes');
    else if (a === 'agenda') { const l = limitesMes(E.mes); E.agenda = await rkm('rkmAgenda', l); }
    else if (a === 'clientes') E.sug = await rkm('rkmSugestoes');
    else if (a === 'relatorio') {
      if (!E.per) { E.preset = presetPadrao(E.ini.hoje); E.per = periodo(E.preset, E.ini.hoje); }
      E.rel = await rkm('rkmRelatorio', E.per);
    } else if (a === 'ajustes') await carregarPush();
  }
  /** Recarrega o cabeçalho e a aba atual (depois de qualquer gravação). */
  async function mudou() {
    try { await Promise.all([carregarInicio(), carregarAba()]); E.erro = ''; } catch (e) { E.erro = traduzir(e); }
    render();
  }
  async function irPara(aba) {
    if (!ABAS.some(a => a[0] === aba)) aba = 'pendentes';
    E.aba = aba; E.feitos = new Set();
    if (location.hash !== '#/' + aba) history.replaceState(null, '', '#/' + aba);
    render();
    try { await carregarAba(); E.erro = ''; } catch (e) { E.erro = traduzir(e); }
    render();
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- telas
  const giro = '<div class="carregando"><span class="giro"></span> Carregando…</div>';
  const opcoesCli = (atual, comNovo) => '<option value="">Escolha o cliente…</option>' +
    E.ini.clientes.filter(c => c.ativo || c.id === atual).map(c =>
      `<option value="${esc(c.id)}"${c.id === atual ? ' selected' : ''}>${esc(nomeCliente(c))}${c.km ? ` (${fmtKm(c.km)})` : ' (sem KM)'}</option>`).join('') +
    (comNovo ? '<option value="+novo">+ Cadastrar cliente…</option>' : '');
  const seloKm = c => (c ? `<span class="selo ${c.km ? 'ok' : 'alerta'}">${c.km ? fmtKm(c.km) : 'sem KM'}</span>` : '');

  function cabecalhoVisita(v, comDia) {
    const hora = v.inicio ? v.inicio + (v.fim ? ' – ' + v.fim : '') : 'Dia inteiro';
    return `<strong class="rkm-titulo">${esc(v.titulo || '(sem título)')}</strong>` +
      `<small class="ajuda">${comDia ? rotuloDia(v.data, E.ini.hoje) + ' · ' : ''}${hora}${v.local ? ' · ' + esc(v.local) : ''}</small>` +
      (v.descricao ? `<small class="ajuda desc">${esc(v.descricao)}</small>` : '') +
      (v.meet ? `<a class="link" href="${esc(v.meet)}" target="_blank" rel="noopener noreferrer">🎥 Google Meet</a>` : '');
  }

  function telaPendentes() {
    if (!E.pend) return giro;
    const ate = E.pend.ateHoje.filter(v => !E.feitos.has(v.chave)), prox = E.pend.proximos.filter(v => !E.feitos.has(v.chave));
    let dia = '';
    return `<section class="indicadores">
        <div class="indicador"><small>A classificar</small><strong style="color:${ate.length ? '#d97a1f' : '#1f8a44'}">${ate.length}</strong></div>
        <div class="indicador"><small>Próximos dias</small><strong>${prox.length}</strong></div>
      </section>` +
      (!ate.length ? `<div class="vazio"><p><strong>✅ Tudo classificado!</strong></p><p class="ajuda">Nenhuma agenda aguardando. Quando quiser, gere o relatório do período.</p>
        <button class="botao" data-a="aba" data-aba="relatorio">Ir para o relatório</button></div>` : '') +
      '<div class="lista">' + ate.map(v => {
        const cab = v.data !== dia ? (dia = v.data) : '';
        const c = E.ini.clientes.find(x => x.id === v.clienteId);
        return (cab ? `<h2 class="secao dia">${rotuloDia(cab, E.ini.hoje)}</h2>` : '') +
          `<article class="cartao" data-chave="${esc(v.chave)}">${cabecalhoVisita(v)}
            <div class="linha-cli"><select aria-label="Cliente da visita" data-m="cliPendente">${opcoesCli(v.clienteId, true)}</select>${seloKm(c)}</div>
            <div class="acoes">
              <button class="botao primario" data-a="classificar" data-st="PRESENCIAL">🚗 Presencial</button>
              <button class="botao" data-a="classificar" data-st="REMOTO">💻 Remoto/Interno</button>
              <button class="botao fantasma" data-a="classificar" data-st="IGNORADO">Ignorar</button>
              <button class="botao fantasma" data-a="detalhe">Detalhes…</button>
            </div></article>`;
      }).join('') + '</div>' +
      (prox.length ? `<section><button class="link secao" data-a="proximos" aria-expanded="${E.verProximos}">Próximos dias (${prox.length}) ${E.verProximos ? '▾' : '▸'}</button>` +
        (E.verProximos ? '<div class="lista">' + prox.map(v => `<article class="cartao" data-chave="${esc(v.chave)}">${cabecalhoVisita(v, true)}
          <div class="acoes"><button class="botao" data-a="detalhe">Classificar</button></div></article>`).join('') + '</div>' : '') + '</section>' : '');
  }

  function telaAgenda() {
    const itens = E.agenda ? E.agenda.itens : [];
    const lista = E.filtro ? itens.filter(i => i.status === E.filtro) : itens;
    const totalKm = itens.filter(i => i.status === 'PRESENCIAL').reduce((s, i) => s + i.km, 0);
    return `<div class="barra">
        <button class="botao" data-a="mes" data-n="-1" aria-label="Mês anterior">‹</button>
        <strong class="mes">${nomeMes(E.mes)}</strong>
        <button class="botao" data-a="mes" data-n="1" aria-label="Próximo mês">›</button>
        <span class="ajuda cresce">${fmtKm(totalKm)} presenciais</span>
        <button class="botao primario" data-a="manual">+ Visita manual</button>
      </div>
      <div class="chips"><button class="chip${E.filtro === '' ? ' sel' : ''}" data-a="filtro" data-st="">Todas (${itens.length})</button>` +
      STATUS.map(s => `<button class="chip${E.filtro === s[0] ? ' sel' : ''}" data-a="filtro" data-st="${s[0]}">${s[1]} (${itens.filter(i => i.status === s[0]).length})</button>`).join('') + '</div>' +
      (!E.agenda ? giro : !lista.length ? `<p class="vazio">Nenhuma agenda ${E.filtro ? 'nesta situação ' : ''}neste mês.</p>` : '') +
      '<div class="lista">' + lista.map(i => `<button class="cartao linha" data-a="abrirVisita" data-chave="${esc(i.chave)}">
          <span class="data">${br(i.data).slice(0, 5)}<small>${i.inicio}</small></span>
          <span class="meio"><strong>${esc(i.titulo)}</strong><small class="ajuda">${esc([nomeCliente(i.cliente ? { nome: i.cliente, unidade: i.unidade } : null),
            i.origem === 'MANUAL' ? 'visita manual' : '', i.removido ? 'saiu da agenda' : '', i.obs].filter(Boolean).join(' · '))}</small></span>
          <span class="fim"><span class="selo" style="background:${corStatus(i.status)}22;color:${corStatus(i.status)}">${rotuloStatus(i.status)}</span>
            ${i.status === 'PRESENCIAL' ? `<small>${fmtKm(i.km)}${i.valor ? ' · ' + brl(i.valor) : ''}</small>` : ''}</span>
        </button>`).join('') + '</div>';
  }

  function telaClientes() {
    const s = E.sug;
    return `<div class="barra"><input type="search" class="cresce" placeholder="Buscar cliente…" value="${esc(E.busca)}" data-m="busca" aria-label="Buscar cliente">
        <button class="botao primario" data-a="novoCliente">+ Cliente</button></div>
      <div class="lista" id="lista-clientes">` +
      E.ini.clientes.map(c => `<button class="cartao linha${c.ativo ? '' : ' inativo'}" data-a="editarCliente" data-id="${esc(c.id)}" data-busca="${esc((c.nome + ' ' + c.unidade + ' ' + c.palavras).toLowerCase())}">
          <span class="meio"><strong>${esc(nomeCliente(c))}</strong><small class="ajuda">${c.palavras ? 'Palavras-chave: ' + esc(c.palavras) : 'Sem palavras-chave (casa pelo nome)'}${c.ativo ? '' : ' · inativo'}</small></span>
          <span class="fim">${seloKm(c)}</span></button>`).join('') +
      (!E.ini.clientes.length ? '<p class="vazio">Nenhum cliente.</p>' : '') + '</div>' +
      (s && s.sugestoes.length ? `<section><h2 class="secao">Agendas sem cliente cadastrado</h2>
        <p class="ajuda">Títulos "Nome - assunto" que não casaram com nenhum cliente. Cadastre (as agendas voltam para Pendentes) ou marque como não cliente.</p>
        <div class="lista">` + s.sugestoes.map(x => `<div class="cartao linha"><span class="meio"><strong>${esc(x.nome)}</strong><small class="ajuda">${x.qtd} agenda(s)</small></span>
          <span class="acoes"><button class="botao primario" data-a="cadastrarSugestao" data-nome="${esc(x.nome)}">Cadastrar</button>
          <button class="botao" data-a="naoCliente" data-nome="${esc(x.nome)}">Não é cliente</button></span></div>`).join('') + '</div></section>' : '') +
      (s && s.naoClientes.length ? '<section><h2 class="secao">Marcados como não cliente</h2><div class="chips">' +
        s.naoClientes.map(n => `<span class="chip">${esc(n)} <button class="link" data-a="desfazerNao" data-nome="${esc(n)}">desfazer</button></span>`).join('') + '</div></section>' : '');
  }

  function telaRelatorio() {
    const r = E.rel, per = E.per || { de: '', ate: '' };
    return `<div class="chips">` + [['ant', 'Mês anterior'], ['atu', 'Mês atual'], ['per', 'Período']].map(([k, t]) =>
        `<button class="chip${E.preset === k ? ' sel' : ''}" data-a="preset" data-p="${k}">${t}</button>`).join('') + `</div>
      <div class="barra"><input type="date" aria-label="De" value="${per.de}" data-m="perDe"><span class="ajuda">até</span>
        <input type="date" aria-label="Até" value="${per.ate}" data-m="perAte"></div>` +
      (!r ? giro : `<section class="indicadores">
          <div class="indicador"><small>Visitas</small><strong>${r.itens.length}</strong></div>
          <div class="indicador"><small>KM</small><strong>${fmtKm(r.totalKm)}</strong></div>
          <div class="indicador"><small>Reembolso</small><strong style="color:#1f8a44">${brl(r.totalValor)}</strong></div>
        </section>` +
        (!r.valorKm ? '<p class="ajuda">⚠ Valor por KM não definido — o PDF sai só com KM. <button class="link" data-a="aba" data-aba="ajustes">Definir</button></p>' : '') +
        (r.pendentes > 0 ? `<p class="ajuda">⚠ <b>${r.pendentes}</b> agenda(s) do período ainda sem classificação. <button class="link" data-a="aba" data-aba="pendentes">Classificar</button></p>`
          : '<p class="ajuda">✅ Todas as agendas do período estão classificadas.</p>') +
        `<div class="acoes"><button class="botao primario" data-a="gerarPdf"${E.gerando ? ' disabled' : ''}>${E.gerando ? '<span class="giro"></span> Gerando…' : 'Gerar PDF'}</button>
          <button class="botao" data-a="verImpressao">Versão para impressão</button></div>` +
        (r.itens.length ? '<h2 class="secao">Visitas presenciais</h2><div class="lista">' + r.itens.map(i => `<div class="cartao linha">
            <span class="data">${br(i.data).slice(0, 5)}</span>
            <span class="meio"><strong>${esc(nomeCliente({ nome: i.cliente, unidade: i.unidade }))}</strong><small class="ajuda">${esc(i.titulo)}</small></span>
            <span class="fim"><b>${fmtKm(i.km)}</b>${r.valorKm ? `<small>${brl(i.valor)}</small>` : ''}</span></div>`).join('') + '</div>' : '') +
        (r.historico.length ? '<h2 class="secao">Gerados anteriormente</h2><div class="lista">' + r.historico.map(h => `<div class="cartao linha">
            <span class="meio"><strong>${br(h.de)} a ${br(h.ate)}</strong><small class="ajuda">${br(h.geradoEm.slice(0, 10))} ${h.geradoEm.slice(11)}${h.para ? ' · ' + esc(h.para) : ''}</small></span>
            <span class="fim"><b>${fmtKm(h.totalKm)}</b><small>${brl(h.totalRS)}</small></span></div>`).join('') + '</div>' : ''));
  }

  const campo = (rot, nome, valor, extra = '', ajuda = '') =>
    `<label class="campo"><span>${rot}</span><input name="${nome}" value="${esc(valor ?? '')}" ${extra}>${ajuda ? `<small class="ajuda">${ajuda}</small>` : ''}</label>`;
  const selecao = (rot, nome, valor, ops) =>
    `<label class="campo"><span>${rot}</span><select name="${nome}">${ops.map(([v, t]) => `<option value="${v}"${String(valor) === String(v) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const SN = [['N', 'Não'], ['S', 'Sim']];

  function blocoPush() {
    const p = E.push;
    if (!pushSuportado()) {
      return ehIos() && !instalado()
        ? '<p class="aviso">No iPhone as notificações só funcionam com o app instalado: no Safari toque em <b>Compartilhar</b> (quadrado com seta) › <b>Adicionar à Tela de Início</b>, abra o app pelo ícone e volte aqui para ativar.</p>'
        : '<p class="aviso">Este navegador não aceita notificações.</p>';
    }
    if (!p) return giro;
    const bloqueado = Notification.permission === 'denied';
    return `<p class="ajuda">${p.inscrito ? '🔔 <b>Ativadas neste aparelho.</b>' : '🔕 Desativadas neste aparelho.'}
        ${bloqueado ? ' As notificações estão bloqueadas nas configurações do aparelho para este app.' : ''}</p>
      <div class="acoes">${p.inscrito
        ? '<button type="button" class="botao primario" data-a="pushTeste">Enviar teste</button><button type="button" class="botao" data-a="pushDesativar">Desativar</button>'
        : '<button type="button" class="botao primario" data-a="pushAtivar">Ativar notificações</button>'}</div>` +
      (p.aparelhos.length ? '<div class="lista">' + p.aparelhos.map(a => `<div class="cartao linha"><span class="meio"><strong>${esc(a.aparelho || 'Aparelho')}${a.este ? ' (este)' : ''}</strong>
          <small class="ajuda">desde ${br(a.criadoEm.slice(0, 10))} · conferido em ${br(a.atualizadoEm.slice(0, 10))} ${a.atualizadoEm.slice(11)}</small></span>
          ${a.este ? '' : `<span class="fim"><button type="button" class="botao fantasma" data-a="pushRemover" data-id="${a.id}">Remover</button></span>`}</div>`).join('') + '</div>' : '') +
      `<p class="ajuda">${p.ultimoAviso ? `Último aviso: ${br(p.ultimoAviso.em.slice(0, 10))} ${p.ultimoAviso.em.slice(11)} — ${esc(p.ultimoAviso.titulo)}.` : 'Nenhum aviso enviado ainda.'}
        ${p.ultimaTentativa && !p.ultimaTentativa.ok ? `<br>⚠ Última tentativa (${br(p.ultimaTentativa.em.slice(0, 10))} ${p.ultimaTentativa.em.slice(11)}) falhou: ${esc(p.ultimaTentativa.detalhe)}` : ''}</p>`;
  }

  function telaAjustes() {
    const a = E.ini.ajustes;
    return `<form class="form" data-f="ajustes">
        <h2 class="secao">Relatório</h2>
        ${campo('Seu nome (sai no PDF)', 'nome', a.nome, 'maxlength="300"')}
        ${campo('Cargo / área', 'cargo', a.cargo, 'maxlength="300"')}
        ${campo('Empresa', 'empresa', a.empresa, 'maxlength="300"')}
        ${campo('Valor por KM (R$)', 'valorKm', virg(a.valorKm || ''), 'inputmode="decimal"')}
        ${campo('E-mail padrão para o relatório', 'emailDestino', a.emailDestino, 'type="email"')}
        <h2 class="secao">Agenda</h2>
        ${campo('Sincronizar a partir de', 'syncInicio', a.syncInicio, 'type="date"', 'Vazio = desde o 1º dia do mês anterior.')}
        ${campo('Palavras que ignoram a agenda', 'ignorarPalavras', a.ignorarPalavras, '', 'Separadas por vírgula (ex.: Particular, Webinar).')}
        ${selecao('Incluir eventos de dia inteiro', 'incluirDiaInteiro', a.incluirDiaInteiro || 'N', SN)}
        <h2 class="secao">Aviso diário</h2>
        ${selecao('Horário do aviso', 'horaNotificacao', a.horaNotificacao || '18', Array.from({ length: 17 }, (_, i) => [i + 6, `${i + 6}h`]))}
        ${selecao('Avisar no fim de semana', 'notificarFimSemana', a.notificarFimSemana || 'N', SN)}
        <p class="ajuda">Nos dias comuns o aviso só sai se houver agenda a classificar; no dia 1º sai sempre, lembrando o relatório do mês anterior.</p>
        <div><button class="botao primario" type="submit">Salvar ajustes</button></div>
      </form>
      <h2 class="secao">Notificações neste aparelho</h2>${blocoPush()}
      <h2 class="secao">Acesso</h2>
      <p class="ajuda">Entrou como <b>${esc(E.ini.email)}</b>. O acesso normal é pelo código enviado ao e-mail; se preferir, defina também uma senha.</p>
      <form class="form" data-f="senha">${campo('Nova senha (mínimo 10 caracteres)', 'senha', '', 'type="password" minlength="10" autocomplete="new-password"')}
        <div class="acoes"><button class="botao" type="submit">Definir senha</button><button class="botao fantasma" type="button" data-a="sair">Sair</button></div></form>
      <p class="ajuda versao">Reembolso KM · versão ${VERSAO}</p>`;
  }

  function telaLogin() {
    const l = E.login;
    return `<main class="login"><img src="icones/icone-192.png" alt="" width="84" height="84"><h1>Reembolso KM</h1>` +
      (l.etapa === 'email' ? `<form class="form" data-f="loginEmail">
          ${campo('E-mail', 'email', l.email, 'type="email" required autocomplete="email" inputmode="email"')}
          ${l.modo === 'senha' ? campo('Senha', 'senha', '', 'type="password" required autocomplete="current-password"') : ''}
          <button class="botao primario" type="submit"${l.ocupado ? ' disabled' : ''}>${l.modo === 'senha' ? 'Entrar' : 'Enviar código por e-mail'}</button>
          <button class="link" type="button" data-a="loginModo">${l.modo === 'senha' ? 'Entrar com código por e-mail' : 'Entrar com senha'}</button>
        </form>` : `<form class="form" data-f="loginCodigo">
          <p class="ajuda">Enviamos um e-mail para <b>${esc(l.email)}</b>. Ele vale por 1 hora.</p>
          <p class="ajuda">Se vier um <b>link</b> em vez do código de 6 dígitos: abra o link, vá em Ajustes, defina uma senha e depois entre aqui com e-mail e senha.</p>
          ${campo('Código', 'codigo', '', 'required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" class="codigo"')}
          <button class="botao primario" type="submit"${l.ocupado ? ' disabled' : ''}>Entrar</button>
          <button class="link" type="button" data-a="loginVoltar">Usar outro e-mail / pedir novo código</button>
        </form>`) +
      (l.msg ? `<p class="msg-erro">${esc(l.msg)}</p>` : '') + '<p class="ajuda">App de uso pessoal.</p></main>';
  }

  function render() {
    const app = $('#app');
    if (!C.url) { app.innerHTML = '<main class="login"><h1>Reembolso KM</h1><p class="aviso">A base ainda não foi configurada (config.js).</p></main>'; return; }
    if (!E.sessao) { app.innerHTML = telaLogin(); return; }
    if (!E.ini) { app.innerHTML = `<main class="pagina"><header class="topo"><div><h1>Reembolso KM</h1></div></header>${E.erro ? `<p class="msg-erro">${esc(E.erro)}</p><button class="botao" data-a="recarregar">Tentar de novo</button> <button class="botao fantasma" data-a="sair">Sair</button>` : giro}</main>`; return; }
    const ini = E.ini, falha = erroSync(ini.syncErro, ini.ultimaSync);
    const corpo = { pendentes: telaPendentes, agenda: telaAgenda, clientes: telaClientes, relatorio: telaRelatorio, ajustes: telaAjustes }[E.aba]();
    app.innerHTML = `<main class="pagina">
      <header class="topo"><div><h1>Reembolso KM</h1>
        <p class="ajuda">${textoSync(ini.ultimaSync)}${ini.syncPedido > ini.ultimaSync ? ' · sincronização pedida, atualiza em até 5 min' : ''}</p>
        ${falha ? `<p class="msg-erro">Última sincronização falhou: ${esc(falha)}</p>` : ''}
        ${ini.syncAviso ? `<p class="msg-erro">⚠ ${esc(ini.syncAviso.slice(20))}</p>` : ''}</div>
        <button class="botao" data-a="sincronizar">Sincronizar</button></header>
      <nav class="abas" role="tablist">${ABAS.map(([id, rot, ic]) => `<button role="tab" aria-selected="${E.aba === id}" class="${E.aba === id ? 'ativo' : ''}" data-a="aba" data-aba="${id}">
        <span class="ic" aria-hidden="true">${ic}</span><span>${rot}${id === 'pendentes' && ini.pendentes > 0 ? ` <b class="conta">${ini.pendentes}</b>` : ''}</span></button>`).join('')}</nav>
      ${semKm(ini.clientes) > 0 && E.aba !== 'clientes' ? `<p class="ajuda">⚠ ${semKm(ini.clientes)} cliente(s) sem KM cadastrado. <button class="link" data-a="aba" data-aba="clientes">Completar</button></p>` : ''}
      ${E.erro ? `<p class="msg-erro">${esc(E.erro)}</p>` : ''}
      <div class="conteudo">${corpo}</div></main>`;
    if (E.aba === 'clientes' && E.busca) filtrarClientes();
  }

  function filtrarClientes() {
    const t = E.busca.trim().toLowerCase();
    document.querySelectorAll('#lista-clientes [data-busca]').forEach(el => { el.hidden = !!t && !el.dataset.busca.includes(t); });
  }

  // ---------------------------------------------------------------- popups
  function abrirPopup(titulo, corpo, rodape, dados) {
    P = dados || {};
    $('#popup').innerHTML = `<div class="fundo" data-a="fecharPopup"></div><section class="janela" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <header><h2>${esc(titulo)}</h2><button class="link" data-a="fecharPopup" aria-label="Fechar">✕</button></header>
      <div class="corpo">${corpo}</div><footer>${rodape}</footer></section>`;
    document.body.classList.add('com-popup');
  }
  function fecharPopup() { P = null; $('#popup').innerHTML = ''; document.body.classList.remove('com-popup'); }

  function popupVisita(v) {
    const c = E.ini.clientes.find(x => x.id === v.clienteId);
    abrirPopup('Classificar agenda', `${cabecalhoVisita(v, true)}
      <p class="ajuda">Situação atual: <b style="color:${corStatus(v.status)}">${rotuloStatus(v.status)}</b>${v.removido ? ' · saiu da Google Agenda' : ''}</p>
      <form class="form" data-f="nada">
        <label class="campo"><span>Cliente</span><select name="clienteId">${opcoesCli(v.clienteId, false)}</select></label>
        ${campo('KM desta visita (presencial)', 'km', v.kmManual != null ? virg(v.kmManual) : '', `inputmode="decimal" placeholder="${c ? virg(c.km) + ' (do cliente)' : ''}"`, 'Vazio = KM do cadastro do cliente.')}
        <label class="campo"><span>Observação</span><textarea name="obs" maxlength="300" rows="2">${esc(OBS_AUTO.includes(v.obs) ? '' : v.obs)}</textarea></label>
      </form>`,
      (v.origem === 'MANUAL' ? '<button class="botao perigo" data-a="excluirManual">Excluir visita</button>' : '') +
      '<button class="botao fantasma" data-a="salvarVisita" data-st="IGNORADO">Ignorar</button><button class="botao" data-a="salvarVisita" data-st="REMOTO">Remoto/Interno</button>' +
      '<button class="botao primario" data-a="salvarVisita" data-st="PRESENCIAL">Presencial</button>', { tipo: 'visita', v });
  }

  function popupManual() {
    abrirPopup('Visita manual', `<p class="ajuda">Para uma visita presencial que não está na Google Agenda.</p>
      <form class="form" data-f="manual">
        ${campo('Data', 'data', E.ini.hoje, 'type="date" required')}
        <div class="grade-2">${campo('Início', 'inicio', '', 'type="time"')}${campo('Fim', 'fim', '', 'type="time"')}</div>
        <label class="campo"><span>Cliente</span><select name="clienteId" required>${opcoesCli('', false)}</select></label>
        ${campo('Título', 'titulo', '', 'maxlength="200" placeholder="Visita ao cliente"')}
        ${campo('KM', 'km', '', 'inputmode="decimal" placeholder="do cadastro do cliente"')}
        <label class="campo"><span>Observação</span><textarea name="obs" maxlength="300" rows="2"></textarea></label>
      </form>`, '<button class="botao" data-a="fecharPopup">Cancelar</button><button class="botao primario" data-a="salvarManual">Adicionar</button>', { tipo: 'manual' });
  }

  function popupCliente(c, depois) {
    c = c || {};
    abrirPopup(c.id ? 'Cliente' : 'Novo cliente', `<form class="form" data-f="cliente">
        ${campo('Nome', 'nome', c.nome || '', 'required maxlength="80"')}
        ${campo('Unidade', 'unidade', c.unidade || '', 'maxlength="80"', 'Ex.: Dourados (quando o cliente tem mais de um endereço).')}
        ${campo('KM (ida e volta)', 'km', c.km ? virg(c.km) : '', 'inputmode="decimal"')}
        ${campo('Palavras-chave', 'palavras', c.palavras || '', 'maxlength="300"', 'Separadas por vírgula. A agenda com uma delas no título ou local casa com este cliente (vazio = pelo nome).')}
        <label class="campo"><span>Observação</span><textarea name="obs" maxlength="300" rows="2">${esc(c.obs || '')}</textarea></label>
        ${c.id ? `<label class="check"><input type="checkbox" name="ativo"${c.ativo !== false ? ' checked' : ''}> Ativo</label>` : ''}
      </form>`,
      (c.id ? '<button class="botao perigo" data-a="excluirCliente">Excluir</button>' : '') +
      '<button class="botao" data-a="fecharPopup">Cancelar</button><button class="botao primario" data-a="salvarCliente">Salvar</button>', { tipo: 'cliente', c, depois });
  }

  function popupPdf(r, arquivo) {
    const url = URL.createObjectURL(arquivo);
    const compartilha = !!(navigator.canShare && navigator.canShare({ files: [arquivo] }));
    abrirPopup('Relatório pronto', `<p><b>${br(r.de)} a ${br(r.ate)}</b></p>
      <section class="indicadores"><div class="indicador"><small>Visitas</small><strong>${r.itens.length}</strong></div>
        <div class="indicador"><small>KM</small><strong>${fmtKm(r.totalKm)}</strong></div>
        <div class="indicador"><small>Reembolso</small><strong style="color:#1f8a44">${brl(r.totalValor)}</strong></div></section>
      <p class="ajuda">${compartilha ? 'Toque em <b>Compartilhar</b> para enviar por e-mail, WhatsApp ou salvar em Arquivos.' : 'Baixe o PDF ou abra para conferir.'} O relatório já entrou no histórico.</p>
      <div class="acoes coluna">
        ${compartilha ? '<button class="botao primario" data-a="compartilharPdf">Compartilhar PDF</button>' : ''}
        <a class="botao${compartilha ? '' : ' primario'}" href="${url}" download="${esc(arquivo.name)}">Baixar PDF</a>
        <a class="botao" href="${url}" target="_blank" rel="noopener">Abrir PDF</a>
        <button class="botao fantasma" data-a="verImpressaoDoPdf">Versão para impressão</button>
      </div>`, '<button class="botao" data-a="fecharPopup">Fechar</button>', { tipo: 'pdf', r, arquivo, url });
  }

  /** Relatório dentro do próprio app, pronto para o "Imprimir" do sistema (no iPhone: Compartilhar › Imprimir). */
  function abrirImpressao(r) {
    $('#impressao').innerHTML = `<div class="imp-barra"><button class="botao" data-a="fecharImpressao">‹ Voltar</button>
      <button class="botao primario" data-a="imprimir">Imprimir / Salvar PDF</button></div>${relatorioHtml(r, E.ini.email, agoraBr())}`;
    document.body.classList.add('imprimindo');
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- push
  const pushSuportado = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const ehIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalado = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  function bytes(b64u) {
    const b = (b64u + '='.repeat((4 - (b64u.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(b), c => c.charCodeAt(0));
  }
  function mesmaChave(atual, nova) {
    if (!atual) return false;
    const a = new Uint8Array(atual);
    return a.length === nova.length && a.every((x, i) => x === nova[i]);
  }
  function nomeAparelho(ua = navigator.userAgent) {
    const so = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'aparelho';
    const nav = /edg\//i.test(ua) ? 'Edge' : /firefox|fxios/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Navegador';
    return `${nav} no ${so}`;
  }
  async function guardarEndpoint(ep) {
    if (ep) localStorage.setItem('rkm_endpoint', ep); else localStorage.removeItem('rkm_endpoint');
    try { const c = await caches.open('rkm-estado'); if (ep) await c.put('endpoint', new Response(ep)); else await c.delete('endpoint'); } catch (e) { /* sem cache */ }
  }
  async function inscricaoAtual() {
    if (!pushSuportado()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }
  /** Inscreve (ou reinscreve) este aparelho e grava no banco. pedir = pode abrir o pedido de permissão (só em toque). */
  async function inscrever(pedir) {
    if (!pushSuportado()) throw new Error('Este navegador não aceita notificações.');
    if (!C.vapid) throw new Error('As notificações ainda não foram configuradas (chave VAPID).');
    if (pedir) {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('As notificações estão bloqueadas para o app. Libere em Ajustes do aparelho › Notificações › Reembolso KM.');
    } else if (Notification.permission !== 'granted') return null;
    const reg = await navigator.serviceWorker.ready, chave = bytes(C.vapid);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !mesmaChave(sub.options && sub.options.applicationServerKey, chave)) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
    const j = sub.toJSON();
    const r = await rpc('push', 'inscrever', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, aparelho: nomeAparelho(), antigo: localStorage.getItem('rkm_endpoint') || '' });
    localStorage.setItem('rkm_push', '1');
    await guardarEndpoint(j.endpoint);
    E.endpoint = j.endpoint;
    return r;
  }
  async function carregarPush() {
    if (!pushSuportado()) { E.push = null; return; }
    const sub = await inscricaoAtual();
    E.endpoint = sub ? sub.endpoint : '';
    E.push = await rpc('push', 'meu', { endpoint: E.endpoint });
  }
  /** A cada abertura: se este aparelho estava ativado, confere a inscrição (o iOS às vezes a descarta) e regrava. */
  function conferirPush() {
    if (localStorage.getItem('rkm_push') !== '1' || !pushSuportado()) return;
    inscrever(false).catch(() => null);
  }
  async function pushTeste() {
    const { data } = await sb.auth.getSession();
    const resp = await fetch(C.url + '/functions/v1/avisos', {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: C.anon, Authorization: 'Bearer ' + data.session.access_token },
      body: JSON.stringify({ modo: 'teste', endpoint: E.endpoint }),
    });
    const r = await resp.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.erro || 'Não foi possível enviar o teste.');
    if (r.vencidos && r.vencidos.length) throw new Error('A inscrição deste aparelho venceu. Toque em Ativar de novo.');
    if (!r.enviados) throw new Error('O serviço de notificações do aparelho recusou o envio' + (r.erros && r.erros[0] ? ` (${r.erros[0]})` : '') + '.');
  }

  // ---------------------------------------------------------------- ações (cliques)
  const cartaoDe = el => el.closest('[data-chave]');
  const visitaDe = chave => [...(E.pend ? E.pend.ateHoje.concat(E.pend.proximos) : []), ...(E.agenda ? E.agenda.itens : [])].find(v => v.chave === chave);
  const dadosForm = sel => Object.fromEntries(new FormData($(sel)).entries());

  async function classificar(chave, status, clienteId) {
    if (status === 'PRESENCIAL' && !clienteId) { toast('Escolha o cliente da visita.', 'erro'); return; }
    const k = E.ini.clientes.find(x => x.id === clienteId);
    if (status === 'PRESENCIAL' && k && !k.km) {
      toast(`Informe o KM de ${k.nome} para continuar.`);
      popupCliente(k, nc => { if (nc.km) classificar(chave, status, nc.id); });
      return;
    }
    E.feitos.add(chave); render(); // resposta imediata; volta se o banco recusar
    try {
      await rkm('rkmClassificar', { chave, status, clienteId });
      toast(status === 'PRESENCIAL' ? 'Marcado como presencial' : status === 'REMOTO' ? 'Marcado como remoto/interno' : 'Ignorado', 'ok');
      await carregarInicio(); render();
    } catch (e) { E.feitos.delete(chave); render(); falhou(e); }
  }

  const acoes = {
    aba: el => irPara(el.dataset.aba),
    recarregar: () => iniciarDados(),
    async sincronizar(el) {
      el.disabled = true;
      try { await rkm('rkmSincronizar'); toast('Pedido enviado: a agenda atualiza em até 5 minutos.', 'ok'); await mudou(); } catch (e) { falhou(e); el.disabled = false; }
    },
    classificar: el => { const c = cartaoDe(el); classificar(c.dataset.chave, el.dataset.st, $('select', c).value); },
    detalhe: el => { const v = visitaDe(cartaoDe(el).dataset.chave); if (v) popupVisita(v); },
    abrirVisita: el => { const v = visitaDe(el.dataset.chave); if (v) popupVisita(v); },
    proximos: () => { E.verProximos = !E.verProximos; render(); },
    mes: el => { E.mes = somarMes(E.mes, +el.dataset.n); E.agenda = null; irPara('agenda'); },
    filtro: el => { E.filtro = el.dataset.st; render(); },
    manual: () => popupManual(),
    fecharPopup: () => { if (P && P.url) URL.revokeObjectURL(P.url); fecharPopup(); },
    async salvarVisita(el) {
      const f = dadosForm('#popup form'), status = el.dataset.st, v = P.v;
      if (status === 'PRESENCIAL' && !f.clienteId) { toast('Escolha o cliente da visita.', 'erro'); return; }
      el.disabled = true;
      try {
        await rkm('rkmClassificar', { chave: v.chave, status, clienteId: f.clienteId, ...(status === 'PRESENCIAL' && f.km ? { km: f.km } : {}), obs: f.obs });
        toast(`Salvo como ${rotuloStatus(status).toLowerCase()}`, 'ok'); fecharPopup(); await mudou();
      } catch (e) { falhou(e); el.disabled = false; }
    },
    async excluirManual(el) {
      if (!confirm('Excluir esta visita manual?')) return;
      el.disabled = true;
      try { await rkm('rkmManualExcluir', { chave: P.v.chave }); toast('Visita excluída', 'ok'); fecharPopup(); await mudou(); } catch (e) { falhou(e); el.disabled = false; }
    },
    async salvarManual(el) {
      const form = $('#popup form'); if (!form.reportValidity()) return;
      el.disabled = true;
      try { await rkm('rkmManualSalvar', { visita: dadosForm('#popup form') }); toast('Visita manual adicionada como presencial', 'ok'); fecharPopup(); await mudou(); }
      catch (e) { falhou(e); el.disabled = false; }
    },
    novoCliente: () => popupCliente({}),
    editarCliente: el => popupCliente(E.ini.clientes.find(c => c.id === el.dataset.id)),
    cadastrarSugestao: el => popupCliente({ nome: el.dataset.nome, palavras: el.dataset.nome }),
    async salvarCliente(el) {
      const form = $('#popup form'); if (!form.reportValidity()) return;
      const f = dadosForm('#popup form'), c = P.c, depois = P.depois;
      el.disabled = true;
      try {
        const r = await rkm('rkmClienteSalvar', { cliente: { ...(c.id ? { id: c.id } : {}), nome: f.nome, unidade: f.unidade, km: f.km, palavras: f.palavras, obs: f.obs, ativo: c.id ? f.ativo === 'on' : true } });
        toast(r.trazidos ? `Cliente salvo · ${r.trazidos} agenda(s) voltaram para Pendentes` : 'Cliente salvo', 'ok');
        fecharPopup(); await mudou();
        if (depois) depois(r.cliente);
      } catch (e) { falhou(e); el.disabled = false; }
    },
    async excluirCliente(el) {
      if (!confirm(`Excluir ${P.c.nome}?`)) return;
      el.disabled = true;
      try {
        const r = await rkm('rkmClienteExcluir', { id: P.c.id });
        toast(r.inativado ? 'Cliente tem visitas presenciais: foi só inativado' : 'Cliente excluído', 'ok'); fecharPopup(); await mudou();
      } catch (e) { falhou(e); el.disabled = false; }
    },
    async naoCliente(el) {
      try { const r = await rkm('rkmNaoCliente', { nome: el.dataset.nome }); toast(`"${el.dataset.nome}" marcado como não cliente (${r.ignorados} agenda(s) ignorada(s))`, 'ok'); await mudou(); } catch (e) { falhou(e); }
    },
    async desfazerNao(el) {
      try { await rkm('rkmDesfazerNaoCliente', { nome: el.dataset.nome }); toast(`"${el.dataset.nome}" voltou para as sugestões`, 'ok'); await mudou(); } catch (e) { falhou(e); }
    },
    preset(el) { E.preset = el.dataset.p; if (E.preset !== 'per') { E.per = periodo(E.preset, E.ini.hoje); E.rel = null; irPara('relatorio'); } else render(); },
    async gerarPdf() {
      E.gerando = true; render();
      try {
        const r = await rkm('rkmRelatorioDados', E.per);
        const arquivo = await relatorioPdf(r, E.ini.email, agoraBr());
        await rkm('rkmRelatorioRegistrar', { de: r.de, ate: r.ate, visitas: r.itens.length, totalKm: r.totalKm, valorKm: r.valorKm, totalValor: r.totalValor, para: 'app Reembolso KM' });
        E.gerando = false; E.rel = await rkm('rkmRelatorio', E.per); render();
        popupPdf(r, arquivo);
      } catch (e) { E.gerando = false; render(); falhou(e); }
    },
    async compartilharPdf() {
      try { await navigator.share({ files: [P.arquivo], title: 'Reembolso KM' }); } catch (e) { if (e && e.name !== 'AbortError') falhou(e); }
    },
    async verImpressao() { try { abrirImpressao(await rkm('rkmRelatorioDados', E.per)); } catch (e) { falhou(e); } },
    verImpressaoDoPdf() { const r = P.r; acoes.fecharPopup(); abrirImpressao(r); },
    imprimir: () => window.print(),
    fecharImpressao: () => { document.body.classList.remove('imprimindo'); $('#impressao').innerHTML = ''; },
    async pushAtivar(el) {
      el.disabled = true;
      try { await inscrever(true); toast('Notificações ativadas neste aparelho', 'ok'); } catch (e) { falhou(e); }
      await carregarPush().catch(() => null); render();
    },
    async pushDesativar() {
      try {
        const sub = await inscricaoAtual();
        if (sub) { await rpc('push', 'cancelar', { endpoint: sub.endpoint }); await sub.unsubscribe().catch(() => false); }
        localStorage.removeItem('rkm_push'); await guardarEndpoint('');
        toast('Notificações desativadas neste aparelho', 'ok');
      } catch (e) { falhou(e); }
      await carregarPush().catch(() => null); render();
    },
    async pushRemover(el) { try { await rpc('push', 'cancelar', { id: el.dataset.id }); await carregarPush(); render(); } catch (e) { falhou(e); } },
    async pushTeste(el) {
      el.disabled = true;
      try { await pushTeste(); toast('Teste enviado: a notificação chega em instantes.', 'ok'); } catch (e) { falhou(e); }
      el.disabled = false;
    },
    async sair() { if (!confirm('Sair do app neste aparelho?')) return; await sb.auth.signOut().catch(() => null); },
    loginModo: () => { E.login.modo = E.login.modo === 'senha' ? 'codigo' : 'senha'; E.login.msg = ''; render(); },
    loginVoltar: () => { E.login.etapa = 'email'; E.login.msg = ''; render(); },
  };

  // ---------------------------------------------------------------- formulários (envio) e campos (mudança)
  const formularios = {
    nada: () => null,
    async ajustes(f) {
      try { E.ini = await rkm('rkmAjustes', { ajustes: f }); toast('Ajustes salvos', 'ok'); } catch (e) { falhou(e); }
      render();
    },
    async senha(f, form) {
      try {
        const { error } = await sb.auth.updateUser({ password: f.senha });
        if (error) throw error;
        form.reset(); toast('Senha definida. Na próxima vez você pode entrar com ela.', 'ok');
      } catch (e) { falhou(e); }
    },
    manual: () => acoes.salvarManual($('#popup [data-a="salvarManual"]')),
    cliente: () => acoes.salvarCliente($('#popup [data-a="salvarCliente"]')),
    async loginEmail(f) {
      const l = E.login; l.email = String(f.email || '').trim().toLowerCase(); l.msg = ''; l.ocupado = true; render();
      try {
        if (l.modo === 'senha') {
          const { error } = await sb.auth.signInWithPassword({ email: l.email, password: f.senha });
          if (error) throw new Error(/invalid login/i.test(error.message) ? 'E-mail ou senha incorretos.' : traduzir(error));
        } else {
          const { error } = await sb.auth.signInWithOtp({ email: l.email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
          if (error) throw new Error(/signups? not allowed|not found|otp_disabled/i.test(error.message + ' ' + (error.code || '')) ? 'Este e-mail não tem acesso a este app.'
            : /rate limit|security purposes/i.test(error.message) ? 'Muitos pedidos de código. Aguarde alguns minutos e tente de novo (ou use o último código recebido).' : traduzir(error));
          l.etapa = 'codigo';
        }
      } catch (e) { l.msg = traduzir(e); }
      l.ocupado = false; render();
      if (l.etapa === 'codigo') { const c = $('input[name="codigo"]'); if (c) c.focus(); }
    },
    async loginCodigo(f) {
      const l = E.login; l.msg = ''; l.ocupado = true; render();
      try {
        const { error } = await sb.auth.verifyOtp({ email: l.email, token: String(f.codigo || '').trim(), type: 'email' });
        if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'Código incorreto ou vencido. Confira o e-mail mais recente ou peça outro.' : traduzir(error));
      } catch (e) { l.msg = traduzir(e); }
      l.ocupado = false; render();
    },
  };
  const mudancas = {
    cliPendente(el) {
      if (el.value !== '+novo') { const selo = el.parentElement.querySelector('.selo'); const c = E.ini.clientes.find(x => x.id === el.value);
        if (selo) selo.remove(); if (c) el.insertAdjacentHTML('afterend', seloKm(c)); return; }
      const chave = cartaoDe(el).dataset.chave; el.value = '';
      popupCliente({}, nc => { const s = document.querySelector(`[data-chave="${CSS.escape(chave)}"] select`); if (s) { s.value = nc.id; mudancas.cliPendente(s); } });
    },
    perDe(el) { if (el.value) { E.preset = 'per'; E.per = { ...E.per, de: el.value }; E.rel = null; irPara('relatorio'); } },
    perAte(el) { if (el.value) { E.preset = 'per'; E.per = { ...E.per, ate: el.value }; E.rel = null; irPara('relatorio'); } },
  };

  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-a]');
    if (!el || el.disabled) return;
    const f = acoes[el.dataset.a];
    if (f) { if (el.tagName !== 'A') ev.preventDefault(); Promise.resolve(f(el, ev)).catch(falhou); }
  });
  document.addEventListener('submit', ev => {
    const form = ev.target.closest('form[data-f]');
    if (!form) return;
    ev.preventDefault();
    const f = formularios[form.dataset.f];
    if (f) Promise.resolve(f(Object.fromEntries(new FormData(form).entries()), form)).catch(falhou);
  });
  document.addEventListener('change', ev => { const f = mudancas[ev.target.dataset && ev.target.dataset.m]; if (f) f(ev.target); });
  document.addEventListener('input', ev => { if (ev.target.dataset && ev.target.dataset.m === 'busca') { E.busca = ev.target.value; filtrarClientes(); } });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && P) acoes.fecharPopup(); });
  window.addEventListener('hashchange', () => { const a = location.hash.replace(/^#\//, '').split('/')[0]; if (E.sessao && E.ini && a && a !== E.aba) irPara(a); });
  window.addEventListener('afterprint', () => null);
  // ao voltar para o app (tocar na notificação, trocar de app), atualiza os dados
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && E.sessao && E.ini && !P && !document.body.classList.contains('imprimindo')) mudou(); });

  // ---------------------------------------------------------------- partida
  const VERSAO = '1.0.0';
  async function iniciarDados() {
    E.erro = ''; render();
    try {
      await carregarInicio();
      const a = location.hash.replace(/^#\//, '').split('/')[0];
      E.aba = ABAS.some(x => x[0] === a) ? a : 'pendentes';
      render();
      await carregarAba();
    } catch (e) { E.erro = traduzir(e); }
    render();
    conferirPush();
  }
  function carregarScript(src) {
    return new Promise(ok => { const s = document.createElement('script'); s.src = src; s.onload = s.onerror = () => ok(); document.head.appendChild(s); });
  }
  async function partida() {
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { await carregarScript('config.local.js'); C = self.RKM_CONFIG || {}; }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => null);
    if (!C.url) { render(); return; }
    sb = window.supabase.createClient(C.url, C.anon, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    let usuario = '';
    sb.auth.onAuthStateChange((_ev, sessao) => {
      const novo = sessao ? sessao.user.id : '';
      E.sessao = sessao;
      if (novo === usuario) return; // renovação de token: nada muda na tela
      usuario = novo;
      if (sessao) { E.login = { etapa: 'email', email: '', modo: 'codigo', msg: '', ocupado: false }; setTimeout(iniciarDados, 0); }
      else { E.ini = null; E.pend = E.agenda = E.rel = E.sug = E.push = null; fecharPopup(); render(); }
    });
    const { data } = await sb.auth.getSession();
    if (!data.session) render();
  }
  window.RKM_TESTE = { E, sb: () => sb }; // apoio a testes locais
  partida();
})();
