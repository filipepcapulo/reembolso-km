// Service worker do Reembolso KM: casca offline + notificações push.
// A página e os arquivos do app: da rede, guardando a última cópia; sem internet, a guardada. Os dados (Supabase)
// nunca passam pelo cache.
importScripts('config.js');
try { if (/^(localhost|127\.0\.0\.1)$/.test(self.location.hostname)) importScripts('config.local.js'); } catch (e) { /* sem config local */ }

const CACHE = 'rkm-v2';
const ESTADO = 'rkm-estado'; // guarda o endpoint da inscrição atual (para o pushsubscriptionchange)
const CASCA = ['./', 'estilos.css', 'app.js', 'relatorio.js', 'config.js', 'vendor/supabase.js', 'manifest.webmanifest', 'icones/icone-192.png'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(CASCA)).catch(() => null).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== ESTADO).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const chave = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(fetch(e.request).then(resp => {
    if (resp.ok) { const c = resp.clone(); caches.open(CACHE).then(k => k.put(chave, c)); }
    return resp;
  }).catch(() => caches.match(chave, { ignoreSearch: true }).then(r => r || Response.error())));
});

// ---------------------------------------------------------------- push
// A Edge Function "avisos" manda { tipo, titulo, corpo, url }. No iOS toda mensagem push PRECISA virar notificação.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { corpo: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Reembolso KM', {
    body: d.corpo || '',
    icon: 'icones/icone-192.png',
    badge: 'icones/icone-192.png',
    tag: d.tipo || 'reembolso',
    renotify: true,
    data: { url: d.url || './' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const alvo = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(janelas => {
    const j = janelas.find(w => w.url.startsWith(self.registration.scope));
    if (j) return j.focus().then(w => (w && w.navigate ? w.navigate(alvo) : w)).catch(() => self.clients.openWindow(alvo));
    return self.clients.openWindow(alvo);
  }));
});

// O navegador trocou a inscrição (chave renovada, expiração…): inscreve de novo e avisa o banco, que troca a linha
// pelo endpoint antigo (public.push_trocar). Sem isso os avisos parariam em silêncio. A página também confere a
// inscrição toda vez que abre.
const lerEndpoint = () => caches.open(ESTADO).then(c => c.match('endpoint')).then(r => (r ? r.text() : '')).catch(() => '');
const gravarEndpoint = ep => caches.open(ESTADO).then(c => c.put('endpoint', new Response(ep))).catch(() => null);
function bytes(b64u) {
  const b = (b64u + '='.repeat((4 - (b64u.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b), c => c.charCodeAt(0));
}

self.addEventListener('pushsubscriptionchange', e => {
  const C = self.RKM_CONFIG || {};
  e.waitUntil((async () => {
    const antigo = (e.oldSubscription && e.oldSubscription.endpoint) || await lerEndpoint();
    let nova = e.newSubscription || await self.registration.pushManager.getSubscription();
    if (!nova && C.vapid) nova = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(C.vapid) });
    if (!nova || !antigo || !C.url || nova.endpoint === antigo) return;
    const j = nova.toJSON();
    const r = await fetch(C.url + '/rest/v1/rpc/push_trocar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: C.anon, Authorization: 'Bearer ' + C.anon },
      body: JSON.stringify({ p_antigo: antigo, p_nova: { endpoint: j.endpoint, p256dh: j.keys && j.keys.p256dh, auth: j.keys && j.keys.auth } }),
    });
    if (r.ok) await gravarEndpoint(j.endpoint);
  })().catch(() => null));
});
