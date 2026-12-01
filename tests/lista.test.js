// Lotes de 40 cartões, cartões reaproveitados e painéis montados ao abrir.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { abrir, fechar, aba, fecharFiltros, texto, textos, numero, espera, busca, focado, cartoes, ordenar, compacta } = require("./lib/pagina");

after(fechar);

test('mostra 40 cartões e "Mostrar mais" leva o foco ao primeiro novo', async () => {
  const pg = await abrir();
  assert.equal(await cartoes(pg), 40);
  assert.match(await texto(pg, "#mais-btn"), /^Mostrar mais 40 cupons \(40 de \d+\)$/);
  const quadragesimoPrimeiro = await pg.evaluate(() => document.querySelectorAll("#grid .ticket").length);
  await pg.click("#mais-btn");
  await espera(pg);
  assert.equal(await cartoes(pg), 80);
  const f = await focado(pg);
  assert.equal(f.card, await pg.$eval("#grid .ticket:nth-child(41)", (e) => e.dataset.id));
  assert.match(f.cls, /tname/);
  assert.equal(quadragesimoPrimeiro, 40);
});

test("usar, favoritar e atualizar o banco mantêm o lote; buscar volta ao primeiro", async () => {
  const pg = await abrir();
  await pg.click("#mais-btn");
  await espera(pg);
  await pg.click("#grid .ticket:nth-child(50) [data-act=use]");
  await espera(pg);
  assert.equal(await cartoes(pg), 80);
  await pg.click("#grid .ticket:nth-child(60) .heart");
  await pg.evaluate(() => window.__snap());
  await espera(pg);
  assert.equal(await cartoes(pg), 80);
  await busca(pg, "a");
  assert.equal(await cartoes(pg), 40);
  await busca(pg, "spoleto");
  assert.equal(await pg.$eval("#mais", (e) => e.hidden), true, "sem botão quando tudo cabe");
});

test("favoritar não recria a lista nem tira o foco do coração", async () => {
  const pg = await abrir();
  await pg.evaluate(() => { window.__primeiro = document.querySelector("#grid .ticket:nth-child(2)"); });
  await pg.focus("#grid .ticket:nth-child(5) .heart");
  await pg.keyboard.press("Enter");
  await espera(pg);
  assert.equal(await pg.evaluate(() => document.querySelector("#grid .ticket:nth-child(2)") === window.__primeiro), true, "cartão que não mudou é o mesmo elemento");
  const f = await focado(pg);
  assert.match(f.cls, /heart/);
  assert.equal(await pg.$eval("#grid .ticket:nth-child(5) .heart", (b) => b.getAttribute("aria-pressed")), await pg.evaluate(() => String(window.__docs.find((d) => d.id === document.querySelector("#grid .ticket:nth-child(5)").dataset.id).favorito)));
});

test("painel de detalhes é montado ao abrir, no mesmo cartão, e continua aberto", async () => {
  const pg = await abrir();
  const card = pg.locator("#grid .ticket").first();
  await card.evaluate((e) => { window.__card = e; });
  assert.equal(await card.evaluate((e) => e.querySelector(".det:not(.outros) .det-body").childElementCount), 0);
  await card.locator(".det:not(.outros) summary").click();
  await espera(pg);
  assert.ok(await card.evaluate((e) => e.querySelector(".det:not(.outros) .det-body").childElementCount) > 0);
  assert.equal(await pg.evaluate(() => document.querySelector("#grid .ticket") === window.__card), true);
  assert.match((await focado(pg)).texto, /^Regras, horários e endereço/);
  await pg.click("#fav-toggle");
  await pg.click("#fav-toggle");
  await espera(pg);
  assert.equal(await pg.$eval("#grid .ticket .det:not(.outros)", (d) => d.open && d.querySelector(".det-body").childElementCount > 0), true);
});

test("ordem por categoria agrupa e respeita o lote", async () => {
  const pg = await abrir();
  await ordenar(pg, "categoria");
  await espera(pg);
  assert.equal(await cartoes(pg), 40);
  assert.ok(await pg.$$eval(".group", (g) => g.length) >= 1);
  await ordenar(pg, "app");
  await espera(pg);
  assert.equal(await pg.$$eval(".group", (g) => g.length), 0);
  assert.equal(await pg.$$eval("#grid > .ticket", (t) => t.length), 40);
});

test("várias unidades com horário: a etiqueta conta em quantas vale (Mark, horários reais de 17/11)", async () => {
  const card = '.ticket[data-id="tour-grande-poa--mark-harmonia"]';
  let pg = await abrir({ data: "2026-11-17T12:30:00" }); // terça: as três unidades valem
  await busca(pg, "harmonia");
  assert.equal(await texto(pg, `${card} .tag.hoje [aria-hidden]`), "Hoje em 3 de 3 unidades");
  await pg.context().close();
  pg = await abrir({ data: "2026-11-18T12:30:00" }); // quarta: a unidade Auxiliadora não vale
  await busca(pg, "harmonia");
  assert.equal(await texto(pg, `${card} .tag.hoje [aria-hidden]`), "Hoje em 2 de 3 unidades");
  await pg.click(`${card} .det:not(.outros) summary`);
  await espera(pg);
  assert.equal(await pg.$$eval(`${card} .det-body table.hor`, (t) => t.length), 3, "uma tabela por unidade");
});

