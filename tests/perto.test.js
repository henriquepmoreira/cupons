// "Perto de mim": localização do navegador, bairro como ponto de partida, raio e preferência salva.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { abrir, fechar, aba, fecharFiltros, texto, textos, numero, espera, focado, ordenar } = require("./lib/pagina");

after(fechar);
const PRACA_DA_MATRIZ = { latitude: -30.0333, longitude: -51.2303 };
const km = (s) => { const m = s.match(/([\d,]+)\s*(km|m)\b/); return m ? Number(m[1].replace(",", ".")) / (m[2] === "m" ? 1000 : 1) : Infinity; };

test("com a localização permitida, ordena do mais perto ao mais longe", async () => {
  const pg = await abrir({ localizacao: PRACA_DA_MATRIZ });
  await ordenar(pg, "perto");
  await pg.waitForTimeout(1500);
  assert.match(await texto(pg, "#result-count"), /do mais perto ao mais longe de você$/);
  const dist = (await textos(pg, "#grid .ticket .loc .dist [aria-hidden]")).map(km);
  assert.ok(dist.length >= 20);
  for (let i = 1; i < dist.length; i++) assert.ok(dist[i] >= dist[i - 1] - 0.05, `ordem: ${dist[i - 1]} antes de ${dist[i]}`);
  assert.ok(dist[0] < 1, "há cupom a menos de 1 km do Centro Histórico");
  assert.match(await texto(pg, "#grid .ticket .loc .dist .sr-only"), /^A (cerca de )?[\d,]+ (metros|quilômetros) de você/);
});

test("o raio filtra e os chips crescem com a distância", async () => {
  const pg = await abrir({ localizacao: PRACA_DA_MATRIZ });
  await ordenar(pg, "perto");
  await pg.waitForTimeout(1500);
  await aba(pg, "onde");
  const ns = (await textos(pg, "#f-raio button .n")).map(numero);
  assert.equal(ns.length, 4);
  for (let i = 1; i < ns.length; i++) assert.ok(ns[i] >= ns[i - 1]);
  await pg.click('#f-raio button[data-raio="1"]');
  await espera(pg);
  assert.equal(numero(await texto(pg, "#result-count")), ns[0]);
});

test("sem permissão de localização, abre Filtros e foca o seletor de bairro", async () => {
  const pg = await abrir();
  await ordenar(pg, "perto", { fechar: false });
  await pg.waitForTimeout(800);
  assert.equal(await pg.$eval("#filters", (e) => e.hidden), false);
  assert.equal((await focado(pg)).id, "perto-bairro");
  assert.match(await texto(pg, "#toast-msg"), /Escolha um bairro em Filtros/);
});

test("bairro como ponto de partida fica salvo para a próxima visita", async () => {
  const pg = await abrir();
  await aba(pg, "onde");
  const valor = await pg.$$eval("#perto-bairro option", (os) => os.find((o) => o.textContent === "Moinhos de Vento").value);
  await pg.selectOption("#perto-bairro", valor);
  await espera(pg);
  assert.match(await texto(pg, "#result-count"), /mais longe de Moinhos de Vento \(Porto Alegre\)$/);
  await pg.reload();
  await pg.waitForSelector(".ticket");
  await pg.waitForTimeout(400);
  assert.match(await texto(pg, "#result-count"), /mais longe de Moinhos de Vento \(Porto Alegre\)$/);
});

test("sem geo.json, o grupo Perto de explica e fica desativado", async () => {
  const pg = await abrir({ geo: false });
  await aba(pg, "onde");
  assert.match(await texto(pg, "#perto-nota"), /não carregaram/);
  assert.equal(await pg.$eval("#perto-gps", (b) => b.disabled), true);
});

