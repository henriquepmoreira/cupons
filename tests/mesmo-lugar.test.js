// Aviso de mesmo lugar em outro programa, sugestão de qual usar e "Ver juntos".
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { abrir, fechar, texto, textos, numero, espera, busca, focado, cartoes } = require("./lib/pagina");

after(fechar);
const SPOLETO = '.ticket[data-id="poa-em-dobro--spoleto"]';

test("o cartão resume os outros programas e compara as ofertas", async () => {
  const pg = await abrir({ data: "2026-11-17T12:30:00" });
  await busca(pg, "spoleto");
  const resumo = await texto(pg, `${SPOLETO} .outros summary [aria-hidden]`);
  assert.match(resumo, /^Também em Tour Grande Poa \(\d+ disponíveis\) · Canoas em Dobro \(1 disponível\)/);
  assert.match(resumo, /ofertas diferentes/);
  // o painel só é montado ao abrir
  assert.equal(await pg.$$eval(`${SPOLETO} .outros li`, (x) => x.length), 0);
  await pg.click(`${SPOLETO} .outros summary`);
  await espera(pg);
  const itens = await textos(pg, `${SPOLETO} .outros li`);
  assert.ok(itens.length >= 2);
  assert.ok(itens.every((t) => /Mesma oferta:|Oferta diferente:/.test(t)));
  assert.ok(itens.some((t) => t.includes("(mesma unidade)")));
});

test("sugere usar primeiro o do plano que vence antes", async () => {
  const pg = await abrir({ data: "2026-11-17T12:30:00" });
  await busca(pg, "trigo pizzaria");
  const doPoa = await texto(pg, '.ticket[data-id="poa-em-dobro--trigo-pizzaria"] .outros .sug');
  assert.match(doPoa, /^Use primeiro o do Tour Grande Poa: vence em 05\/03\/27, \d+ dias antes deste\./);
  const doTour = await texto(pg, '.ticket[data-id="tour-grande-poa--trigo-pizzaria"] .outros .sug');
  assert.match(doTour, /^Use este primeiro: o Tour Grande Poa vence em 05\/03\/27/);
});

test("Ver juntos mostra o grupo inteiro e Voltar devolve o foco", async () => {
  const pg = await abrir({ data: "2026-11-17T12:30:00" });
  await busca(pg, "spoleto");
  await pg.click(`${SPOLETO} .outros summary`);
  await espera(pg);
  await pg.click(`${SPOLETO} [data-act=grupo]`);
  await espera(pg);
  assert.match(await texto(pg, "#result-count"), /cupons de Spoleto e do mesmo lugar nos outros programas/);
  assert.ok((await cartoes(pg)) >= 3);
  assert.equal((await focado(pg)).card, "poa-em-dobro--spoleto");
  await pg.click("#grupo-sair");
  await espera(pg);
  const f = await focado(pg);
  assert.equal(f.card, "poa-em-dobro--spoleto");
  assert.match(f.texto, /^Ver os \d+ juntos/);
});

test("ao marcar como usado, o aviso diz onde ainda tem", async () => {
  const pg = await abrir({ data: "2026-11-17T12:30:00" });
  await busca(pg, "spoleto");
  await pg.click(`${SPOLETO} [data-act=use]`);
  await espera(pg);
  assert.match(await texto(pg, "#toast-msg"), /^Spoleto: marcado como usado\. Ainda tem no Tour Grande Poa e no Canoas em Dobro\.$/);
  const escritas = await pg.evaluate(() => window.__escritas);
  // marcaEm: a hora da marca vai junto (a outra carteira aberta não carimba antes dela)
  // emU: a hora da marca vai junto (a outra carteira aberta não carimba antes dela)
  assert.deepEqual(escritas.at(-1), { id: "poa-em-dobro--spoleto", patch: { usado: true, usadoEm: "2026-11-17", emU: escritas.at(-1).patch.emU } });
  assert.match(escritas.at(-1).patch.emU, /^2026-11-17T/);
});

