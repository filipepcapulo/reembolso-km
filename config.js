// Endereço da base e chaves PÚBLICAS (por desenho: a chave "anon" só alcança o que o banco libera, e a chave VAPID
// pública é a que o navegador usa para se inscrever no push). Nenhuma chave privada entra neste repositório.
// Lido pela página e pelo service worker (importScripts).
self.RKM_CONFIG = {
  url: '',     // https://<ref>.supabase.co
  anon: '',    // chave pública (anon / publishable)
  vapid: '',   // chave VAPID pública (base64url)
};
// Em desenvolvimento (localhost) um config.local.js, fora do git, aponta para a base de teste.