test("várias unidades com só um horário conhecido: a etiqueta diz qual unidade", async () => {
  // simula o Mark antes dos prints com os horários das outras unidades
  const pg = await abrir({
    data: "2026-11-17T12:30:00", // terça
    ajustar: (docs) => { for (const u of docs.find((d) => d.slug === "mark-harmonia").outrasUnidades) u.horarios = null; },
  });
  await busca(pg, "harmonia");
  const card = '.ticket[data-id="tour-grande-poa--mark-harmonia"]';
  assert.equal(await texto(pg, `${card} .tag.hoje [aria-hidden]`), "Hoje 18:00–23:00 (Praia de Belas)");
  assert.match(await texto(pg, `${card} .tag.hoje .sr-only`), /na unidade Praia de Belas\. Os horários das outras unidades não estão cadastrados\.$/);
  assert.match(await texto(pg, `${card} .loc`), /3 unidades/);
  await pg.click(`${card} .det:not(.outros) summary`);
  await espera(pg);
  const notas = await pg.$$eval(`${card} .det-body .fnote`, (xs) => xs.map((x) => x.textContent));
  assert.equal(notas.filter((t) => t === "Dias e horários desta unidade ainda não cadastrados.").length, 2);
});

test("lista compacta: uma linha por cupom, expandir mostra o cartão completo, e fica lembrada", async () => {
  const pg = await abrir({ largura: 390 });
  const alturaNormal = await pg.$eval("#grid .ticket", (t) => t.getBoundingClientRect().height);
  await compacta(pg);
  await espera(pg);
  assert.equal(await pg.$eval("#compacto-toggle", (b) => b.getAttribute("aria-pressed")), "true");
  const card = pg.locator("#grid .ticket").first();
  const alturaCompacta = await card.evaluate((t) => t.getBoundingClientRect().height);
  assert.ok(alturaCompacta < alturaNormal * 0.6, `${Math.round(alturaCompacta)} px x ${Math.round(alturaNormal)} px`);
  assert.equal(await card.evaluate((t) => getComputedStyle(t.querySelector(".tfoot")).display), "none");
  // quantos cupons cabem numa tela, rolando até o começo da lista
  await pg.evaluate(() => document.querySelector("#grid .ticket").scrollIntoView({ block: "start" }));
  await pg.waitForTimeout(100);
  const porTela = await pg.evaluate(() => [...document.querySelectorAll("#grid .ticket")].filter((t) => { const r = t.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }).length);
  assert.ok(porTela >= 5, `${porTela} cupons inteiros numa tela`);
  // o mesmo cartão (sem recriar) só troca de classe
  await card.evaluate((t) => { window.__c = t; });
  await card.locator('[data-act="expandir"]').click();
  await espera(pg);
  assert.equal(await card.evaluate((t) => t.classList.contains("expandido")), true);
  assert.equal(await card.evaluate((t) => getComputedStyle(t.querySelector(".tfoot")).display !== "none"), true, "Marcar como usado aparece");
  assert.equal(await pg.evaluate(() => document.activeElement.dataset.act), "expandir");
  assert.equal(await card.locator('[data-act="expandir"]').getAttribute("aria-expanded"), "true");
  await pg.reload();
  await pg.waitForSelector(".ticket");
  await pg.waitForTimeout(300);
  assert.equal(await pg.$eval("#grid", (g) => g.classList.contains("compacto")), true, "lembrada depois de recarregar");
});

test("lista compacta é o padrão, também para quem tinha a escolha antiga gravada; a completa fica lembrada", async () => {
  for (const prefs of [undefined, { compacto: false, sort: "app" }]) {
    const pg = await abrir({ compacta: true, prefs });
    assert.equal(await pg.$eval("#grid", (g) => g.classList.contains("compacto")), true, `compacta com ${JSON.stringify(prefs)}`);
    await pg.context().close();
  }
  const pg = await abrir({ compacta: true });
  await compacta(pg); // desliga
  assert.equal(await pg.$eval("#grid", (g) => g.classList.contains("compacto")), false);
  await pg.reload(); await pg.waitForSelector(".ticket"); await pg.waitForTimeout(300);
  assert.equal(await pg.$eval("#grid", (g) => g.classList.contains("compacto")), false, "completa lembrada depois de recarregar");
});

test("nada encontrado: sugere qual filtro tirar e aplica com um toque", async () => {
  const pg = await abrir();
  await aba(pg, "onde");
  await pg.click('#f-shopping button[data-shopping="Iguatemi"]');
  await aba(pg, "quando");
  await pg.click('#f-turno button[data-turno="madrugada"]');
  await fecharFiltros(pg);
  await pg.fill("#q", "pizza");
  await pg.waitForTimeout(250);
  assert.equal(await pg.$$eval("#grid .ticket", (t) => t.length), 0);
  const sug = await pg.$$eval("#grid .sugestoes button", (bs) => bs.map((b) => [b.dataset.remove, b.textContent.replace(/\s+/g, " ").trim()]));
  assert.ok(sug.length >= 1);
  assert.ok(sug.every(([, t]) => /^Sem .+ \d+ cupo(m|ns)$/.test(t)), JSON.stringify(sug));
  const [chave, texto0] = sug[0];
  const n = Number(texto0.match(/(\d+) cupo/)[1]);
  await pg.click(`#grid .sugestoes button[data-remove="${chave}"]`);
  await espera(pg);
  assert.equal(numero(await texto(pg, "#result-count")), n);
  assert.equal(await pg.evaluate(() => document.activeElement.id), "result-count");
});

test("recarregar a aba volta ao mesmo ponto da lista (mesmos filtros)", async () => {
  const pg = await abrir({ largura: 390 });
  await pg.click("#mais-btn");
  await espera(pg);
  await pg.evaluate(() => scrollTo(0, 6000));
  await pg.waitForTimeout(500);
  const y = await pg.evaluate(() => scrollY);
  await pg.reload();
  await pg.waitForSelector(".ticket");
  await pg.waitForTimeout(500);
  assert.equal(await cartoes(pg), 80, "o lote carregado volta");
  assert.ok(Math.abs((await pg.evaluate(() => scrollY)) - y) < 60, "a rolagem volta");
});

