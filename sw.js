// Service worker do Sortematica: o app inteiro fica guardado no aparelho e funciona offline.
// Só arquivos do próprio app passam por aqui; as consultas de resultados (outros sites) não são tocadas.
const CACHE = "sortematica-app-v1";   // mude o número ao publicar uma versão nova
const ARQUIVOS = ["./", "index.html", "manifest.webmanifest", "css/app.css",
  "js/engine.js", "js/seed.js", "js/dados.js", "js/ui.js", "vendor/xlsx.full.min.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-192.png", "icons/icon-maskable-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/data/")) {            // arquivos diários de resultados: sempre a versão mais nova da rede
    e.respondWith(fetch(req).catch(() => caches.match(req)));
    return;
  }
  e.respondWith(
    caches.match(req, {ignoreSearch: true}).then(hit => {
      const rede = fetch(req).then(res => {
        if (res && res.ok) { const copia = res.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
        return res;
      }).catch(() => hit);
      return hit || rede;                 // usa o guardado na hora; atualiza em segundo plano
    })
  );
});