test('"Perto de mim" + "Vale agora": só os que valem agora, do mais perto ao mais longe', async () => {
  const pg = await abrir({ data: "2026-11-17T12:30:00", localizacao: PRACA_DA_MATRIZ });
  const total = numero(await texto(pg, "#result-count"));
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(1500);
  await pg.click("#agora-toggle");
  await espera(pg, 200);
  assert.equal(await pg.$eval("#agora-toggle", (b) => b.getAttribute("aria-pressed")), "true");
  assert.equal(await pg.$eval("#perto-toggle", (b) => b.getAttribute("aria-pressed")), "true", "continua ligado com o filtro");
  assert.equal(await pg.$eval("#sort", (s) => s.value), "perto");
  assert.match(await texto(pg, "#result-count"), /do mais perto ao mais longe de você$/);
  assert.ok(numero(await texto(pg, "#result-count")) < total, "só os que valem agora");
  const dist = (await textos(pg, "#grid .ticket .loc .dist [aria-hidden]")).map(km);
  for (let i = 1; i < dist.length; i++) assert.ok(dist[i] >= dist[i - 1] - 0.05);
});

test('"Perto de mim" sem localização usa o bairro já escolhido; sem bairro, abre a aba Onde', async () => {
  let pg = await abrir({ data: "2026-11-17T12:30:00", prefs: { pertoBairro: "Porto Alegre|Moinhos de Vento" } });
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(800);
  assert.match(await texto(pg, "#toast-msg"), /Usando Moinhos de Vento \(Porto Alegre\)\.$/);
  assert.match(await texto(pg, "#result-count"), /mais longe de Moinhos de Vento \(Porto Alegre\)$/);
  assert.equal(await pg.$eval("#filters", (e) => e.hidden), true, "não abre o painel");
  await pg.context().close();
  pg = await abrir({ data: "2026-11-17T12:30:00" });
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(800);
  assert.equal(await pg.$eval("#filters", (e) => e.hidden), false);
  assert.equal(await pg.$eval("#aba-onde", (b) => b.getAttribute("aria-selected")), "true");
  assert.equal((await focado(pg)).id, "perto-bairro");
});

test("a distância vem com o tempo estimado (a pé até 1,5 km, de carro acima)", async () => {
  const pg = await abrir({ localizacao: PRACA_DA_MATRIZ });
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(1500);
  const ds = await textos(pg, "#grid .ticket .loc .dist [aria-hidden]");
  assert.match(ds[0], /^≈? ?[\d,]+ k?m · \d+ min a pé$/);
  assert.ok(ds.some((s) => /· ~\d+ min de carro$/.test(s)) || ds.every((s) => km(s) <= 1.5), ds.slice(-3).join(" | "));
  assert.match(await texto(pg, "#grid .ticket .loc .dist .sr-only"), /minutos? a pé\.$/);
});

test("geo.json só é baixado quando algo usa distância ou bairro", async () => {
  const pg = await abrir();
  const pedidos = [];
  pg.on("request", (r) => { if (r.url().endsWith("/geo.json")) pedidos.push(r.url()); });
  await pg.reload();
  await pg.waitForSelector(".ticket");
  await pg.waitForTimeout(400);
  assert.equal(pedidos.length, 0, "abertura comum não baixa as coordenadas");
  await aba(pg, "onde");
  await pg.waitForTimeout(300);
  assert.equal(pedidos.length, 1);
  assert.ok(await pg.$$eval("#perto-bairro option", (o) => o.length) > 10);
});

// "Meus lugares": ponto de partida pessoal, lido da área privada do banco (coordenada de teste, não real)
const LUGARES = { lugares: [{ id: "casa", nome: "Casa", lat: -29.9177, lng: -51.1836 }] };