test("etiqueta de hoje diz o momento: a partir de, agora até, encerrado (Grazie Mille, quarta 18:00–23:00)", async () => {
  const card = '.ticket[data-id="poa-em-dobro--grazie-mille-pizzaria"]';
  const pg = await abrir({ data: "2026-11-18T12:30:00" });
  await busca(pg, "grazie mille");
  assert.equal(await texto(pg, `${card} .tag.hoje [aria-hidden]`), "Hoje a partir das 18:00");
  assert.equal(await texto(pg, `${card} .tag.hoje .sr-only`), "Vale hoje a partir das 18:00, até as 23:00.");
  // ao voltar para a aba, a etiqueta acompanha a hora
  const volta = async (hora) => {
    await pg.clock.setFixedTime(new Date(`2026-11-18T${hora}:00`));
    await pg.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await espera(pg);
  };
  // a 2 horas ou menos, "abre em breve" com quanto falta
  await volta("16:45");
  assert.equal(await texto(pg, `${card} .tag.breve [aria-hidden]`), "Abre às 18:00 · em 1 h 15");
  assert.equal(await texto(pg, `${card} .tag.breve .sr-only`), "Começa a valer hoje às 18:00, daqui a 1 hora e 15 minutos, até as 23:00.");
  await volta("17:20");
  assert.equal(await texto(pg, `${card} .tag.breve [aria-hidden]`), "Abre às 18:00 · em 40 min");
  await volta("20:00");
  assert.equal(await texto(pg, `${card} .tag.hoje [aria-hidden]`), "Agora · até 23:00");
  assert.equal(await texto(pg, `${card} .tag.hoje .sr-only`), "Vale agora, até as 23:00.");
  await volta("23:00");
  assert.equal(await texto(pg, `${card} .tag.hoje [aria-hidden]`), "Agora · até 23:00", "o minuto final ainda vale, como no filtro Vale agora");
  await volta("23:30");
  assert.equal(await texto(pg, `${card} .tag.off [aria-hidden]`), "Encerrado hoje");
  assert.match(await texto(pg, `${card} .tag.off .sr-only`), /^Hoje já encerrou\. Valia /);
});

test('com "Vale agora", toda etiqueta de uma unidade diz "Agora · até"', async () => {
  for (const hora of ["12:30", "16:00", "23:50", "00:30"]) {
    const pg = await abrir({ data: `2026-11-${hora < "06" ? 19 : 18}T${hora}:00` });
    await pg.click("#agora-toggle");
    await espera(pg);
    const tags = await textos(pg, "#grid .tag.hoje [aria-hidden], #grid .tag.off [aria-hidden]");
    const umaUnidade = tags.filter((t) => !/unidades/.test(t));
    assert.ok(umaUnidade.length > 0, hora);
    assert.deepEqual(umaUnidade.filter((t) => !/^Agora · até \d\d:\d\d$/.test(t)), [], hora);
    await pg.context().close();
  }
});

test('ordenação "Padrão (como no app)" e busca com um × só', async () => {
  const pg = await abrir();
  assert.equal(await pg.$eval('#sort option[value="app"]', (o) => o.textContent), "Padrão (como no app)");
  // o Chrome não informa o estilo desse pseudo-elemento; confere a regra que esconde o × do navegador
  assert.ok(await pg.evaluate(() => [...document.styleSheets].some((ss) => { try { return [...ss.cssRules].some((r) => /::-webkit-search-cancel-button/.test(r.selectorText || "") && r.style.display === "none"); } catch (_) { return false; } })));
  await busca(pg, "pizza");
  assert.equal(await pg.$eval("#q-clear", (b) => b.hidden), false, "o × da página aparece");
});

test("atualização do banco não refaz o agrupamento mesmo lugar; mudar um nome refaz", async () => {
  const pg = await abrir();
  await busca(pg, "spoleto");
  const aviso = () => pg.$$eval("#grid .ticket .outros", (x) => x.length);
  const n = await aviso();
  assert.ok(n > 0);
  await pg.evaluate(() => { window.__docs.find((d) => /spoleto/i.test(d.nome) && d.programa === "tour-grande-poa").nome = "Outro Lugar"; window.__snap(); });
  await espera(pg, 150);
  assert.ok((await aviso()) < n, "o nome novo saiu do grupo");
});

test("topo compacto no celular: título numa linha e a busca perto do topo", async () => {
  for (const largura of [320, 390, 412]) {
    const pg = await abrir({ largura });
    const m = await pg.evaluate(() => ({
      busca: document.querySelector(".toolbar").getBoundingClientRect().top,
      h1: document.querySelector("h1").getBoundingClientRect().height,
      lado: document.documentElement.scrollWidth - innerWidth,
    }));
    assert.ok(m.busca < (largura === 320 ? 240 : 200), `${largura}px: busca a ${Math.round(m.busca)} px do topo (antes 343)`);
    assert.ok(m.h1 < 40, `${largura}px: título numa linha (${Math.round(m.h1)} px)`);
    assert.equal(m.lado, 0, `${largura}px: sem rolagem lateral`);
    await pg.context().close();
  }
});

test("os quatro atalhos da barra cabem inteiros no celular, de 320 a 412 px", async () => {
  for (const largura of [320, 360, 390, 412]) {
    const pg = await abrir({ largura });
    const m = await pg.evaluate(() => {
      const c = document.querySelector(".controls");
      return { sobra: c.scrollWidth - c.clientWidth, fav: document.getElementById("fav-toggle").getBoundingClientRect().right, largura: innerWidth };
    });
    assert.equal(m.sobra, 0, `${largura}px: a linha de atalhos rola de lado (${m.sobra} px a mais)`);
    assert.ok(m.fav <= m.largura - 16, `${largura}px: o coração fica cortado (termina em ${Math.round(m.fav)} px)`);
    await pg.context().close();
  }
});

