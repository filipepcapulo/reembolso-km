// Formatação e relatório do Reembolso KM (mesmo layout do PDF do módulo que vivia no PMO).
// Duas saídas: PDF de verdade (jsPDF, carregado só quando pedido) — que no iPhone sai pela folha de
// compartilhamento — e uma versão imprimível dentro do próprio app (sem window.open, que falha em PWA instalado).
(() => {
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const milhar = s => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  function fmtNum(n) {
    const v = r2(n), p = (v % 1 === 0 ? String(v) : v.toFixed(1)).split('.');
    p[0] = milhar(p[0]);
    return p.join(',');
  }
  const fmtKm = n => fmtNum(n) + ' km';
  function brl(n) {
    const neg = n < 0, s = Math.abs(r2(n)).toFixed(2).split('.');
    return (neg ? '-' : '') + 'R$ ' + milhar(s[0]) + ',' + s[1];
  }
  const br = iso => (/^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(0, 10).split('-').reverse().join('/') : (iso || ''));
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const obsUtil = i => (i.obs && i.obs !== 'Ignorado automaticamente' ? i.obs : '');
  const NOTA = 'KM por visita conforme cadastro de distâncias de cada cliente/unidade. Gerado pelo app Reembolso KM a partir do Google Agenda.';

  /** Corpo do relatório em HTML (estilos com escopo em .rel; ver estilos.css para a impressão). */
  function relatorioHtml(r, email, emitido) {
    const cfg = r.config ?? {}, v = r.valorKm;
    let linhas = r.itens.map((i, n) => `<tr${n % 2 ? ' class="par"' : ''}>` +
      `<td class="nq">${br(i.data)}${i.inicio ? `<br><span class="s">${i.inicio}${i.fim ? '–' + i.fim : ''}</span>` : ''}</td>` +
      `<td>${esc(i.cliente)}${i.unidade ? `<br><span class="s">${esc(i.unidade)}</span>` : ''}</td>` +
      `<td>${esc(i.titulo)}${obsUtil(i) ? `<br><span class="s">${esc(obsUtil(i))}</span>` : ''}</td>` +
      `<td class="d">${fmtNum(i.km)}</td>${v ? `<td class="d nq">${brl(i.valor)}</td>` : ''}</tr>`).join('');
    if (!linhas) linhas = '<tr><td colspan="5" class="vazio">Nenhuma visita presencial no período.</td></tr>';
    const resumo = r.porCliente.map(c => `<tr><td>${esc(c.cliente)}</td><td class="c">${c.visitas}</td><td class="d">${fmtNum(c.km)}</td>` +
      `${v ? `<td class="d">${brl(c.valor)}</td>` : ''}</tr>`).join('');
    const th = (t, dir) => `<th${dir ? ' class="d"' : ''}>${t}</th>`;
    return '<div class="rel">' +
      '<table class="topo"><tr><td><div class="t1">Solicitação de Reembolso de Quilometragem</div>' +
      `<div class="t2">Período: <b>${br(r.de)} a ${br(r.ate)}</b></div></td>` +
      `<td class="emit">Emitido em ${esc(emitido)}</td></tr></table>` +
      '<table class="quem"><tr>' +
      `<td><b>Solicitante:</b> ${esc(cfg.nome || email)}${cfg.cargo ? ' — ' + esc(cfg.cargo) : ''}<br><b>E-mail:</b> ${esc(email)}</td>` +
      `<td><b>Empresa:</b> ${esc(cfg.empresa || '')}${v ? '<br><b>Valor por km:</b> ' + brl(v) : ''}</td></tr></table>` +
      '<table class="kpis"><tr>' +
      `<td class="k"><div>VISITAS PRESENCIAIS</div><div>${r.itens.length}</div></td>` +
      `<td class="k"><div>TOTAL DE KM</div><div>${fmtNum(r.totalKm)} km</div></td>` +
      (v ? `<td class="k dest"><div>VALOR A REEMBOLSAR</div><div>${brl(r.totalValor)}</div></td>` : '') +
      '</tr></table>' +
      `<table class="lista"><tr>${th('Data')}${th('Cliente')}${th('Descrição da agenda')}${th('KM', true)}${v ? th('Valor', true) : ''}</tr>${linhas}` +
      `<tr class="total"><td colspan="3" class="d">TOTAL</td><td class="d">${fmtNum(r.totalKm)}</td>` +
      `${v ? `<td class="d nq">${brl(r.totalValor)}</td>` : ''}</tr></table>` +
      (resumo ? '<div class="sub">Resumo por cliente</div>' +
        `<table class="lista"><tr>${th('Cliente')}${th('Visitas')}${th('KM', true)}${v ? th('Valor', true) : ''}</tr>${resumo}</table>` : '') +
      '<table class="assina"><tr>' +
      `<td><div>${esc(cfg.nome || 'Solicitante')}</div></td><td><div>Aprovação</div></td></tr></table>` +
      `<div class="nota">${NOTA}</div></div>`;
  }

  const nomeArquivo = r => `Reembolso-KM_${r.de}_a_${r.ate}.pdf`;

  function carregar(src) {
    return new Promise((ok, erro) => {
      if (document.querySelector(`script[src="${src}"]`)) return ok();
      const s = document.createElement('script');
      s.src = src; s.onload = () => ok(); s.onerror = () => erro(new Error('Não foi possível carregar o gerador de PDF (sem internet?).'));
      document.head.appendChild(s);
    });
  }

  /** PDF (A4) com o mesmo conteúdo do relatório. Devolve um File pronto para compartilhar/baixar. */
  async function relatorioPdf(r, email, emitido) {
    await carregar('vendor/jspdf.umd.min.js');
    await carregar('vendor/jspdf.plugin.autotable.min.js');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const cfg = r.config ?? {}, v = r.valorKm, M = 12, L = 210 - 2 * M, VERDE = [27, 94, 32], CINZA = [85, 85, 85];
    let y = M + 4;
    doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...VERDE).text('Solicitação de Reembolso de Quilometragem', M, y);
    doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...CINZA).text('Emitido em ' + emitido, 210 - M, y, { align: 'right' });
    y += 6;
    doc.setFontSize(9.5).text('Período: ', M, y);
    doc.setFont('helvetica', 'bold').text(`${br(r.de)} a ${br(r.ate)}`, M + doc.getTextWidth('Período: '), y);
    y += 5;
    // quem
    doc.setFillColor(241, 248, 242).rect(M, y, L, 13, 'F');
    const par = (rot, val, x, yy) => {
      doc.setFont('helvetica', 'bold').setTextColor(34, 34, 34).text(rot, x, yy);
      const w = doc.getTextWidth(rot) + 1.5; // medido ainda em negrito
      doc.setFont('helvetica', 'normal').text(String(val), x + w, yy, { maxWidth: L / 2 - w - 6 });
    };
    doc.setFontSize(9);
    par('Solicitante:', (cfg.nome || email) + (cfg.cargo ? ' — ' + cfg.cargo : ''), M + 3, y + 5);
    par('E-mail:', email, M + 3, y + 10);
    par('Empresa:', cfg.empresa || '', M + L / 2 + 3, y + 5);
    if (v) par('Valor por km:', brl(v), M + L / 2 + 3, y + 10);
    y += 17;
    // indicadores
    const ks = [['VISITAS PRESENCIAIS', String(r.itens.length)], ['TOTAL DE KM', fmtNum(r.totalKm) + ' km']];
    if (v) ks.push(['VALOR A REEMBOLSAR', brl(r.totalValor)]);
    const lk = L / ks.length;
    ks.forEach(([rot, val], i) => {
      const x = M + i * lk, dest = v && i === 2;
      if (dest) doc.setFillColor(232, 245, 233).rect(x, y, lk, 15, 'F');
      doc.setDrawColor(200, 230, 201).rect(x, y, lk, 15);
      doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...CINZA).text(rot, x + lk / 2, y + 5, { align: 'center' });
      doc.setFont('helvetica', 'bold').setFontSize(14).setTextColor(...(dest ? VERDE : [34, 34, 34])).text(val, x + lk / 2, y + 12, { align: 'center' });
    });
    y += 19;
    const estilo = {
      theme: 'plain', margin: { left: M, right: M },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.6, textColor: [34, 34, 34], lineColor: [221, 221, 221], lineWidth: { bottom: 0.2 }, overflow: 'linebreak' },
      headStyles: { fillColor: VERDE, textColor: 255, fontStyle: 'bold', fontSize: 8.5, lineWidth: 0 },
      alternateRowStyles: { fillColor: [246, 248, 247] },
      footStyles: { fillColor: [232, 245, 233], textColor: [34, 34, 34], fontStyle: 'bold' },
    };
    const junta = (a, b) => (b ? a + '\n' + b : a);
    const corpo = r.itens.map(i => [junta(br(i.data), i.inicio ? i.inicio + (i.fim ? '–' + i.fim : '') : ''), junta(i.cliente, i.unidade),
      junta(i.titulo, obsUtil(i)), fmtNum(i.km), ...(v ? [brl(i.valor)] : [])]);
    doc.autoTable({
      ...estilo, startY: y,
      head: [['Data', 'Cliente', 'Descrição da agenda', 'KM', ...(v ? ['Valor'] : [])]],
      body: corpo.length ? corpo : [[{ content: 'Nenhuma visita presencial no período.', colSpan: v ? 5 : 4, styles: { halign: 'center', textColor: [119, 119, 119] } }]],
      foot: [[{ content: 'TOTAL', colSpan: 3, styles: { halign: 'right' } }, { content: fmtNum(r.totalKm), styles: { halign: 'right' } },
        ...(v ? [{ content: brl(r.totalValor), styles: { halign: 'right' } }] : [])]],
      showFoot: 'lastPage',
      columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 42 }, 3: { halign: 'right', cellWidth: 16 }, 4: { halign: 'right', cellWidth: 24 } },
      didParseCell: d => { if (d.section === 'head' && d.column.index >= 3) d.cell.styles.halign = 'right'; },
    });
    y = doc.lastAutoTable.finalY + 8;
    if (r.porCliente.length) {
      if (y > 250) { doc.addPage(); y = M + 4; }
      doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...VERDE).text('Resumo por cliente', M, y);
      doc.autoTable({
        ...estilo, startY: y + 2,
        head: [['Cliente', 'Visitas', 'KM', ...(v ? ['Valor'] : [])]],
        body: r.porCliente.map(c => [c.cliente, String(c.visitas), fmtNum(c.km), ...(v ? [brl(c.valor)] : [])]),
        columnStyles: { 1: { halign: 'center', cellWidth: 20 }, 2: { halign: 'right', cellWidth: 24 }, 3: { halign: 'right', cellWidth: 28 } },
        didParseCell: d => { if (d.section === 'head' && d.column.index >= 1) d.cell.styles.halign = d.column.index === 1 ? 'center' : 'right'; },
      });
      y = doc.lastAutoTable.finalY;
    }
    if (y > 250) { doc.addPage(); y = M; }
    y += 24;
    doc.setDrawColor(68, 68, 68).setLineWidth(0.2);
    doc.line(M + 12, y, M + L / 2 - 12, y); doc.line(M + L / 2 + 12, y, M + L - 12, y);
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(34, 34, 34);
    doc.text(cfg.nome || 'Solicitante', M + L / 4, y + 4, { align: 'center' });
    doc.text('Aprovação', M + (3 * L) / 4, y + 4, { align: 'center' });
    doc.setFontSize(7.5).setTextColor(153, 153, 153).text(NOTA, M, y + 14, { maxWidth: L });
    const blob = doc.output('blob');
    return new File([blob], nomeArquivo(r), { type: 'application/pdf' });
  }

  window.RKM_REL = { fmtNum, fmtKm, brl, br, esc, relatorioHtml, relatorioPdf, nomeArquivo };
})();
