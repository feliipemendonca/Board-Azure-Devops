# Azure DevOps Explorer

Painel gerencial **somente leitura** sobre uma organização do Azure DevOps. Ele lê projetos, quadros (boards), equipes e work items pela API REST e mostra em um só lugar:

- o que está pendente e onde;
- quem está com cada coisa;
- o que está parado ou bloqueado;
- como cada quadro está distribuído.

É uma prova de conceito (POC). Roda localmente com Node.js, não usa banco de dados e nunca grava nada no Azure DevOps.

---

## Sumário

- [Por que existe](#por-que-existe)
- [Princípios](#princípios)
- [Como funciona](#como-funciona)
- [Requisitos](#requisitos)
- [Instalação e configuração](#instalação-e-configuração)
- [Uso](#uso)
- [Telas](#telas)
- [Regras dos indicadores](#regras-dos-indicadores)
- [Sincronização em detalhe](#sincronização-em-detalhe)
- [API HTTP](#api-http)
- [Segurança](#segurança)
- [Estrutura do código](#estrutura-do-código)
- [Testes](#testes)
- [Adaptando para outra organização](#adaptando-para-outra-organização)
- [Limitações conhecidas](#limitações-conhecidas)
- [Solução de problemas](#solução-de-problemas)

---

## Por que existe

O Azure DevOps responde bem a perguntas sobre um item ou um quadro. Para quem acompanha vários projetos ao mesmo tempo, outras perguntas ficam difíceis:

- Quantas atividades estão pendentes no total, e em quais projetos?
- Quem tem mais trabalho em aberto?
- O que está sem responsável ou sem movimentação há semanas?
- O que está bloqueado agora?

Esta POC junta essas respostas num painel. Cada número vem do que o Azure devolveu e pode ser aberto para ver os itens que o formaram.

## Princípios

| Princípio | Na prática |
| --- | --- |
| **Somente leitura** | Toda chamada ao Azure passa por um guarda que só permite `GET`, `HEAD` e os dois `POST` de consulta (WIQL e leitura em lote). Qualquer outra escrita é recusada com `403` antes de sair do servidor. |
| **O quadro é a fonte da situação** | Em muitos processos o estado do item é genérico (por exemplo, *To Do / Doing / Done*), e a situação real fica na **coluna do quadro**. Os indicadores seguem as colunas, na ordem configurada no Azure. |
| **Nada inventado** | Campo ausente, falta de permissão ou leitura com falha aparece como **indisponível**, nunca como zero. |
| **Token só no servidor** | O Personal Access Token não chega ao navegador, não aparece nas respostas e não é registrado nos logs. |
| **Rastreável** | Cada indicador abre a lista dos itens que o compõem, com link para o item no Azure DevOps. |

## Como funciona

```mermaid
flowchart LR
    AZ[(Azure DevOps<br/>API REST)]
    subgraph Servidor Node.js
      G[readOnlyGuard] --> C[Cliente HTTP]
      S[Sincronização] --> G
      C --> AZ
      S --> M[(Snapshot<br/>em memória)]
      M --> D[Regras de domínio<br/>sem I/O]
      D --> API[API /api/*]
    end
    UI[Navegador<br/>HTML + JS] -->|fetch| API
    UI -->|Sincronizar| S
```

1. **Sincronização.** Sob demanda, o servidor lê a organização inteira: projetos, work items, configuração de quadros e equipes, comentários, histórico e vínculos. O resultado vira um *snapshot* em memória.
2. **Leitura.** As telas consultam apenas a API local, que calcula tudo sobre o snapshot. Navegar não gera chamada ao Azure.
3. **Regras puras.** Os cálculos ficam em `src/domain/` e não fazem I/O. Por isso são testados de forma isolada.

Reiniciar o processo descarta o snapshot. A próxima sincronização busca tudo de novo.

## Requisitos

- **Node.js 22** ou superior.
- Um **Personal Access Token (PAT)** do Azure DevOps com escopos de leitura:
  - Work Items (Read);
  - Project and Team (Read);
  - Code (Read), para commits, branches e pull requests vinculados;
  - Build (Read), para builds vinculados.
- Acesso à internet para a API do Azure DevOps e para a CDN de Bootstrap, jQuery e DataTables. O ApexCharts já vem em `public/vendor/`.

## Instalação e configuração

```bash
git clone <url-do-repositorio>
cd <pasta-do-repositorio>
npm install
cp .env.example .env        # no Windows: copy .env.example .env
```

Edite o `.env`:

| Variável | Obrigatória | Descrição | Padrão |
| --- | --- | --- | --- |
| `AZURE_DEVOPS_ORG` | sim | Nome da organização, como aparece em `https://dev.azure.com/<organização>` | — |
| `AZURE_DEVOPS_PAT` | sim | Personal Access Token de leitura | — |
| `PORT` | não | Porta HTTP local | `3000` |
| `AZURE_DEVOPS_API_VERSION` | não | Versão da API REST | `7.1` |
| `AZURE_DEVOPS_TIMEOUT_MS` | não | Tempo limite de cada chamada, em ms | `120000` |
| `LOG_LEVEL` | não | `error`, `warn`, `info` ou `debug` | `info` |

O `.env` está no `.gitignore`. Nunca versione esse arquivo. Depois de alterá-lo, reinicie o servidor.

## Uso

```bash
npm start          # http://localhost:3000
npm run dev        # reinicia ao alterar arquivos do backend
```

1. Abra `http://localhost:3000`.
2. Clique em **Sincronizar**, no cabeçalho ou na aba **Sincronização**. O progresso aparece por projeto.
3. Ao terminar, as abas passam a mostrar os dados. Sincronize de novo sempre que quiser uma leitura atualizada.

## Telas

A navegação fica em abas acima do título de cada página. As rotas usam hash, então o endereço de cada tela pode ser compartilhado.

| Rota | Tela |
| --- | --- |
| `#/visao-geral` | Visão geral |
| `#/pessoas` | Pessoas |
| `#/atividades` | Atividades |
| `#/sincronizacao` | Sincronização |
| `#/projeto/<nome>` | Página do projeto |

### Visão geral

- **KPIs por coluna do quadro.** Um card para cada coluna padrão do quadro do time (Backlog, A Fazer, Em Execução, Bloqueado, Revisão de Código, Testes Funcionais e Concluído), com a quantidade e o percentual sobre o total dos quadros.
- **Pede decisão agora.** Frases curtas que só aparecem quando um limiar é atingido, como muitos itens sem responsável, itens parados ou pendências concentradas em um projeto. Cada frase leva à lista correspondente.
- **Gráficos** (ApexCharts):
  - **Issues por usuário:** inclui membros das equipes sem Issue, com zero, e separa o "Não atribuído".
  - **Issues por status:** as mesmas colunas e cores dos KPIs.
  - **Issues impedidas:** Issues na coluna *Bloqueado* sobre as Issues do quadro do time.
  - **Pendentes por projeto:** os oito projetos com mais pendências.
- **Onde está o trabalho.** Um card por projeto, com situação (*Normal*, *Atenção* ou *Crítico*), colunas de cada quadro, percentual concluído e alertas de limite de WIP. O card abre a página do projeto.

### Pessoas

Um card por responsável, incluindo "Não atribuído" e membros das equipes sem itens. O card mostra quantos itens a pessoa tem em cada coluna do quadro. O detalhe traz:

- pendentes;
- itens sem movimentação;
- atrasos, quando há prazo;
- concluídas no período;
- distribuição por projeto, tipo e estado.

A ordem é alfabética. Não é ranking nem nota de produtividade.

### Página do projeto

- Os indicadores do projeto.
- As colunas de cada quadro, com nome e ordem do Azure.
- O **Kanban** de cada quadro, com abas para alternar entre quadros (por exemplo, Issues, Epics, Features).
- Os responsáveis, cada um com sua contagem por coluna.

O cartão mostra a quantidade de tasks filhas. O Kanban serve só para acompanhar: não é possível arrastar cartões.

### Atividades

Dois modos de ver o mesmo recorte:

- **Lista** (DataTables): paginada, ordenável e pesquisável, com a coluna **Coluna do quadro**.
- **Por quadro**: Kanban com os níveis *Quadro do time* e um nível para cada quadro de portfólio. No quadro do time, colunas com grafias diferentes entre projetos (por exemplo, "Revisão de código" e "Revisão de Código") são unidas. Os nomes reais aparecem ao passar o mouse sobre o título da coluna. Itens sem quadro ficam em **Fora dos quadros**, com o motivo.

### Detalhe do item

Abre em um modal, só para consulta. As abas são:

- **Detalhes:** campos e tasks filhas.
- **Comentários.**
- **Desenvolvimento:** commits, branches, pull requests e builds vinculados.
- **Histórico.**
- **Relações.**

Tudo vem do snapshot. O HTML vindo do Azure, como descrição e comentários, é sanitizado antes de ir para a tela.

### Sincronização

Mostra:

- início e fim;
- projetos e itens processados;
- erros por projeto;
- um diagnóstico dos campos que o processo não oferece, por exemplo campos de prazo que não existem.

### Filtros

O botão **Filtros** abre o mesmo formulário em Visão geral, Pessoas e Atividades. Os filtros disponíveis são:

- projeto;
- responsável;
- estado;
- tipo;
- prioridade;
- período (criação, alteração ou conclusão);
- texto.

Com um recorte ativo, o botão indica **Filtros ativos**, e todos os indicadores passam a ser calculados sobre esse recorte.

## Regras dos indicadores

As regras ficam em `src/domain/` e são as mesmas para a API, os gráficos e as listas.

### Colunas padrão e quadro do time

`src/domain/boardColumns.js` reconhece cada coluna pelo nome. O nome é comparado sem acento e sem diferença de maiúsculas, e o padrão tolera variações de grafia.

| Chave | Rótulo | Reconhece nomes como |
| --- | --- | --- |
| `backlog` | Backlog | Backlog |
| `todo` | A Fazer | A Fazer |
| `doing` | Em Execução | Em Execução, Execução |
| `blocked` | Bloqueado | Bloqueado, Bloqueio |
| `review` | Revisão de Código | Revisão de código, Revisão |
| `testing` | Testes Funcionais | Teste, Testes Funcionais |
| `done` | Concluído | Concluído, Concluidos |

Um quadro é **quadro do time** quando pelo menos 4 das 7 chaves aparecem nele. Quadros de portfólio (Epics, Features) normalmente usam outras colunas e ficam fora desse grupo.

A coluna de cada item vem do campo de coluna declarado pelo próprio quadro. Se ele faltar, vem de `System.BoardColumn`. Em último caso, do mapeamento estado → coluna do quadro.

### Escopo

- **Projeto com quadro do time:** só os itens desse quadro entram nos indicadores. Epics, Features e itens sem quadro aparecem nas listas e nos Kanbans, mas não nas contas.
- **Projeto sem quadro do time:** usa a categoria oficial do estado (`Proposed`, `InProgress`, `Resolved`, `Completed` e `Removed`), lida da API de tipos de work item.
- **Tasks:** nunca entram nos indicadores gerais. Aparecem como contagem no cartão da Issue pai e no relatório da pessoa.

### Indicadores

| Indicador | Regra |
| --- | --- |
| **Pendentes** | Itens fora da coluna *Concluído*. É a soma dos KPIs de Backlog a Testes Funcionais. |
| **Concluídos** | Itens na coluna *Concluído*. |
| **Sem responsável** | Pendentes sem `System.AssignedTo`. |
| **Sem movimentação** | Pendentes cuja última alteração tem 14 dias ou mais. |
| **Bloqueados** | Pendentes na coluna *Bloqueado*. Sem essa coluna em nenhum quadro do recorte, o indicador fica indisponível. |
| **Issues impedidas** | Issues na coluna *Bloqueado* sobre as Issues do quadro do time. |
| **Bugs** | Pendentes do tipo exato `Bug`. |
| **Atrasados** | Pendentes com `DueDate` vencido, ou `TargetDate` quando o `DueDate` está vazio. Sem nenhuma data nos pendentes, o indicador fica *sem dados suficientes*, e não zero. |
| **Entrega próxima** | Pendentes com prazo nos próximos 14 dias. |
| **Concluídas no período** | Exigem `ClosedDate` dentro do intervalo. A data de alteração não substitui a de conclusão. |

### Situação do projeto e alertas

| Situação | Quando |
| --- | --- |
| **Crítico** | Ao menos 1 pendente com prazo vencido. Só vale quando o prazo pôde ser lido. |
| **Atenção** | Uma destas condições: ao menos 3 itens e 25% dos pendentes sem responsável; o mesmo critério para itens sem movimentação; ao menos 2 bugs pendentes; ao menos 1 item bloqueado. |
| **Concentração** | O projeto tem ao menos 10 pendentes e 40% dos pendentes do recorte. É um aviso e não muda a situação. |

Os limiares estão em `RULES`, em `src/domain/managementRules.js`.

Datas são interpretadas no fuso `America/Fortaleza`, definido em `src/domain/dates.js`.

## Sincronização em detalhe

1. **Projetos.** Lê todos os projetos da organização, seguindo o `x-ms-continuationtoken`.
2. **Ids.** Para cada projeto, roda uma consulta WIQL que pede só `System.Id`, em páginas de até 20.000. A página seguinte continua a partir do último id.
3. **Campos.**
   - Busca os campos em `workitemsbatch`, até 200 ids por chamada.
   - Se o processo recusar um campo opcional (prazo, data alvo, conclusão, critérios de aceitação), o campo sai da consulta, o lote é repetido e o indicador correspondente fica indisponível.
4. **Categorias de estado.** Lê a categoria oficial de cada par tipo + estado.
5. **Configuração.** Por equipe, lê:
   - processo, áreas e iterações;
   - backlogs e membros;
   - cada quadro: colunas, mapeamentos, campo de coluna, limites de WIP, raias, cartões e regras.
6. **Campos dos quadros.** Busca nos work items os campos de coluna e raia declarados pelos quadros. O nome desses campos varia por quadro e não é fixo no código.
7. **Contexto.** Lê comentários, histórico, relações e vínculos (commits, branches, pull requests e builds), só para itens cuja revisão mudou desde a última leitura.

O que acontece em caso de falha:

- Uma falha em um projeto não interrompe os demais.
- Se todos os projetos falharem, o snapshot anterior é mantido.
- Uma resposta `429` é repetida até 4 vezes, respeitando o `Retry-After`.
- Se uma sincronização já estiver em andamento, outra chamada recebe `409`.

## API HTTP

Todas as rotas estão em `/api` e respondem JSON.

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/health` | Estado do processo e se há token configurado. O valor do token não é devolvido. |
| `GET` | `/api/projects` | Projetos do snapshot |
| `GET` | `/api/work-items` | Lista paginada e filtrada |
| `GET` | `/api/work-items?format=kanban` | Itens agrupados por nível e coluna do quadro |
| `GET` | `/api/work-items/:id` | Detalhe com HTML sanitizado, comentários, histórico, relações e desenvolvimento |
| `GET` | `/api/filters` | Valores disponíveis para os filtros |
| `GET` | `/api/dashboard` | Totais e distribuições |
| `GET` | `/api/management` | Relatório gerencial completo (indicadores, colunas, projetos, pessoas, gráficos e frases) |
| `GET` | `/api/sync` | Situação da sincronização |
| `POST` | `/api/sync` | Inicia a sincronização. Responde `202`. |

**Parâmetros de filtro** (lista e relatório):

- `project`, `assignee`, `state`, `type`;
- `priority` (`none` = sem prioridade);
- `dateField`, `from`, `to` (`AAAA-MM-DD`);
- `q` (texto);
- `sort`, `order`, `page`, `pageSize` (1 a 200).

A lista aceita também:

- `azureCategory`;
- `indicator`, com um destes valores: `pending`, `unassigned`, `stale`, `overdue`, `upcoming`, `bugs`, `blocked` ou `impeded`.

**Erros:** parâmetro inválido devolve `400`, sincronização sem token também `400`, sincronização simultânea `409`, e falha interna `500` sem stack trace.

## Segurança

- **Somente leitura:** `src/services/azure/readOnlyGuard.js` é aplicado a toda requisição do cliente HTTP.
- **Token:**
  - é lido do `.env` e enviado só ao Azure DevOps, como autenticação Basic;
  - não aparece no HTML, nas respostas da API nem nos logs;
  - um teste garante que mensagens de erro não contêm o token.
- **HTML de terceiros:** descrição e comentários passam por `src/domain/sanitizeHtml.js`. No front-end, todo valor interpolado passa por `escapeHtml`, de `public/js/format.js`.
- **Validação:** a API valida os parâmetros recebidos (por exemplo, o nome da organização e o tamanho da página).
- **Uso local:** a POC não tem autenticação própria. Não exponha o servidor na internet sem colocar uma camada de acesso à frente.

## Estrutura do código

```text
src/
  server.js, app.js        inicialização do Express
  config/                  leitura e validação do .env
  routes/, controllers/    API HTTP
  middleware/              log de requisições e tratamento de erros
  services/azure/          cliente REST, guarda de leitura, projetos, work items, quadros, configuração
  services/sync/           orquestração da sincronização
  services/catalog/        leitura do snapshot para a API
  store/memoryStore.js     snapshot em memória
  domain/                  regras puras e testadas:
    boardColumns.js          colunas padrão e quadro do time
    boardReport.js           quadros, posição de cada item, WIP
    managementRules.js       sinais por item e limiares
    managementReport.js      relatório gerencial (organização, projeto, pessoa)
    managementNarrative.js   frases do "Pede decisão agora"
    overviewCharts.js        dados dos gráficos
    workItemQuery.js         filtros, paginação e Kanban
    workItemDetail.js        detalhe do item
    sanitizeHtml.js          limpeza de HTML
  i18n/                    textos do servidor
public/
  index.html               casca da página (cabeçalho, abas, painéis)
  css/app.css              estilos (sem pré-processador)
  js/                      módulos ES sem framework: app (rotas), management, overview-charts,
                           work-items, kanban, details, filters, sync, format, i18n, bus, api
  i18n/pt-BR.json          textos da interface
  vendor/                  ApexCharts
tests/                     unitários (node:test) e e2e (Playwright)
docs/sistema.md            notas técnicas complementares
```

**Front-end:** JavaScript puro em módulos ES, Bootstrap 5.3, DataTables 2 e ApexCharts. A comunicação entre módulos passa por um barramento de eventos (`bus.js`). Os cliques dos indicadores usam delegação de eventos com atributos `data-*`.

## Testes

```bash
npm test            # unitários e de API (node:test)
npm run test:e2e    # ponta a ponta (Playwright + Chromium)
```

- Os testes unitários cobrem:
  - regras dos indicadores e colunas padrão;
  - posição no quadro e filtros;
  - fuso horário e sanitização;
  - mapeamento e WIQL;
  - lotes e sincronização parcial;
  - vínculos Git e os endpoints.
- O Azure DevOps é sempre substituído por respostas controladas. A suíte não usa token real.
- Os testes e2e sobem o servidor na porta 3010, sem token, e interceptam a API com dados sintéticos. Eles percorrem as abas, os filtros, os modais e o Kanban.

Na primeira execução do e2e, instale o navegador:

```bash
npx playwright install chromium
```

## Adaptando para outra organização

| O que mudar | Onde |
| --- | --- |
| Nomes das colunas do quadro do time | `STANDARD_COLUMNS` em `src/domain/boardColumns.js` |
| Limiares (dias sem movimentação, % de atenção, concentração) | `RULES` em `src/domain/managementRules.js` |
| Fuso horário | `TIME_ZONE` em `src/domain/dates.js` |
| Textos da interface | `public/i18n/pt-BR.json` |
| Cores e layout | variáveis em `:root` de `public/css/app.css` |

Se nenhuma coluna dos quadros corresponder ao padrão, a Visão geral volta a mostrar indicadores pela categoria oficial dos estados.

## Limitações conhecidas

- **Sem histórico de estoque.** O snapshot é uma foto do momento. Não há série de pendências ao longo do tempo nem tempo de permanência em cada coluna.
- **Memória.** Tudo fica em memória: organizações muito grandes podem exigir mais RAM e sincronizações mais longas.
- **Somente leitura.** Não é possível mover cartões nem editar itens. Isso é intencional.
- **Uma organização por processo.**
- **Dependência de CDN.** Bootstrap, jQuery e DataTables vêm de CDN.

## Solução de problemas

| Sintoma | O que fazer |
| --- | --- |
| "Token não configurado" | Preencha `AZURE_DEVOPS_PAT` no `.env` e reinicie. |
| Autenticação recusada | Gere outro PAT e confira os escopos de leitura. Uma página de login devolvida pela API também é tratada como falha de autenticação. |
| Projeto com erro na sincronização | Em geral é falta de permissão do token naquele projeto. Os demais projetos continuam. |
| Indicador "indisponível" ou "sem dados suficientes" | O processo não tem o campo, ou nenhum item o preenche. Veja o diagnóstico na aba Sincronização. |
| Tabelas sem estilo | A máquina precisa alcançar `cdn.jsdelivr.net`. |
| Números diferentes do Azure | Sincronize de novo. O painel mostra a última sincronização, com data e hora no cabeçalho. |