test("celular: a barra fixa some ao rolar para baixo e volta ao rolar para cima ou com o foco na busca", async () => {
  const pg = await abrir();
  const recolhida = () => pg.$eval(".toolbar", (b) => b.classList.contains("recolhida"));
  const rola = async (y) => { await pg.evaluate((y) => scrollTo(0, y), y); await espera(pg, 60); };
  await rola(200);
  assert.equal(await recolhida(), false, "no começo da página ela fica");
  await rola(900); await rola(1500);
  assert.equal(await recolhida(), true, "rolando para baixo ela some");
  assert.equal(await pg.$eval(".toolbar", (b) => getComputedStyle(b).visibility), "visible", "continua na árvore de acessibilidade");
  await rola(1400);
  assert.equal(await recolhida(), false, "rolando para cima ela volta");
  await rola(2200);
  assert.equal(await recolhida(), true);
  await pg.focus("#q");
  assert.equal(await recolhida(), false, "o foco na busca traz a barra de volta");
  await rola(3000);
  assert.equal(await recolhida(), false, "com o foco dentro dela, não some");
  await pg.context().close();
});

test("computador: a barra fixa nunca some", async () => {
  const pg = await abrir({ largura: 1200 });
  for (const y of [900, 1800, 2700]) { await pg.evaluate((y) => scrollTo(0, y), y); await espera(pg, 60); }
  assert.equal(await pg.$eval(".toolbar", (b) => b.classList.contains("recolhida")), false);
  await pg.context().close();
});

test("lista nova: os primeiros cartões aparecem na hora e o resto do lote logo depois, na ordem certa", async () => {
  const pg = await abrir();
  await pg.click("#filters-toggle");
  const imediato = await pg.evaluate(() => {
    const s = document.getElementById("sort");
    s.value = "az"; s.dispatchEvent(new Event("change", { bubbles: true }));
    return document.querySelectorAll("#grid .ticket").length;
  });
  assert.ok(imediato < 40, `primeira etapa com ${imediato} cartões (antes eram os 40 de uma vez)`);
  await espera(pg, 150);
  const nomes = await textos(pg, "#grid .ticket .tname");
  assert.equal(nomes.length, 40, "o lote inteiro entra logo depois");
  const ordenados = [...nomes].sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base", numeric: true }));
  assert.deepEqual(nomes, ordenados, "na ordem certa");
});

test("ordem por categoria também em duas etapas: contagem final já na primeira, lote inteiro logo depois", async () => {
  const pg = await abrir();
  await pg.click("#filters-toggle");
  const imediato = await pg.evaluate(() => {
    const s = document.getElementById("sort");
    s.value = "categoria"; s.dispatchEvent(new Event("change", { bubbles: true }));
    return { n: document.querySelectorAll("#grid .ticket").length,
      contagens: [...document.querySelectorAll("#grid .group-title > span")].map((e) => e.textContent) };
  });
  assert.ok(imediato.n < 40, `primeira etapa com ${imediato.n} cartões`);
  await espera(pg, 150);
  const depois = await pg.evaluate(() => ({ n: document.querySelectorAll("#grid .ticket").length,
    grupos: [...document.querySelectorAll("#grid section.group")].map((g) => [g.querySelector(".group-title > span").textContent, g.querySelectorAll(".ticket").length]) }));
  assert.equal(depois.n, 40);
  for (const [txt, n] of depois.grupos) assert.equal(parseInt(txt), n, `grupo diz ${txt} e tem ${n}`);
  for (const t of imediato.contagens) assert.ok(depois.grupos.some(([txt]) => txt === t), `contagem ${t} da primeira etapa é a final`);
});

test("lista nova: um redesenho no meio (banco, favorito) monta a lista inteira na hora", async () => {
  const pg = await abrir();
  await pg.click("#filters-toggle");
  const n = await pg.evaluate(() => {
    const s = document.getElementById("sort");
    s.value = "az"; s.dispatchEvent(new Event("change", { bubbles: true }));
    window.__snap();
    return document.querySelectorAll("#grid .ticket").length;
  });
  assert.equal(n, 40);
  await espera(pg, 150);
  assert.equal(await cartoes(pg), 40, "o resto atrasado não duplica nem tira cartões");
});

test('"Voltar ao topo" aparece depois de duas telas, some com aviso na tela e leva o foco ao título', async () => {
  const pg = await abrir();
  const visivel = () => pg.$eval("#topo", (b) => !b.hidden && getComputedStyle(b).display !== "none");
  assert.equal(await visivel(), false, "no começo da página não aparece");
  await pg.click("#mais-btn"); await espera(pg, 100);
  await pg.evaluate(() => scrollTo(0, innerHeight * 3)); await espera(pg, 100);
  assert.equal(await visivel(), true, "depois de duas telas aparece");
  await pg.$eval("#toast", (t) => { t.hidden = false; });
  assert.equal(await visivel(), false, "some enquanto há aviso no mesmo canto");
  await pg.$eval("#toast", (t) => { t.hidden = true; });
  await pg.click("#topo");
  await pg.waitForFunction(() => scrollY === 0, null, { timeout: 3000 });
  assert.equal(await pg.evaluate(() => document.activeElement.tagName), "H1", "foco no título");
  await espera(pg, 100);
  assert.equal(await visivel(), false, "no topo, o botão some");
});

test("320 px: números do topo numa linha e texto de exemplo da busca curto; em 360 px, o longo", async () => {
  for (const [largura, exemplo] of [[320, "Lugar, prato ou bairro"], [360, "Busque lugar, prato ou bairro"], [390, "Busque lugar, prato ou bairro"]]) {
    const pg = await abrir({ largura });
    const m = await pg.evaluate(() => ({
      linhas: new Set([...document.querySelectorAll(".stats .stat")].map((e) => Math.round(e.getBoundingClientRect().top))).size,
      exemplo: document.getElementById("q").placeholder,
      lado: document.documentElement.scrollWidth - innerWidth,
    }));
    assert.equal(m.linhas, 1, `${largura}px: números em ${m.linhas} linhas`);
    assert.equal(m.exemplo, exemplo);
    assert.equal(m.lado, 0);
    await pg.context().close();
  }
});

