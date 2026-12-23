// Texto do aviso diário (mesma regra do módulo que vivia no PMO). Função pura: testável sem banco nem push.
export interface Aviso { tipo: string; titulo: string; corpo: string; url: string }
export interface DadosReembolso { hoje: string; notificarFimSemana?: string | null; pendentes: { data: string }[] }

export const AVISO_TESTE: Aviso = {
  tipo: "teste", titulo: "Reembolso KM", corpo: "Teste: as notificações deste aparelho estão funcionando.", url: "./#/ajustes",
};

const br = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "?");
const DIA = 864e5;
const diaNum = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DIA);
/** 1 = segunda … 7 = domingo. */
const diaDaSemana = (iso: string) => ((new Date(diaNum(iso) * DIA).getUTCDay() + 6) % 7) + 1;

/** Aviso de hoje (null = nada a avisar): dia 1º lembra o relatório do mês anterior; nos outros, agendas a classificar. */
export function avisoReembolso(d: DadosReembolso): Aviso | null {
  const pend = (d.pendentes ?? []).filter((a) => a.data <= d.hoje);
  if (+d.hoje.slice(8, 10) === 1) {
    let ano = +d.hoje.slice(0, 4), mes = +d.hoje.slice(5, 7) - 1;
    if (mes === 0) { mes = 12; ano--; }
    const mesAnt = ano + "-" + ("0" + mes).slice(-2), nomeMes = ("0" + mes).slice(-2) + "/" + ano;
    const pendMes = pend.filter((a) => a.data.slice(0, 7) === mesAnt).length;
    return { tipo: "reembolso", titulo: "Relatório de KM de " + nomeMes, url: "./#/relatorio",
      corpo: pendMes ? "Faltam " + pendMes + " agenda(s) de " + nomeMes + " para classificar antes de gerar o relatório."
        : "Tudo classificado! Toque para gerar o PDF de reembolso de " + nomeMes + "." };
  }
  if (!pend.length) return null;
  if (diaDaSemana(d.hoje) >= 6 && String(d.notificarFimSemana ?? "").toUpperCase() !== "S") return null;
  const maisAntiga = pend.map((a) => a.data).sort()[0];
  const deHoje = pend.filter((a) => a.data === d.hoje).length;
  const corpo = (deHoje ? deHoje + " de hoje" + (pend.length > deHoje ? " + " + (pend.length - deHoje) + " anterior(es)" : "")
    : pend.length + " agenda(s)") + " sem classificar. Mais antiga: " + br(maisAntiga) + ". Toque para marcar presencial ou remoto.";
  return { tipo: "reembolso", titulo: pend.length + (pend.length === 1 ? " agenda para classificar" : " agendas para classificar"),
    corpo, url: "./#/pendentes" };
}
