// avisos — aviso diário do Reembolso KM e teste de push (Web Push com VAPID).
//
//   { modo: "cron" }   chamado pelo pg_cron (app.chamar_aviso) com o cabeçalho x-cron-token. O banco confere o token e
//                      diz se há aviso devido (public.servico_aviso 'devido'). O dia só é marcado como enviado DEPOIS
//                      de o push sair para pelo menos um aparelho; se falhar, o cron tenta de novo meia hora depois.
//   { modo: "teste", endpoint? }   chamado pelo app com o login do dono: manda um aviso de teste para o aparelho
//                      (ou para todos os aparelhos do dono, sem endpoint).
//
// Segredos (supabase secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT. A chave privada só existe lá.
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { avisoReembolso, AVISO_TESTE, type Aviso, type DadosReembolso } from "./logica.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Alvo = { endpoint: string; keys: { p256dh: string; auth: string } };
type Resultado = { endpoint: string; ok: boolean; status?: number; vencido?: boolean; detalhe?: string };

const env = (k: string) => Deno.env.get(k) ?? "";
const vapidOk = () => !!env("VAPID_PUBLIC_KEY") && !!env("VAPID_PRIVATE_KEY");
let vapidPronta = false;

async function enviarUm(alvo: Alvo, aviso: Aviso): Promise<Resultado> {
  try {
    if (!vapidPronta) {
      webpush.setVapidDetails(env("VAPID_SUBJECT") || "mailto:no-reply@example.com", env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));
      vapidPronta = true;
    }
    await webpush.sendNotification(alvo, JSON.stringify(aviso), { TTL: 6 * 3600, urgency: "high" });
    return { endpoint: alvo.endpoint, ok: true };
  } catch (e) {
    const err = e as { statusCode?: number; body?: unknown; message?: string };
    return { endpoint: alvo.endpoint, ok: false, status: err.statusCode, vencido: err.statusCode === 404 || err.statusCode === 410,
      detalhe: String(err.body || err.message || e).slice(0, 200) };
  }
}

async function enviar(alvos: Alvo[], aviso: Aviso) {
  const rs = await Promise.all(alvos.map((a) => enviarUm(a, aviso)));
  return {
    enviados: rs.filter((r) => r.ok).length,
    vencidos: rs.filter((r) => r.vencido).map((r) => r.endpoint),
    erros: rs.filter((r) => !r.ok && !r.vencido).map((r) => `${r.status ?? ""} ${r.detalhe ?? ""}`.trim()),
  };
}

async function cron(req: Request): Promise<Response> {
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const servico = async (acao: string, r: Record<string, unknown>) => {
    const { data, error } = await sb.rpc("servico_aviso", { p_acao: acao, p_req: r });
    if (error) throw new Error(error.message);
    return data as Record<string, unknown>;
  };
  const e = await servico("devido", { token: req.headers.get("x-cron-token") ?? "" });
  if (e.ok === false) return json({ ok: false, erro: "não autorizado" }, 403);
  if (!e.devido) return json({ ok: true, enviado: false, motivo: "nada devido" });
  const dia = String(e.dia);
  const aviso = avisoReembolso(e.dados as DadosReembolso);
  if (!aviso) return json({ ok: true, enviado: false, motivo: "sem aviso para hoje" });
  const alvos = (e.alvos as Alvo[]) ?? [];
  if (!alvos.length) return json({ ok: true, enviado: false, motivo: "nenhum aparelho inscrito" });
  if (!vapidOk()) {
    await servico("tentativa", { dia, ok: false, detalhe: "Chave VAPID não configurada nos segredos da função." });
    return json({ ok: false, erro: "VAPID não configurada" }, 503);
  }
  const r = await enviar(alvos, aviso);
  if (r.vencidos.length) await servico("vencidos", { endpoints: r.vencidos });
  // só marca o dia depois do envio: se nada saiu, o cron tenta de novo
  if (r.enviados > 0) await servico("enviado", { dia, titulo: aviso.titulo, enviados: r.enviados });
  await servico("tentativa", { dia, ok: r.enviados > 0,
    detalhe: `${aviso.titulo} · enviados ${r.enviados}/${alvos.length}` + (r.vencidos.length ? ` · vencidos ${r.vencidos.length}` : "") +
      (r.erros.length ? ` · ${r.erros[0]}` : "") });
  return json({ ok: true, enviado: r.enviados > 0, enviados: r.enviados, vencidos: r.vencidos.length, erros: r.erros });
}

async function teste(req: Request, corpo: Record<string, unknown>): Promise<Response> {
  const auth = req.headers.get("Authorization");
  if (!auth) return json({ ok: false, erro: "Entre no app de novo." }, 401);
  // roda como o usuário: public.push só responde ao dono
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data, error } = await sb.rpc("push", { p_acao: "alvos", p_req: { endpoint: String(corpo.endpoint ?? "") } });
  if (error) return json({ ok: false, erro: error.message.replace(/^[A-Z_]+:\s*/, "") }, 403);
  const alvos = ((data as { alvos?: Alvo[] })?.alvos) ?? [];
  if (!alvos.length) return json({ ok: false, erro: "Este aparelho não está inscrito. Toque em Ativar de novo." }, 400);
  if (!vapidOk()) return json({ ok: false, erro: "Notificações ainda não configuradas no servidor (chave VAPID)." }, 503);
  const r = await enviar(alvos, AVISO_TESTE);
  if (r.vencidos.length) for (const ep of r.vencidos) await sb.rpc("push", { p_acao: "cancelar", p_req: { endpoint: ep } });
  return json({ ok: true, ...r });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, erro: "use POST" }, 405);
  let corpo: Record<string, unknown>;
  try { corpo = await req.json(); } catch { return json({ ok: false, erro: "JSON inválido" }, 400); }
  try {
    if (corpo.modo === "cron") return await cron(req);
    if (corpo.modo === "teste") return await teste(req, corpo);
    return json({ ok: false, erro: "modo inválido" }, 400);
  } catch (e) {
    console.error(e);
    return json({ ok: false, erro: String((e as Error).message || e).slice(0, 200) }, 500);
  }
});