// bloco "Valendo agora" (topo da lista)
const LUGARES_AGORA = { lugares: [{ id: "casa", nome: "Casa", lat: -30.0256, lng: -51.2085 }] };

test('"Valendo agora" mostra até 5 cupons que valem neste minuto e abre o escolhido', async () => {
  const { abrir: abrir2, texto: texto2 } = require("./lib/pagina");
  const pg = await abrir2({ data: "2026-11-18T12:30:00" });
  assert.equal(await pg.$eval("#agora", (e) => e.hidden), false);
  const itens = await pg.$$eval("#agora ol:not([aria-label]) .agora-item", (b) => b.length);
  assert.ok(itens > 0 && itens <= 5, `itens: ${itens}`);
  assert.match(await texto2(pg, "#agora-h"), /valendo agora/i);
  const id = await pg.$eval("#agora .agora-item", (b) => b.dataset.agora);
  await pg.click("#agora .agora-item");
  await pg.waitForTimeout(200);
  assert.equal(await pg.$$eval("#grid .ticket", (t) => t.length) >= 1, true);
  assert.equal(await pg.$eval("#grid .ticket", (t) => t.dataset.id), id);
  assert.equal(await pg.$eval("#grupo-sair", (b) => b.hidden), false, "tem Voltar à lista");
  assert.equal(await pg.$eval("#agora", (e) => e.hidden), true, "o bloco some enquanto mostra um cupom");
  await pg.click("#grupo-sair");
  await pg.waitForTimeout(200);
  assert.equal(await pg.$eval("#agora", (e) => e.hidden), false);
  assert.deepEqual(pg.erros, []);
});

test('"Valendo agora" com ponto de partida lista do mais perto ao mais longe; some com busca', async () => {
  const { abrir: abrir2, texto: texto2, busca: busca2 } = require("./lib/pagina");
  const pg = await abrir2({ data: "2026-11-18T12:30:00", lugares: LUGARES_AGORA, prefs: { pertoBairro: "lugar:casa" } });
  await pg.waitForTimeout(800);
  assert.match(await texto2(pg, "#agora-h"), /perto de Casa/);
  const km = await pg.$$eval("#agora .agora-item .km > span[aria-hidden]", (s) => s.map((x) => x.textContent));
  const n = km.map((s) => { const m = s.match(/([\d,]+)\s*(km|m)/); return Number(m[1].replace(",", ".")) / (m[2] === "m" ? 1000 : 1); });
  assert.deepEqual(n, [...n].sort((a, b) => a - b), `em ordem: ${km}`);
  await busca2(pg, "pizza");
  assert.equal(await pg.$eval("#agora", (e) => e.hidden), true);
});

test('"Valendo agora" fica escondido de madrugada, quando nada vale nem abre na próxima hora', async () => {
  const { abrir: abrir2 } = require("./lib/pagina");
  const pg = await abrir2({ data: "2026-11-18T04:30:00" });
  assert.equal(await pg.$eval("#agora", (e) => e.hidden), true);
});

test('"Daqui a pouco": o que abre na próxima hora, com o horário e quanto falta; sozinho quando nada vale ainda', async () => {
  const { abrir: abrir2 } = require("./lib/pagina");
  // 05:10: nada vale, mas há cupons que abrem às 06:00
  let pg = await abrir2({ data: "2026-11-18T05:10:00" });
  assert.equal(await pg.$eval("#agora", (e) => e.hidden), false);
  assert.match(await texto(pg, "#agora-h"), /^Daqui a pouco \d+ cupons? na próxima hora$/);
  assert.match(await texto(pg, "#agora .agora-item .abre [aria-hidden]"), /^abre às 06:00 · em 50 min$/);
  assert.equal(await pg.$("#agora [data-agora-act=todos]"), null, "sem 'Ver todos que valem agora' quando nada vale");
  await pg.context().close();
  // 17:35: os que valem agora e, abaixo, os que abrem até 18:35
  pg = await abrir2({ data: "2026-11-18T17:35:00" });
  assert.match(await texto(pg, "#agora-h"), /valendo agora/i);
  assert.match(await texto(pg, "#agora-breve-h"), /^Daqui a pouco/);
  const quando = await textos(pg, "#agora ol[aria-label='Daqui a pouco'] .abre [aria-hidden]");
  assert.ok(quando.length >= 1 && quando.length <= 3);
  for (const q of quando) { const m = q.match(/em (\d+) min/); assert.ok(m && Number(m[1]) <= 60, q); }
  // tocar abre só aquele cupom, como nos que valem agora
  const id = await pg.$eval("#agora ol[aria-label='Daqui a pouco'] .agora-item", (b) => b.dataset.agora);
  await pg.click("#agora ol[aria-label='Daqui a pouco'] .agora-item");
  await espera(pg, 150);
  assert.ok(await pg.$(`#grid .ticket[data-id="${id}"]`));
});

test("site: com página nova, recarrega sozinho quando a aba vai para segundo plano (e volta ao mesmo ponto)", async () => {
  const pg = await abrir({ site: true });
  await pg.evaluate(() => { window.__marca = 1; scrollTo(0, 600); });
  await espera(pg, 400);
  // o service worker avisa que guardou uma página nova
  await pg.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { tipo: "pagina" } })));
  await espera(pg, 100);
  assert.equal(await pg.evaluate(() => window.__marca), 1, "com a aba visível, nada acontece");
  assert.equal(await pg.$eval("#toast", (t) => t.hidden), true, "sem aviso pedindo para fechar e abrir");
  const nav = pg.waitForEvent("framenavigated");
  await pg.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
  await nav;
  await pg.waitForSelector(".ticket"); await espera(pg, 400);
  assert.equal(await pg.evaluate(() => window.__marca), undefined, "recarregou");
  assert.ok(Math.abs((await pg.evaluate(() => scrollY)) - 600) < 5, "voltou ao mesmo ponto da lista");
});

