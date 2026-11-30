// Service worker do site (scripts/site/sw.js), rodado no Node com caches e fetch simulados.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { RAIZ } = require("./lib/pagina");

const BASE = "https://exemplo.github.io/cupons/";
const CSS_URL = "https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..100,700..900&family=Figtree:wght@400;500;600;700&display=swap";
const CSS = `/* cyrillic */
@font-face { font-family: 'Figtree'; src: url(https://fonts.gstatic.com/s/figtree/cirilico.woff2) format('woff2'); }
/* latin-ext */
@font-face { font-family: 'Figtree'; src: url(https://fonts.gstatic.com/s/figtree/latin-ext.woff2) format('woff2'); }
/* latin */
@font-face { font-family: 'Archivo'; src: url(https://fonts.gstatic.com/l/font?kit=archivo&v=v25) format('woff2'); }
/* latin */
@font-face { font-family: 'Figtree'; src: url(https://fonts.gstatic.com/s/figtree/latin.woff2) format('woff2'); }`;

function ambiente({ falhaFontes = false } = {}) {
  const guardado = new Map(), buscas = [];
  const resposta = (corpo, ok = true) => ({ ok, status: ok ? 200 : 503, clone() { return resposta(corpo, ok); }, text: async () => corpo });
  const cache = {
    addAll: async (xs) => { for (const x of xs) guardado.set(new URL(x, BASE).href, resposta(x === "index.html" ? `<link rel="stylesheet" id="fontes" media="print" href="${CSS_URL.replace(/&/g, "&amp;")}">` : x)); },
    put: async (k, r) => { guardado.set(String(k), r); },
    match: async (k) => guardado.get(String(k)),
  };
  const ouvintes = {};
  const self = { location: { href: BASE + "sw.js", origin: new URL(BASE).origin }, addEventListener: (t, f) => { ouvintes[t] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {}, matchAll: async () => [] } };
  const fetch = async (u) => { buscas.push(String(u)); if (falhaFontes) throw new Error("sem rede"); return resposta(String(u) === CSS_URL ? CSS : "fonte"); };
  vm.runInNewContext(fs.readFileSync(path.join(RAIZ, "scripts", "site", "sw.js"), "utf8"), { self, caches: { open: async () => cache, keys: async () => [] }, fetch, URL, Response: class {} });
  const instala = async () => { let p; ouvintes.install({ waitUntil: (x) => { p = x; } }); await p; };
  return { guardado, buscas, instala };
}

test("na instalação, guarda a folha das fontes e só os arquivos do subconjunto latino", async () => {
  const a = ambiente();
  await a.instala();
  assert.ok(a.guardado.has(new URL(CSS_URL).href), "folha de estilos das fontes");
  assert.ok(a.guardado.has("https://fonts.gstatic.com/l/font?kit=archivo&v=v25"));
  assert.ok(a.guardado.has("https://fonts.gstatic.com/s/figtree/latin.woff2"));
  assert.ok(!a.buscas.some((u) => /cirilico|latin-ext/.test(u)), "não baixa outros alfabetos");
  assert.ok(a.guardado.has(BASE + "snapshot.json") && a.guardado.has(BASE + "regras.json"), "essenciais continuam");
});

test("sem rede para as fontes, a instalação termina do mesmo jeito", async () => {
  const a = ambiente({ falhaFontes: true });
  await a.instala();
  assert.ok(a.guardado.has(BASE + "index.html"));
});

test("o endereço das fontes no service worker é o mesmo que a página pede", () => {
  const pagina = fs.readFileSync(path.join(RAIZ, "cupons.html"), "utf8");
  assert.match(pagina, /<link rel="stylesheet" id="fontes"[^>]*href="https:\/\/fonts\.googleapis\.com\/css2[^"]+"/, "o service worker acha o <link id=\"fontes\"> pela regex");
});

