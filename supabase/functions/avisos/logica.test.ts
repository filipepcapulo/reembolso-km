// deno test supabase/functions/avisos/logica.test.ts
import { avisoReembolso } from "./logica.ts";
const igual = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };

Deno.test("dia comum sem pendência não avisa", () => igual(avisoReembolso({ hoje: "2026-12-23", pendentes: [] }), null, "sem pendência"));
Deno.test("dia comum com pendência avisa e aponta para Pendentes", () => {
  const a = avisoReembolso({ hoje: "2026-12-23", pendentes: [{ data: "2026-12-23" }, { data: "2026-12-10" }, { data: "2026-12-30" }] })!;
  igual(a.titulo, "2 agendas para classificar", "título"); igual(a.url, "./#/pendentes", "url");
  igual(a.corpo, "1 de hoje + 1 anterior(es) sem classificar. Mais antiga: 10/12/2026. Toque para marcar presencial ou remoto.", "corpo");
});
Deno.test("fim de semana só avisa se ligado", () => {
  igual(avisoReembolso({ hoje: "2026-12-26", notificarFimSemana: "N", pendentes: [{ data: "2026-12-20" }] }), null, "sábado desligado");
  igual(avisoReembolso({ hoje: "2026-12-26", notificarFimSemana: "S", pendentes: [{ data: "2026-12-20" }] })!.titulo, "1 agenda para classificar", "sábado ligado");
});
Deno.test("dia 1º sempre lembra o relatório do mês anterior", () => {
  const a = avisoReembolso({ hoje: "2027-01-01", pendentes: [] })!;
  igual(a.titulo, "Relatório de KM de 12/2026", "título"); igual(a.url, "./#/relatorio", "url");
  const b = avisoReembolso({ hoje: "2027-01-01", pendentes: [{ data: "2026-12-15" }, { data: "2026-11-02" }] })!;
  igual(b.corpo, "Faltam 1 agenda(s) de 12/2026 para classificar antes de gerar o relatório.", "corpo com pendência do mês");
});