test("compacta: tocar na linha abre o cartão; tocar no coração não abre", async () => {
  const pg = await abrir({ compacta: true });
  const card = pg.locator("#grid .ticket").first();
  await card.locator(".heart").click();
  await espera(pg);
  assert.equal(await card.evaluate((t) => t.classList.contains("expandido")), false, "o coração só favorita");
  await card.locator(".offer").click();
  await espera(pg);
  assert.equal(await card.evaluate((t) => t.classList.contains("expandido")), true, "tocar no texto abre");
  assert.equal(await card.locator('[data-act="expandir"]').getAttribute("aria-expanded"), "true");
  await card.locator(".offer").click(); // aberto, tocar no texto não fecha (a seta fecha)
  await espera(pg);
  assert.equal(await card.evaluate((t) => t.classList.contains("expandido")), true);
});

test("compacta: ✓ na linha marca como usado sem abrir; Desfazer devolve o foco ao ✓", async () => {
  const pg = await abrir({ compacta: true });
  const { id, nome } = await pg.$eval("#grid .ticket", (t) => ({ id: t.dataset.id, nome: t.querySelector(".tname").textContent }));
  const rapido = pg.locator(`.ticket[data-id="${id}"] [data-act="usar"]`);
  assert.equal(await rapido.getAttribute("aria-label"), `Marcar como usado: ${nome}`);
  await rapido.focus();
  await pg.keyboard.press("Enter");
  await espera(pg, 150);
  assert.equal(await pg.$(`#grid .ticket[data-id="${id}"]`), null, "saiu dos disponíveis");
  assert.ok((await pg.evaluate(() => window.__escritas.at(-1))).patch.usado);
  const f = await focado(pg);
  assert.match(f.cls, /tname/, "foco no nome do cupom vizinho");
  await pg.click("#toast-undo");
  await espera(pg, 150);
  const g = await focado(pg);
  assert.equal(g.card, id);
  assert.equal(await pg.evaluate(() => document.activeElement.dataset.act), "usar", "foco de volta no ✓ (visível na linha)");
});

test("lista completa: o ✓ rápido não aparece nem é lido", async () => {
  const pg = await abrir();
  assert.equal(await pg.$eval("#grid .ticket [data-act=usar]", (b) => getComputedStyle(b).display), "none");
});

test('site: sem banco, "Marcar na carteira ↗" abre o claude.ai em outra aba, nos cartões e no aviso', async () => {
  const { cupons: todos } = require("./lib/pagina");
  const snapshot = { geradoEm: "2026-11-18", cupons: todos() };
  const pg = await abrir({ site: true, semBanco: true, snapshot });
  const link = await pg.$eval("#grid .ticket a.carteira", (a) => ({ href: a.href, alvo: a.target, rotulo: a.getAttribute("aria-label"), txt: a.textContent.trim() }));
  assert.equal(link.href, "https://claude.ai/artifact/6YpmFkzyRmo1QhkfRksYGc");
  assert.equal(link.alvo, "_blank");
  assert.match(link.rotulo, /^Marcar .+ na carteira do claude\.ai \(abre em outra aba\)$/);
  assert.match(link.txt, /^Marcar na carteira/);
  assert.equal(await pg.$("#grid .ticket [data-act=use]"), null, "sem o botão desativado");
  assert.equal(await pg.$eval("#notice a", (a) => a.href), "https://claude.ai/artifact/6YpmFkzyRmo1QhkfRksYGc");
  await pg.context().close();
  // fora do site (cópia sem login do artifact), continua como antes
  const pg2 = await abrir({ semBanco: true, snapshot });
  assert.equal(await pg2.$("#grid .ticket a.carteira"), null);
  assert.equal(await pg2.$("#notice a"), null);
});