// décima primeira rodada de estresse: uma resposta 200 que não era a cópia (página de proxy, portal) tomava o lugar da
// cópia boa guardada, e sem rede depois o site ficava sem lista
test("resposta 200 que não é o arquivo não substitui o que está guardado", async () => {
  const guardado = new Map(), avisos = [];
  const resposta = (corpo) => ({ ok: true, status: 200, clone() { return resposta(corpo); }, text: async () => corpo });
  const cache = { put: async (k, r) => { guardado.set(String(k), r); }, match: async (k) => guardado.get(String(k)), addAll: async () => {} };
  let rede = "";
  const ouvintes = {};
  const self = { location: { href: BASE + "sw.js", origin: new URL(BASE).origin }, addEventListener: (t, f) => { ouvintes[t] = f; }, skipWaiting: async () => {},
    clients: { claim: async () => {}, matchAll: async () => [{ postMessage: (m) => avisos.push(m) }] } };
  vm.runInNewContext(fs.readFileSync(path.join(RAIZ, "scripts", "site", "sw.js"), "utf8"), { self, caches: { open: async () => cache, keys: async () => [] }, fetch: async () => resposta(rede), URL, Response: class {} });
  const busca = async (arq) => { let p, w = Promise.resolve(); ouvintes.fetch({ request: { method: "GET", url: BASE + arq }, respondWith: (x) => { p = x; }, waitUntil: (x) => { w = x; } }); const r = await p; await w; return r; };
  guardado.set(BASE + "snapshot.json", resposta('{"cupons":[1]}'));
  guardado.set(BASE + "index.html", resposta('<meta name="cupons-site" content="pages">velha'));
  rede = "<html>portal de login</html>";
  for (const arq of ["snapshot.json", "index.html"]) await busca(arq);
  assert.equal(await guardado.get(BASE + "snapshot.json").text(), '{"cupons":[1]}', "cópia boa continua guardada");
  assert.match(await guardado.get(BASE + "index.html").text(), /velha/, "página boa continua guardada");
  assert.equal(avisos.length, 0, "nada de aviso de versão nova");
  rede = '{"cupons":[1,2]}';
  await busca("snapshot.json");
  assert.equal(await guardado.get(BASE + "snapshot.json").text(), '{"cupons":[1,2]}', "cópia nova de verdade é guardada");
  assert.equal(JSON.stringify(avisos), JSON.stringify([{ tipo: "snapshot" }]));
});

// décima primeira rodada: o aviso de página nova saía enquanto a aba que a descobriu ainda carregava, e se perdia
test("aviso de página nova é repetido para a aba que ainda estava carregando", async () => {
  const guardado = new Map(), avisos = [], esperas = [];
  const resposta = (corpo) => ({ ok: true, status: 200, clone() { return resposta(corpo); }, text: async () => corpo });
  const cache = { put: async (k, r) => { guardado.set(String(k), r); }, match: async (k) => guardado.get(String(k)), addAll: async () => {} };
  const ouvintes = {};
  const self = { location: { href: BASE + "sw.js", origin: new URL(BASE).origin }, addEventListener: (t, f) => { ouvintes[t] = f; }, skipWaiting: async () => {},
    clients: { claim: async () => {}, matchAll: async () => [{ postMessage: (m) => avisos.push(m.tipo) }] } };
  vm.runInNewContext(fs.readFileSync(path.join(RAIZ, "scripts", "site", "sw.js"), "utf8"), { self, caches: { open: async () => cache, keys: async () => [] },
    fetch: async () => resposta('<meta name="cupons-site" content="pages">nova'), URL, Response: class {}, setTimeout: (f, ms) => { esperas.push(ms); f(); } });
  guardado.set(BASE + "index.html", resposta('<meta name="cupons-site" content="pages">velha'));
  let p, w = Promise.resolve();
  ouvintes.fetch({ request: { method: "GET", url: BASE }, respondWith: (x) => { p = x; }, waitUntil: (x) => { w = x; } });
  await p; await w;
  assert.equal(JSON.stringify(avisos), JSON.stringify(["pagina", "pagina", "pagina"]));
  assert.ok(esperas.length === 2 && esperas.reduce((a, b) => a + b) >= 3000, "repete por uns 3 s");
});