test('"Meus lugares" aparece primeiro no seletor, ordena a partir dele e fica salvo', async () => {
  let pg = await abrir({ data: "2026-11-17T12:30:00", lugares: LUGARES });
  await aba(pg, "onde");
  await pg.waitForTimeout(300);
  const grupos = await pg.$$eval("#perto-bairro optgroup", (gs) => gs.map((g) => g.label));
  assert.equal(grupos[0], "Meus lugares");
  assert.equal(await pg.$eval("#perto-bairro", (s) => s.getAttribute("aria-label")), "Perto de um dos seus lugares ou de um bairro");
  await pg.selectOption("#perto-bairro", "lugar:casa");
  await espera(pg, 200);
  assert.match(await texto(pg, "#result-count"), /do mais perto ao mais longe de Casa$/);
  const prefs = await pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:prefs:v1")));
  assert.equal(prefs.pertoBairro, "lugar:casa");
  // a primeira distância é a de um cupom em Canoas, perto do ponto
  const d = await textos(pg, "#grid .ticket .loc .dist > span[aria-hidden]");
  assert.ok(km(d[0]) < 3, `primeira distância: ${d[0]}`);
  await pg.reload();
  await pg.waitForSelector(".ticket");
  await pg.waitForTimeout(800);
  assert.match(await texto(pg, "#result-count"), /mais longe de Casa$/, "volta com o lugar escolhido");
  assert.deepEqual(pg.erros, []);
});

test('"Perto de mim" sem localização e sem bairro usa o primeiro lugar salvo', async () => {
  const pg = await abrir({ data: "2026-11-17T12:30:00", lugares: LUGARES });
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(800);
  assert.match(await texto(pg, "#toast-msg"), /Usando Casa\.$/);
  assert.match(await texto(pg, "#result-count"), /mais longe de Casa$/);
  assert.equal(await pg.$eval("#filters", (e) => e.hidden), true, "não abre o painel");
});

test('"Perto de mim" combina com o que já está escolhido: Aceita em feriados e depois Perto', async () => {
  const pg = await abrir({ localizacao: PRACA_DA_MATRIZ, data: "2026-11-18T05:10:00" });
  await aba(pg, "quando");
  await pg.click('[data-aceita="feriados"]');
  await fecharFiltros(pg);
  await espera(pg, 200);
  const antes = numero(await texto(pg, "#result-count"));
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(1200);
  assert.equal(await pg.$eval("#perto-toggle", (b) => b.getAttribute("aria-pressed")), "true");
  assert.equal(await pg.$eval("#sort", (s) => s.value), "perto");
  assert.match(await texto(pg, "#ativos"), /feriados/i, "o filtro continua ativo");
  assert.equal(numero(await texto(pg, "#result-count")), antes, "os mesmos cupons, só em outra ordem");
  assert.match(await texto(pg, "#result-count"), /do mais perto ao mais longe de você$/);
  assert.match(await texto(pg, "#toast-msg"), /^Com a busca e os filtros que já estavam/);
  const ids = await pg.$$eval("#grid .ticket", (t) => t.map((x) => x.dataset.id));
  assert.ok(await pg.evaluate((ids) => ids.every((id) => window.__docs.find((d) => d.id === id).feriados === true), ids), "só os que aceitam em feriados");
  const d = (await textos(pg, "#grid .ticket .loc .dist > span[aria-hidden]")).map(km);
  assert.deepEqual(d.slice(0, 10), [...d.slice(0, 10)].sort((a, b) => a - b));
  // outro toque: volta à ordem padrão e o filtro fica
  await pg.click("#perto-toggle");
  await espera(pg, 200);
  assert.equal(await pg.$eval("#sort", (s) => s.value), "app");
  assert.equal(numero(await texto(pg, "#result-count")), antes);
  assert.match(await texto(pg, "#ativos"), /feriados/i);
  assert.deepEqual(pg.erros, []);
});