test("site: mapa com os cupons da lista, você no centro e \"Ver cupom\" abre o cartão; no artifact não aparece", async () => {
  const { cupons: todos } = require("./lib/pagina");
  const snapshot = { geradoEm: "2026-11-18", cupons: todos() };
  const pg = await abrir({ site: true, semBanco: true, snapshot, localizacao: { latitude: -30.0333, longitude: -51.2303 } });
  await busca(pg, "spoleto");
  await pg.click("#mapa-abrir");
  await pg.waitForSelector("#mapa-area .leaflet-interactive", { timeout: 5000 });
  const info = await texto(pg, "#mapa-info");
  const n = numero(await texto(pg, "#result-count"));
  assert.match(info, /^\d+ cupons? no mapa/);
  assert.ok(numero(info) <= n && numero(info) > 0, `${info} / ${n} na lista`);
  const pontos = await pg.$$eval("#mapa-area path.leaflet-interactive", (p) => p.length);
  assert.ok(pontos >= numero(info), `${pontos} pontos (uma por unidade)`);
  // tocar num ponto mostra o cupom e "Ver cupom" abre só ele na lista
  await pg.$eval("#mapa-area path.leaflet-interactive", (p) => p.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await pg.waitForSelector("#mapa-area .leaflet-popup [data-mapa-ver]");
  const id = await pg.$eval("#mapa-area [data-mapa-ver]", (b) => b.dataset.mapaVer);
  await pg.click("#mapa-area [data-mapa-ver]");
  await espera(pg, 150);
  assert.equal(await pg.$eval("#mapa", (e) => e.hidden), true, "o mapa fecha");
  assert.ok(await pg.$(`#grid .ticket[data-id="${id}"]`));
  await pg.context().close();
  // no artifact (sem a marca do site), nem o botão aparece
  const pg2 = await abrir();
  assert.equal(await pg2.$eval("#mapa-abrir", (b) => b.hidden), true);
});

test("site: no mapa, \"Minha localização\" marca você e \"Seguir\" acompanha a posição até fechar", async () => {
  const { cupons: todos } = require("./lib/pagina");
  const snapshot = { geradoEm: "2026-11-18", cupons: todos() };
  const pg = await abrir({ site: true, semBanco: true, snapshot, localizacao: { latitude: -30.0333, longitude: -51.2303 } });
  await pg.click("#mapa-abrir");
  await pg.waitForSelector("#mapa-area .leaflet-interactive", { timeout: 5000 });
  assert.equal(await pg.$("#mapa-area path.voce"), null, "sem ponto de partida, o mapa não marca você");
  await pg.click("#mapa-local");
  await pg.waitForSelector("#mapa-area path.voce", { timeout: 5000 });
  assert.match(await texto(pg, "#result-count"), /cupons/);
  // seguir: a posição muda e o ponto se move. O Chromium de teste não reenvia a posição a watchPosition
  // quando a localização simulada muda; o teste guarda o retorno e manda a leitura nova ele mesmo.
  await pg.evaluate(() => {
    navigator.geolocation.watchPosition = (ok) => { window.__seguir = ok; ok({ coords: { latitude: -30.0333, longitude: -51.2303 } }); return 7; };
    navigator.geolocation.clearWatch = (id) => { window.__parou = id; };
  });
  await pg.click("#mapa-seguir");
  assert.equal(await pg.getAttribute("#mapa-seguir", "aria-pressed"), "true");
  assert.equal((await texto(pg, "#mapa-seguir")), "Seguir", "o nome não muda; o estado vem de aria-pressed");
  const antes = await pg.$eval("#mapa-area path.voce", (p) => p.getAttribute("d"));
  await pg.evaluate(() => window.__seguir({ coords: { latitude: -30.0270, longitude: -51.2200 } }));
  await pg.waitForFunction((d) => document.querySelector("#mapa-area path.voce")?.getAttribute("d") !== d, antes, { timeout: 5000 });
  // fechar o mapa para de seguir
  assert.match(await texto(pg, "#result-count"), /cupons/);
  await pg.click("#mapa-fechar");
  assert.equal(await pg.getAttribute("#mapa-seguir", "aria-pressed"), "false");
  assert.equal(await pg.evaluate(() => window.__parou), 7, "parou de acompanhar o GPS");
});

// cupom de teste (uma unidade, ou três com horários diferentes) no lugar do primeiro do Poa
const comHorarios = (horarios, outras) => (docs) => {
  const c = docs.find((d) => d.programa === "poa-em-dobro" && !d.usado);
  Object.assign(c, { nome: "Teste Horas", usado: false, favorito: true, feriados: true, datasComemorativas: true, horarios,
    unidade: { endereco: "Rua A, 1", bairro: "Centro Histórico", cidade: "Porto Alegre" }, outrasUnidades: outras || [] });
  return docs;
};
async function cartaoTeste(pg) { await busca(pg, "Teste Horas"); return pg.$eval("#grid .ticket .tags .tag [aria-hidden]", (e) => e.textContent); }

test("de madrugada, a faixa de ontem que passa da meia-noite: o cartão diz \"Agora · até\" (também no dia seguinte ao fim do plano)", async () => {
  // sexta 18:00–04:00, nada no sábado; sábado 01:30
  let pg = await abrir({ data: "2026-11-28T01:30:00", ajustar: comHorarios({ sex: "18:00 - 04:00" }) });
  assert.equal(await cartaoTeste(pg), "Agora · até 04:00");
  await pg.context().close();
  // segunda 05/04/2027 é o último dia do Poa: terça 01:00 ainda vale pela faixa de segunda (como o "Vale agora")
  pg = await abrir({ data: "2027-04-06T01:00:00", ajustar: comHorarios({ seg: "18:00 - 02:00", ter: "18:00 - 02:00" }) });
  await busca(pg, "Teste Horas");
  const tags = await pg.$$eval(`#grid .ticket .tags .tag [aria-hidden]`, (es) => es.map((e) => e.textContent));
  assert.equal(tags[0], "Agora · até 02:00");
  assert.match(tags[1], /^Plano vencido/);
  await pg.context().close();
});

test("\"até\" de quem vale agora: a faixa que termina mais tarde, e \"até 00:00\" vale à meia-noite", async () => {
  // três unidades: 11:00–14:30, 11:00–18:00 e 18:00–23:00; às 12:00 vale até 18:00 (bloco "Valendo agora")
  let pg = await abrir({ data: "2026-12-04T12:00:00", compacta: true, ajustar: (docs) => comHorarios({ sex: "18:00 - 23:00" }, [
    { endereco: "Rua B, 2", bairro: "Moinhos de Vento", cidade: "Porto Alegre", horarios: { sex: "11:00 - 18:00" } },
    { endereco: "Rua C, 3", bairro: "Bom Fim", cidade: "Porto Alegre", horarios: { sex: "11:00 - 14:30" } }])(docs.map((d) => ({ ...d, favorito: false }))) });
  const item = await pg.$eval('#agora [data-agora="' + (await pg.evaluate(() => window.__docs.find((d) => d.nome === "Teste Horas").id)) + '"] .det2 [aria-hidden]', (e) => e.textContent);
  assert.equal(item, "até 18:00");
  await pg.context().close();
  // quinta 17:00–00:00; sexta 00:00 ainda vale (o minuto final), como no "Vale agora"
  pg = await abrir({ data: "2026-12-04T00:00:00", ajustar: comHorarios({ qui: "17:00 - 00:00", sex: "17:00 - 00:00" }) });
  assert.equal(await cartaoTeste(pg), "Agora · até 00:00");
});

test("\"Ver todos que valem agora\" com a situação Todos mostra o total do bloco (sem os usados)", async () => {
  const pg = await abrir({ data: "2026-12-04T19:30:00", prefs: { lista: "completa", status: "todos" }, ajustar: (docs) => {
    // um usado com horário que vale agora
    const u = docs.find((d) => d.programa === "tour-grande-poa" && d.horarios?.sex);
    Object.assign(u, { usado: true, usadoEm: "2026-11-30" });
    return docs;
  } });
  const bloco = numero(await texto(pg, "#agora-h .n"));
  await pg.click('[data-agora-act="todos"]');
  await espera(pg, 200);
  assert.equal(numero(await texto(pg, "#result-count")), bloco);
  assert.equal(await pg.$$eval("#grid .ticket.is-used", (t) => t.length), 0);
});

// banco lento que confirma mandando a lista depois de cada gravação (a lista chega entre duas gravações do mesmo cupom)
const bancoLento = `(() => { const use0 = window.claude.use; window.claude.use = async (k) => { const r = await use0(k); if (k !== "db" || !r) return r;
  const col0 = r.collection; r.collection = (p) => { const c = col0(p); if (String(p).startsWith("data/users/")) return c;
    const doc0 = c.doc; c.doc = (id) => { const d = doc0(id), up = d.update; d.update = async (patch) => { await new Promise((ok) => setTimeout(ok, window.__lento || 400)); await up(patch); setTimeout(() => window.__snap(), 10); }; return d; }; return c; }; return r; }; })();`;

test("toques rápidos com o banco lento: a lista que chega no meio não desfaz o último toque", async () => {
  const pg = await abrir({ init: bancoLento });
  const id = await pg.$eval("#grid .ticket", (t) => t.dataset.id);
  const fav = `.ticket[data-id="${id}"] [data-act="fav"]`;
  const antes = (await pg.$eval(fav, (b) => b.getAttribute("aria-pressed"))) === "true";
  // três toques: a 1ª gravação confirma (e manda a lista) antes de a 2ª terminar
  await pg.click(fav); await espera(pg, 150);
  await pg.click(fav); await espera(pg, 330);
  assert.equal(await pg.$eval(fav, (b) => b.getAttribute("aria-pressed")), String(antes), "depois de 2 toques, o coração está como antes (não pisca de volta)");
  await pg.click(fav);
  await espera(pg, 2000);
  assert.equal(await pg.$eval(fav, (b) => b.getAttribute("aria-pressed")), String(!antes), "3 toques: invertido");
  assert.equal(await pg.evaluate((id) => window.__docs.find((d) => d.id === id).favorito, id), !antes, "e o banco também");
  // usar e Desfazer logo em seguida: o cupom volta e fica disponível
  const id2 = await pg.$eval("#grid .ticket:not(.is-used)", (t) => t.dataset.id);
  await pg.click(`.ticket[data-id="${id2}"] [data-act="use"]`);
  await espera(pg, 150);
  await pg.click("#toast-undo");
  await espera(pg, 2000);
  assert.equal(await pg.evaluate((id) => window.__docs.find((d) => d.id === id).usado, id2), false);
  assert.ok(await pg.$(`#grid .ticket[data-id="${id2}"]:not(.is-used)`), "o cupom continua na lista dos disponíveis");
  assert.deepEqual(pg.erros, []);
});

test("gravação a caminho quando outro aparelho muda o mesmo campo depois do toque: fica a mudança mais nova", async () => {
  // banco lento (600 ms); a lista nova chega com a mudança do outro aparelho enquanto a deste ainda está a caminho
  const pg = await abrir({ init: bancoLento + "window.__lento = 600;" });
  const id = await pg.$eval("#grid .ticket", (t) => t.dataset.id);
  const fav = `.ticket[data-id="${id}"] [data-act="fav"]`;
  const antes = (await pg.$eval(fav, (b) => b.getAttribute("aria-pressed"))) === "true";
  await pg.click(fav); // este aparelho: !antes
  await espera(pg, 200);
  // outro aparelho (uma carteira já fechada, que não reafirma), depois do toque: volta ao valor de antes, com a hora dele
  await pg.evaluate(({ id, v }) => { const d = window.__docs.find((x) => x.id === id); Object.assign(d, { favorito: v, emF: new Date(Date.now() + 5).toISOString() }); window.__snap(); }, { id, v: antes });
  await espera(pg, 4000);
  assert.equal(await pg.evaluate((id) => window.__docs.find((d) => d.id === id).favorito, id), antes, "no banco, a mudança mais nova (do outro aparelho)");
  assert.equal(await pg.$eval(fav, (b) => b.getAttribute("aria-pressed")), String(antes), "e na tela");
  assert.deepEqual(pg.erros, []);
});

test("fila para a planilha sem conector por muito tempo: não cresce sem limite e guarda a marca mais nova de cada cupom", async () => {
  const pg = await abrir();
  const ids = await pg.$$eval("#grid .ticket", (t) => t.slice(0, 4).map((x) => x.dataset.id));
  // 330 toques no ♥ de 4 cupons (sem o conector, as linhas ficam na fila guardada no navegador)
  await pg.evaluate((ids) => { for (let i = 0; i < 330; i++) document.querySelector(`.ticket[data-id="${ids[i % 4]}"] [data-act="fav"]`).click(); }, ids);
  await espera(pg, 300);
  const fila = await pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:carteira-para-planilha:v1") || "[]"));
  assert.ok(fila.length <= 300, `${fila.length} linhas`);
  for (const id of ids) {
    const ult = fila.filter((l) => l.id === id).sort((a, b) => (a.em < b.em ? -1 : 1)).at(-1);
    const tela = await pg.$eval(`.ticket[data-id="${id}"] [data-act="fav"]`, (b) => b.getAttribute("aria-pressed") === "true");
    assert.equal(ult?.depois.favorito, tela, `a linha mais nova de ${id} é a marca atual`);
  }
  assert.deepEqual(pg.erros, []);
});
