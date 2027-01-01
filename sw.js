// Service worker do Anamnesia: permite instalar como aplicativo e abrir sem internet.
// Página: rede primeiro (sempre a versão mais nova quando há conexão), cópia guardada sem conexão.
// Pedidos a outros endereços (Supabase etc.) passam direto, sem cache.
const CACHE = "anamnesia-v7";
const ASSETS = ["./", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png", "./icons/apple-touch-icon.png", "./medicacoes-cti.js", "./design.js", "./agente-design.js", "./editor-folha.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.searchParams.has("versao")) return;   // conferência de versão nova: sempre da rede
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put("./", copy)); }
      return res;
    }).catch(() => caches.match("./")));
    return;
  }
  // Design (design.js, agente-design.js e editor-folha.js): cópia guardada primeiro, para a página nunca esperar a rede, e atualização em
  // segundo plano; o design novo aparece na abertura seguinte.
  if (/\/(design|agente-design|editor-folha)\.js$/.test(url.pathname)) {
    e.respondWith(caches.open(CACHE).then(c => c.match(url.pathname, { ignoreSearch: true }).then(hit => {
      const rede = fetch(req, { cache: "no-cache" }).then(res => { if (res.ok) c.put(url.pathname, res.clone()); return res; });
      if (hit) { e.waitUntil(rede.catch(() => {})); return hit; }
      return rede;
    })));
    return;
  }
  // Banco de medicações (medicacoes-cti.js): rede primeiro, como a página, para a versão das doses acompanhar sempre a do
  // site; a cópia guardada vale sem conexão.
  if (url.pathname.endsWith("/medicacoes-cti.js")) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put("./medicacoes-cti.js", copy)); }
      return res;
    }).catch(() => caches.match("./medicacoes-cti.js")));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
});