// pares confirmados pelo dono em 30/11/2026: o mesmo lugar com nomes que a regra não junta, e nomes iguais em lugares diferentes
test("mesmo lugar com nomes diferentes se juntam; Porto Burger do Poa e do Canoas não", async () => {
  const pg = await abrir({ prefs: { lista: "completa", status: "todos" } });
  const outros = async (id) => pg.evaluate((id) => { const t = document.querySelector(`.ticket[data-id="${id}"]`); return t ? !!t.querySelector("[data-outros]") : null; }, id);
  for (const [q, id] of [["Mais1Café", "poa-em-dobro--mais1cafe"], ["Sharin", "poa-em-dobro--sharin"], ["La Chiviteria", "poa-em-dobro--la-chiviteria"],
    ["Viva Cafeteria", "canoas-em-dobro--viva-cafeteria"], ["Pizzaria Chiaia", "canoas-em-dobro--pizzaria-chiaia"], ["Up Beer", "canoas-em-dobro--up-beer"]]) {
    await busca(pg, q);
    assert.equal(await outros(id), true, `${q}: "Também em…"`);
  }
  await busca(pg, "Porto Burger");
  while (await pg.$("#mais:not([hidden]) #mais-btn")) { await pg.click("#mais-btn"); await espera(pg, 100); } // 53 resultados
  assert.equal(await outros("poa-em-dobro--porto-burger"), false, "Porto Burger do Poa sozinho");
  assert.equal(await outros("canoas-em-dobro--porto-burger"), false, "Porto Burger do Canoas (Guaíba) sozinho");
});

test("Porto Burger do Poa e do Canoas não se juntam nem por tabela (um terceiro com o mesmo nome no Tour)", async () => {
  const pg = await abrir({ ajustar: (docs) => {
    const base = docs.find((d) => d.programa === "tour-grande-poa");
    docs.push({ ...base, id: "tour-grande-poa--porto-burger-moinhos", slug: "porto-burger-moinhos", nome: "Porto Burger - Moinhos", ordem: 999, usado: false, favorito: false });
  } });
  await busca(pg, "Porto Burger");
  const ver = async (id) => { await pg.click(`.ticket[data-id="${id}"] [data-outros] > summary`); await espera(pg, 100); await pg.click(`.ticket[data-id="${id}"] [data-act="grupo"]`); await espera(pg, 150); const ids = await pg.$$eval("#grid .ticket", (t) => t.map((x) => x.dataset.id)); await pg.click("#grupo-sair"); await espera(pg, 150); return ids; };
  const doTour = await ver("tour-grande-poa--porto-burger-moinhos");
  assert.ok(doTour.length === 2, `o do Tour junta com um só: ${doTour}`);
  assert.ok(!(doTour.includes("poa-em-dobro--porto-burger") && doTour.includes("canoas-em-dobro--porto-burger")), "Poa e Canoas juntos por tabela");
  assert.deepEqual(pg.erros, []);
});

test("sugestão de uso compara com este cartão: dois do Tour na mesma unidade não dão \"vencem quase juntos\"", async () => {
  const pg = await abrir({ data: "2026-11-20T12:00:00" });
  await busca(pg, "Spoleto");
  const sug = await pg.$eval('.ticket[data-id="poa-em-dobro--spoleto"] [data-outros] .sug', (e) => e.querySelector("[aria-hidden]")?.textContent || e.textContent);
  assert.match(sug, /^Use primeiro o do Tour Grande Poa: vence em 05\/03\/27, 31 dias antes deste\./, sug);
});

test('"Ver os N juntos" conta o grupo inteiro, também os do mesmo programa (Spoleto: 4 do Tour)', async () => {
  const pg = await abrir({ prefs: { lista: "completa", status: "todos" } });
  await busca(pg, "Spoleto Iguatemi");
  const id = "tour-grande-poa--spoleto-iguatemi";
  await pg.click(`.ticket[data-id="${id}"] [data-outros] > summary`);
  await espera(pg, 100);
  const n = numero(await texto(pg, `.ticket[data-id="${id}"] [data-act="grupo"]`));
  await pg.click(`.ticket[data-id="${id}"] [data-act="grupo"]`);
  await espera(pg, 200);
  assert.equal(await cartoes(pg), n);
  assert.equal(numero(await texto(pg, "#result-count")), n);
});

test('cupom apagado no banco com o "Ver juntos" dele aberto: volta à lista (não "Nada encontrado")', async () => {
  const pg = await abrir({ prefs: { lista: "completa", status: "todos" } });
  await busca(pg, "Spoleto");
  const id = "tour-grande-poa--spoleto-iguatemi";
  await pg.click(`.ticket[data-id="${id}"] [data-outros] > summary`);
  await espera(pg, 100);
  await pg.click(`.ticket[data-id="${id}"] [data-act="grupo"]`);
  await espera(pg, 200);
  await pg.evaluate((id) => { window.__docs.splice(window.__docs.findIndex((d) => d.id === id), 1); window.__snap(); }, id);
  await espera(pg, 300);
  assert.equal(await pg.$eval("#grupo-sair", (e) => e.hidden), true, "saiu do Ver juntos");
  assert.ok(await cartoes(pg) > 0, "a busca Spoleto continua com os outros");
  assert.equal(await pg.$(`.ticket[data-id="${id}"]`), null);
  assert.deepEqual(pg.erros, []);
});
