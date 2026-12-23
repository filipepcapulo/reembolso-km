// Endereço da base e chaves PÚBLICAS (por desenho: a chave "anon" só alcança o que o banco libera, e a chave VAPID
// pública é a que o navegador usa para se inscrever no push). Nenhuma chave privada entra neste repositório.
// Lido pela página e pelo service worker (importScripts).
self.RKM_CONFIG = {
  url: 'https://xogeytehjlcowyfmhrmt.supabase.co',     // https://<ref>.supabase.co
  anon: 'sb_publishable_mOOgYR7gQiJdVNtQ9RRf3w_TUEZETW1',    // chave pública (anon / publishable)
  vapid: 'BCAfmhzjz_wJUl20aVuew8iUV3MbdhKs6Yb3e5_xzkqxc420ldE8P_UhifcFjByfmdzEV0wrQReifslnSn_R7aE',   // chave VAPID pública (base64url)
};
// Em desenvolvimento (localhost) um config.local.js, fora do git, aponta para a base de teste.
