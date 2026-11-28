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

## Cuidados

- **O endereço `/exec` é a senha.** Quem tiver o endereço consegue gravar marcas. Ele fica só nos aparelhos (no navegador), nunca no código do site nem no repositório. Se vazar: **Implantar › Gerenciar implantações**, arquive a implantação, crie outra e cole o novo endereço nos aparelhos.
- **Alterou o script?** Em **Gerenciar implantações**, edite a implantação e escolha **Nova versão**. Assim o endereço continua o mesmo.
- **A aba "marcas" só cresce.** As linhas antigas não atrapalham: o site e a carteira olham só as marcas depois da última sincronização (`sincronizadoAte` na cópia publicada, `aplicadoAte` na carteira). Dá para apagar linhas antigas à vontade, desde que tenham entrado numa publicação.
- **Sem rede:** a marca fica na fila do aparelho e vai quando a rede voltar. O aviso no topo diz quantas faltam.