test('"Perto de mim" mantém busca e Favoritos; sem nada escolhido, ordena todos (abertos ou fechados)', async () => {
  const pg = await abrir({ localizacao: PRACA_DA_MATRIZ, data: "2026-11-18T05:10:00" });
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(1200);
  assert.match(await texto(pg, "#result-count"), /^\d+ cupons disponíveis, do mais perto ao mais longe de você$/);
  assert.ok(numero(await texto(pg, "#result-count")) > 500, "todos os disponíveis, mesmo de madrugada");
  assert.equal(await pg.$eval("#agora-toggle", (b) => b.getAttribute("aria-pressed")), "false", "não liga Vale agora");
  await pg.click("#fav-toggle");
  await pg.fill("#q", "pizza"); await espera(pg, 300);
  assert.equal(await pg.$eval("#perto-toggle", (b) => b.getAttribute("aria-pressed")), "true", "busca e Favoritos não desligam o Perto");
  assert.equal(await pg.$eval("#q", (i) => i.value), "pizza");
  assert.equal(await pg.$eval("#fav-toggle", (b) => b.getAttribute("aria-pressed")), "true");
  const d = (await textos(pg, "#grid .ticket .loc .dist > span[aria-hidden]")).map(km);
  assert.ok(d.length > 1);
  assert.deepEqual(d, [...d].sort((a, b) => a - b));
  assert.deepEqual(pg.erros, []);
});

test("geo.json compacto (o publicado) dá a mesma ordem e as mesmas distâncias do original", async () => {
  const fs = require("fs"), path = require("path");
  const { RAIZ } = require("./lib/pagina");
  const P = { endereco: "e", rua: "r", bairro: "b", cidade: "c" };
  const orig = JSON.parse(fs.readFileSync(path.join(RAIZ, "data", "geo.json"), "utf8"));
  const geoJson = JSON.stringify(Object.fromEntries(Object.entries(orig).map(([k, v]) => [k, [Math.round(v.lat * 1e5) / 1e5, Math.round(v.lng * 1e5) / 1e5, P[v.precisao]]])));
  const lista = async (o) => {
    const pg = await abrir({ localizacao: PRACA_DA_MATRIZ, ...o });
    await ordenar(pg, "perto");
    await pg.waitForTimeout(1500);
    const r = await pg.$$eval("#grid .ticket", (ts) => ts.map((t) => `${t.dataset.id} ${t.querySelector(".loc .dist [aria-hidden]")?.textContent || ""}`));
    await pg.context().close();
    return r;
  };
  const [a, b] = [await lista({}), await lista({ geoJson })];
  assert.ok(a.length >= 20);
  assert.deepEqual(b, a);
});

test("reabrindo com \"Mais perto\" pelo GPS: a lista já sai na ordem guardada, antes de as coordenadas chegarem", async () => {
  const pg = await abrir({ localizacao: PRACA_DA_MATRIZ });
  await pg.click("#perto-toggle");
  await pg.waitForTimeout(2000); // ordem e lista guardadas no aparelho
  const antes = (await pg.$$eval("#grid .ticket", (t) => t.map((x) => x.dataset.id))).slice(0, 8);
  // reabre com o banco e o geo.json demorando: a primeira tela vem da lista guardada
  pg.__atrasoGeo = 4000;
  await pg.addInitScript("window.__atrasoBanco = 3000");
  await pg.reload();
  await pg.waitForSelector(".ticket", { timeout: 1500 });
  const primeira = (await pg.$$eval("#grid .ticket", (t) => t.map((x) => x.dataset.id))).slice(0, 8);
  assert.deepEqual(primeira, antes, "mesma ordem antes de geo.json chegar");
  assert.match(await texto(pg, "#result-count"), /do mais perto ao mais longe de você/, "o ponto de partida (última posição do GPS) foi lembrado");
  await pg.waitForTimeout(4500);
  const depois = (await pg.$$eval("#grid .ticket", (t) => t.map((x) => x.dataset.id))).slice(0, 8);
  assert.deepEqual(depois, antes, "com as coordenadas, a ordem de verdade é a mesma");
});

