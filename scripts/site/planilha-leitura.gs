/**
 * Cupons em Dobro: leitura pública da planilha de marcas (só leitura).
 *
 * O site do GitHub Pages usa este endereço para mostrar as marcas novas a quem abre o site sem o endereço
 * de escrita (o /exec do planilha.gs, que fica só nos aparelhos do dono). Aqui não há doPost: com este
 * endereço ninguém grava nada. O endereço pode ficar no código do site (data/site/leitura.json): as marcas
 * já são públicas na cópia do site.
 *
 * Instalação (scripts/site/PLANILHA.md): projeto novo em script.google.com, cole este arquivo, troque o ID
 * abaixo pelo da planilha e implante como aplicativo da Web (Executar como: Eu; Quem pode acessar: Qualquer pessoa).
 */
const PLANILHA = "COLE_AQUI_O_ID_DA_PLANILHA";

function resposta_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ?desde=<ISO>: só as linhas que chegaram depois dessa hora (o mesmo que o doGet do planilha.gs)
function doGet(e) {
  const desde = String((e && e.parameter && e.parameter.desde) || "");
  const aba = SpreadsheetApp.openById(PLANILHA).getSheetByName("marcas");
  const linhas = aba ? aba.getDataRange().getDisplayValues().slice(1) : [];
  const marcas = [];
  for (const l of linhas) {
    const recebido = l[6] || l[0];
    if (!(recebido > desde)) continue;
    try { marcas.push({ em: l[0], id: l[1], antes: JSON.parse(l[3]), depois: JSON.parse(l[4]), recebido }); } catch (_) {}
  }
  return resposta_({ ok: true, marcas });
}
