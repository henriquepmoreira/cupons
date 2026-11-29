# Planilha de marcas do site

Faz as marcas do site (favorito e usado) chegarem à carteira sem esperar uma publicação.

```
site (cada toque) ──POST──▶ Apps Script ──▶ planilha, aba "marcas"
site (ao abrir e a cada minuto) ◀──GET── Apps Script     (marcas dos outros aparelhos)
carteira no claude.ai (ao abrir e a cada minuto) ◀── conector Google Sheets ── planilha
```

## Instalar (uma vez, pelo dono)

1. Abra a planilha "Cupons em Dobro: marcas do site" no Google Drive (criada pelo Claude) ou crie uma planilha nova.
2. **Extensões › Apps Script**. Apague o que estiver no editor, cole o conteúdo de `scripts/site/planilha.gs` e salve.
3. **Implantar › Nova implantação**, tipo **Aplicativo da Web**:
   - Executar como: **Eu**
   - Quem pode acessar: **Qualquer pessoa**
   
   Autorize quando o Google pedir (é o seu próprio script, mexendo só nesta planilha). Copie o **URL do aplicativo da Web**, que termina em `/exec`.
4. Em cada aparelho, no site: **Filtros › Lista**, ligue **Marcar neste aparelho**, cole o endereço em **Endereço da planilha de marcas** e toque em **Salvar**.
5. Peça ao Claude para ligar a planilha à carteira: ele grava o ID da planilha em `data/users/<id>/site` (área privada do banco). Na primeira vez que a carteira ler a planilha, o claude.ai pergunta se ela pode usar o conector Google Sheets.

## Leitura pública (opcional, para quem abre o site sem o endereço de escrita)

1. Em **script.google.com › Novo projeto**, cole o conteúdo de `scripts/site/planilha-leitura.gs` e troque `COLE_AQUI_O_ID_DA_PLANILHA` pelo ID da planilha (o trecho do endereço dela entre `/d/` e `/edit`).
2. **Implantar › Nova implantação › Aplicativo da Web**, "Executar como: Eu", "Quem pode acessar: Qualquer pessoa". Autorize e copie o endereço `/exec`.
3. Mande esse endereço ao Claude: ele vai para `data/site/leitura.json` e entra na próxima publicação. Esse endereço **pode** ficar público: o script não tem `doPost`, então só lê, e as marcas já são públicas na cópia do site.

## Marcas feitas na carteira

A carteira também escreve na aba `marcas` (aparelho `carteira`), pelo conector Google Sheets, logo depois de gravar no banco. Na primeira vez, o claude.ai pergunta se ela pode escrever na planilha. Os aparelhos veem essas marcas em até um minuto.

## Cuidados

- **O endereço `/exec` é a senha.** Quem tiver o endereço consegue gravar marcas. Ele fica só nos aparelhos (no navegador), nunca no código do site nem no repositório. Se vazar: **Implantar › Gerenciar implantações**, arquive a implantação, crie outra e cole o novo endereço nos aparelhos.
- **Alterou o script?** Em **Gerenciar implantações**, edite a implantação e escolha **Nova versão**. Assim o endereço continua o mesmo.
- **A aba "marcas" só cresce.** Uma linha por toque, com a hora da marca (`em`, do aparelho) e a hora em que chegou (`recebido`, do Apps Script). O site e a carteira leem só o que chegou depois da última sincronização (`sincronizadoAte` na cópia publicada, `aplicadoAte` na carteira); em cada cupom e campo (favorito; usado com a data), vale a marca mais recente. Linhas repetidas não fazem mal. Dá para apagar linhas antigas, desde que tenham entrado numa publicação.
- **Atualizou o `planilha.gs`?** Cole a versão nova no editor, salve e, em **Gerenciar implantações**, edite a implantação com **Nova versão** (o endereço continua o mesmo). A versão de 29/11/2026 acrescenta a coluna `recebido` sozinha.
- **Relógio do celular:** se dois aparelhos marcam o mesmo campo sem um ter visto o outro, vence a hora do relógio de cada um. Um toque feito depois de ver a marca do outro sempre vem depois dela.
- **Sem rede:** a marca fica na fila do aparelho e vai quando a rede voltar. O aviso no topo diz quantas faltam.
