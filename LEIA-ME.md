# Sortematica — app pessoal (notebook e celular)

App instalável (PWA) que roda inteiro no seu aparelho: gerador de palpites, fechamento, resultados e calculadora de probabilidades dos 8 jogos.
Não tem servidor, não tem anúncios e não custa nada para hospedar.

## Como colocar no ar (uma vez só, uns 10 minutos)

1. No GitHub, crie um repositório **público** vazio chamado `sortematica-app` (https://github.com/new).
2. Extraia este zip numa pasta (ex.: `D:\Projetos\Sites\sortematica-app`) e, nessa pasta, rode:

       git init
       git add -A
       git commit -m "Sortematica app"
       git branch -M main
       git remote add origin https://github.com/jonastrude-creator/sortematica-app.git
       git push -u origin main

3. No repositório: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: main / (root) → Save**.
4. Ainda no repositório: **Actions → "Atualizar dados" → Run workflow**. Em ~1 minuto ele cria a pasta `data/` com o histórico completo dos 8 jogos.
   (Se der erro de permissão: Settings → Actions → General → Workflow permissions → "Read and write permissions".)
5. Abra `https://jonastrude-creator.github.io/sortematica-app/`
   - **Notebook (Chrome):** ícone de instalar na barra de endereço (ou menu ⋮ → "Instalar Sortematica").
   - **Celular Android (Chrome):** menu ⋮ → "Instalar app".  **iPhone (Safari):** Compartilhar → "Adicionar à Tela de Início".

## Como os resultados ficam atualizados

O app tenta, nesta ordem, toda vez que abre (e no botão "Atualizar agora" da aba Resultados):

1. **Arquivo diário do próprio app** (`data/`): o GitHub Actions baixa o histórico completo duas vezes por dia (23h30 e 08h30 de Brasília) e publica junto com o app.
2. **APIs ao vivo** (comunidade/Heroku, guidi.dev.br, Caixa): completam o concurso do dia, se estiverem no ar. Se nenhuma responder, tudo bem: o arquivo diário já cobre até o dia anterior.
3. **Importar arquivo** (aba Resultados): plano B manual. Aceita .xlsx/.csv da Caixa, o CSV/JSON do ValorFinal, .txt e .json.

Cada jogo mostra uma etiqueta com o estado (em dia, importado, base antiga) e a aba Gerador avisa quando a base está desatualizada.

## O que mudou em relação ao site

- Tudo roda no aparelho; funciona offline com o último histórico guardado.
- Histórico novo: o espelho do site estava parado há mais de um ano.
- Correções: "atrasada" contava errado os números que saíram no último concurso; Dia de Sorte e +Milionária agora usam o histórico de verdade (antes caíam no modo aleatório); Super Sete usa o histórico de cada coluna; a faixa "6 + 2 trevos" da +Milionária agora é 1 em 238.360.500.
- Novo: baixar os palpites em .txt.

## Para mexer depois

- Publicou uma versão nova do código? Troque o número em `CACHE` no `sw.js` (ex.: `sortematica-app-v2`) para os aparelhos pegarem a atualização.
- O GitHub pode pausar tarefas agendadas de repositórios sem nenhuma atividade por 60 dias. Se isso acontecer, é só clicar em "Run workflow" de novo.

## Créditos e aviso

Histórico: ValorFinal (https://valorfinal.com.br/dados/), licença CC BY 4.0, a partir de dados da Caixa Econômica Federal – Loterias. Este app não tem vínculo com a Caixa.
Palpites são entretenimento: nenhuma estratégia altera a probabilidade real do sorteio.