test('a menos de 1 km, mas arredondando para 1000 m, a distância diz "1 km"', async () => {
  // um cupom de uma unidade só, com a localização a 980 m dele, ao norte
  const geo = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "data", "geo.json"), "utf8"));
  const c = require("./lib/pagina").cupons().find((d) => !d.usado && d.unidade?.endereco && !(d.outrasUnidades || []).length && geo[`${d.unidade.endereco}|${d.unidade.bairro || ""}|${d.unidade.cidade || ""}`]?.precisao === "endereco");
  const g = geo[`${c.unidade.endereco}|${c.unidade.bairro || ""}|${c.unidade.cidade || ""}`];
  const pg = await abrir({ localizacao: { latitude: g.lat + 0.98 / 111.195, longitude: g.lng } });
  await pg.click("#perto-toggle");
  await espera(pg, 600);
  await pg.fill("#q", c.nome); await espera(pg, 300);
  const dist = await pg.$eval(`.ticket[data-id="${c.id}"] .dist`, (e) => [e.querySelector("[aria-hidden]").textContent, e.querySelector(".sr-only").textContent]);
  assert.match(dist[0], /^1 km · /, dist[0]);
  assert.match(dist[1], /^A 1 quilômetros? de /, dist[1]);
});

// Vigésima segunda rodada de estresse (01/12/2026): ponto de partida que deixa de existir com a página aberta
test("lugar escolhido apagado em outro aparelho: sai o ponto, \"Mais perto\" volta à ordem padrão, também ao recarregar", async () => {
  const pg = await abrir({ data: "2026-11-17T12:30:00", lugares: { lugares: [...LUGARES.lugares, { id: "trab", nome: "Trabalho", lat: -30.02, lng: -51.18 }] } });
  await aba(pg, "onde");
  await pg.waitForTimeout(300);
  await pg.selectOption("#perto-bairro", "lugar:casa");
  await espera(pg, 200);
  assert.match(await texto(pg, "#result-count"), /mais longe de Casa$/);
  await pg.evaluate(() => { window.__lugares.lugares = window.__lugares.lugares.filter((l) => l.id !== "casa"); window.__lugaresSnap(); });
  await espera(pg, 300);
  const estado = () => pg.evaluate(() => ({ sort: document.getElementById("sort").value, sel: document.getElementById("perto-bairro").value, prefs: JSON.parse(localStorage.getItem("cupons-em-dobro:prefs:v1")) }));
  let e = await estado();
  assert.equal(e.sort, "app", "ordem padrão (antes ficava \"Mais perto\" sem ponto)");
  assert.equal(e.sel, "");
  assert.ok(!e.prefs.pertoBairro && e.prefs.sort === "app", "preferência gravada sem o lugar");
  assert.doesNotMatch(await texto(pg, "#result-count"), /mais perto/);
  await pg.reload();
  await pg.waitForSelector(".ticket");
  await pg.waitForTimeout(600);
  assert.equal((await estado()).sort, "app");
  assert.deepEqual(pg.erros, []);
});

test("bairro escolhido que fica sem cupom: sai o ponto (o seletor ficava em branco com a lista ainda pelo bairro)", async () => {
  const pg = await abrir();
  await aba(pg, "onde");
  const valor = await pg.$$eval("#perto-bairro option", (os) => os.find((o) => o.textContent === "Moinhos de Vento").value);
  await pg.selectOption("#perto-bairro", valor);
  await espera(pg);
  await pg.click('#f-raio [data-raio="2"]');
  await espera(pg);
  assert.match(await texto(pg, "#result-count"), /Moinhos de Vento/);
  await pg.evaluate((k) => {
    const de = (u) => u && `${u.cidade}|${u.bairro}` === k;
    window.__docs = window.__docs.filter((c) => !de(c.unidade) && !(c.outrasUnidades || []).some(de));
    window.__snap();
  }, valor);
  await espera(pg, 300);
  assert.equal(await pg.$eval("#perto-bairro", (s) => s.value), "");
  assert.equal(await pg.$eval("#sort", (s) => s.value), "app");
  assert.doesNotMatch(await texto(pg, "#result-count"), /Moinhos de Vento/);
  assert.match(await texto(pg, "#perto-nota"), /^Use sua localização/);
  assert.deepEqual(pg.erros, []);
});
