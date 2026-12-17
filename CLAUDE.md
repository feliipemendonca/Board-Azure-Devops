# CLAUDE.md — Painel Azure DevOps

## 1. Contexto do projeto

Este projeto consiste em um painel gerencial integrado ao Azure DevOps, desenvolvido para fornecer uma visão consolidada dos projetos, atividades, equipes e colaboradores.

O objetivo principal é permitir que gestores de projetos acompanhem a execução das atividades, identifiquem gargalos, monitorem entregas e tomem decisões com base em informações reais do Azure DevOps.

O sistema é de uso interno.

## 2. Regras fundamentais de desenvolvimento

Estas regras são obrigatórias e devem ser respeitadas em todas as alterações.

- Antes de modificar qualquer código, analisar a estrutura existente.
- Priorizar a reutilização dos componentes, funções e padrões já implementados.
- Não reescrever funcionalidades que já funcionam sem necessidade justificada.
- Não remover funcionalidades existentes.
- Não modificar regras de negócio sem autorização.
- Não criar dados fictícios para preencher informações que deveriam vir do Azure DevOps.
- Não alterar contratos de API sem avaliar os impactos nas demais funcionalidades.
- Evitar duplicação de código.
- Manter o código organizado, modular e de fácil manutenção.
- Toda alteração deve preservar a compatibilidade com as demais telas.

## 3. Regra crítica: preservação do layout

O layout aprovado é a referência visual oficial do sistema: `public/css/app.css` é a implementação e `layout.html` (raiz) é a referência. Os dois andam juntos; ao mudar um, aplique no outro.

**É expressamente proibido modificar esse layout sem autorização.**

Isso inclui:

- Estrutura visual.
- Cabeçalho.
- Menu e navegação.
- Espaçamentos.
- Tipografia.
- Cores.
- Componentes visuais.
- Responsividade.
- Identidade visual.
- Organização dos elementos.

As demais páginas devem ser integradas ao layout existente, respeitando sua identidade visual.

Não criar um novo layout para acomodar funcionalidades.

Não substituir o padrão visual existente por outro framework ou template.

Antes de implementar qualquer componente, verificar como os componentes equivalentes são construídos no layout e em `public/js/`.

## 4. HTML, CSS e JavaScript

Manter a separação de responsabilidades.

### HTML

- Responsável pela estrutura das páginas.
- Evitar CSS inline.
- Evitar JavaScript diretamente no HTML.
- Reutilizar estruturas e componentes existentes.

### CSS

- Manter os estilos em arquivos separados.
- Organizar os estilos por página ou componente.
- Evitar duplicação de regras.
- Preservar as variáveis e padrões visuais existentes.
- Não criar estilos globais que afetem outras páginas indevidamente.

### JavaScript

- Manter os scripts organizados em arquivos próprios.
- Separar responsabilidades por funcionalidade.
- Reutilizar funções existentes.
- Evitar manipulações desnecessárias do DOM.

## 5. Gráficos, indicadores e relatórios

Os gráficos existentes são construídos dinamicamente com JavaScript.

Essa abordagem deve ser preservada.

Regras:

- Não substituir gráficos JavaScript por imagens estáticas.
- Não transformar gráficos em componentes HTML fixos.
- Não remover interatividade.
- Não alterar a biblioteca de gráficos sem autorização.
- Preservar os dados, cálculos e filtros existentes.
- Preservar a estrutura dos relatórios.

**Não modificar KPIs, indicadores, cálculos ou relatórios durante tarefas de integração visual ou estrutural.**

Uma solicitação para integrar páginas ao layout não autoriza mudanças nos indicadores ou na lógica dos relatórios.

## 6. Integração e navegação

O sistema deve possuir navegação consistente entre suas funcionalidades.

Ao implementar novas páginas:

- Utilizar o padrão de navegação existente.
- Preservar os caminhos e funcionalidades já implementados.
- Garantir que botões e ações executem suas respectivas funcionalidades.
- Garantir que os acessos às páginas estejam disponíveis.
- Evitar duplicação de menus e cabeçalhos.
- Não introduzir uma nova estrutura de navegação paralela.

As páginas devem funcionar dentro da estrutura principal do sistema.

## 7. Integração com Azure DevOps

A fonte oficial das informações é a API do Azure DevOps.

Organização:

A organização do Azure DevOps configurada em `AZURE_DEVOPS_ORG`.

O sistema deve trabalhar com os projetos, equipes, boards e Work Items disponibilizados pela organização.

### Diretrizes

- Não assumir que todos os projetos possuem a mesma configuração.
- Não assumir que todos os boards possuem as mesmas colunas.
- Consultar as configurações reais dos boards.
- Respeitar a ordem e os nomes das colunas configuradas no Azure DevOps.
- Não codificar nomes de estados como se fossem universais.
- Preservar os relacionamentos entre projetos, equipes, boards e Work Items.
- Não inventar informações quando a API não disponibilizar determinado dado.

### Dados importantes

Sempre que disponíveis, considerar:

- Projetos.
- Work Items.
- Tipos de Work Items.
- Estados.
- Responsáveis.
- Datas de criação e alteração.
- Iterações.
- Áreas.
- Tags.
- Prioridade.
- Severidade.
- Relacionamentos entre itens.
- Comentários.
- Histórico.
- Anexos.
- Commits.
- Pull Requests.
- Branches.
- Repositórios.

## 8. Regras dos indicadores gerenciais

O painel deve transformar os dados técnicos do Azure DevOps em informações úteis para gestores.

Os indicadores devem ser apresentados de maneira clara e objetiva.

Exemplos de informações relevantes:

- Quantidade de atividades em andamento.
- Pendências.
- Atividades atrasadas.
- Entregas concluídas no período.
- Distribuição de atividades por projeto.
- Distribuição de atividades por responsável.
- Quantidade de Issues.
- Evolução das entregas.
- Situação dos projetos.
- Concentração de trabalho por colaborador.

Não alterar critérios de cálculo sem autorização.

Não confundir quantidade de atividades com quantidade de projetos.

Não considerar automaticamente todo estado diferente de Concluído como atividade em andamento.

Respeitar as categorias oficiais dos estados quando disponíveis.

## 9. Kanban dos projetos

O Kanban deve representar fielmente a configuração real de cada board do Azure DevOps.

Regras:

- Utilizar as colunas reais do board.
- Respeitar a ordem configurada.
- Não criar colunas fixas artificialmente.
- Não agrupar exclusivamente pelo campo `System.State`.
- Permitir que novos estados e colunas apareçam sem necessidade de alteração no código.
- Preservar a identidade visual de um Kanban moderno, com referência de experiência semelhante ao Trello.
- Permitir visualizar os Work Items dentro das respectivas colunas.
- Preservar os filtros e mecanismos de navegação existentes.

A visualização é de acompanhamento. Não implementar movimentação ou gravação de alterações no Azure DevOps sem autorização expressa.

## 10. Segurança

- O PAT do Azure DevOps deve permanecer exclusivamente no servidor.
- Nunca disponibilizar tokens no frontend.
- Não registrar credenciais nos logs.
- Não expor informações sensíveis nas respostas das APIs.
- Validar parâmetros recebidos pelo backend.
- Preservar as proteções existentes.
- Toda chamada ao Azure DevOps passa por `src/services/azure/readOnlyGuard.js`. Nunca escrever no Azure DevOps.
- HTML vindo do Azure (descrição, comentários) passa por `src/domain/sanitizeHtml.js` antes de ir para a tela.
- No front, todo valor interpolado em template string passa por `escapeHtml` (`public/js/format.js`).

## 11. Processo obrigatório antes de implementar alterações

Antes de executar qualquer tarefa:

1. Identificar os arquivos envolvidos.
2. Entender o fluxo atual da funcionalidade.
3. Identificar dependências e integrações.
4. Verificar se existe implementação semelhante.
5. Identificar possíveis impactos nas demais páginas.
6. Definir a menor alteração necessária.

Durante a implementação:

1. Preservar funcionalidades existentes.
2. Reutilizar componentes.
3. Manter HTML, CSS e JavaScript organizados.
4. Evitar alterações fora do escopo solicitado.
5. Não modificar indicadores ou relatórios sem autorização.

Após a implementação:

1. Verificar erros no console.
2. Verificar erros no backend.
3. Testar navegação.
4. Testar funcionalidades afetadas.
5. Verificar responsividade.
6. Confirmar que o layout original permanece intacto.
7. Confirmar que KPIs, gráficos e relatórios continuam funcionando.

## 12. Comportamento esperado do Claude

O Claude deve atuar como desenvolvedor responsável pela evolução de um sistema existente, e não como responsável por criar outro sistema do zero.

As solicitações devem ser interpretadas considerando o contexto e as regras deste documento.

Quando uma solicitação envolver integração, priorizar integração em vez de reconstrução.

Quando envolver ajustes visuais, preservar a identidade visual existente.

Quando envolver correções, corrigir o problema específico sem introduzir mudanças desnecessárias.

Quando houver risco de alterar funcionalidades fora do escopo, explicar o impacto antes de prosseguir.

**Regra principal: implementar exatamente o que foi solicitado, preservando tudo aquilo que não foi solicitado para alteração.**

---

# Referência técnica

POC local, somente leitura. Um processo Node.js sincroniza os dados, guarda o snapshot em memória (sem banco) e serve a interface. Detalhes: `docs/sistema.md` e `README.md`.

## Comandos

```bash
npm install
npm start            # http://localhost:3000
npm run dev          # reinicia ao alterar o backend
npm test             # node --test (testes unitários)
npm run test:e2e     # Playwright, porta 3010, sem token (usa rotas mockadas)
```

Node `>=22`. Variáveis em `.env` (modelo em `.env.example`): `PORT`, `AZURE_DEVOPS_ORG`, `AZURE_DEVOPS_PAT`, `AZURE_DEVOPS_API_VERSION` (7.1), `AZURE_DEVOPS_TIMEOUT_MS`, `LOG_LEVEL`. Reinicie o servidor depois de mudar o `.env`.

## Estrutura

```text
src/
  routes/ controllers/     API Express em /api (health, projects, work-items, filters,
                           dashboard, management, sync)
  services/azure/          cliente REST, projetos, work items, boards, configuração
  services/sync/           sincronização (grava o snapshot)
  services/catalog/        leitura do snapshot para os controllers
  store/memoryStore.js     snapshot em memória
  domain/                  regras puras e testadas: managementReport, boardReport,
                           overviewCharts, workItemQuery, classification, sanitizeHtml…
public/
  index.html               casca da página (topbar com a marca, abas das seções, painéis)
  css/app.css              todo o estilo (sem pré-processador)
  js/                      módulos ES: app (abas/rotas), management (visão geral, pessoas,
                           projeto), overview-charts (gráficos), work-items, kanban,
                           details, filters, sync, format, i18n, bus, api
tests/                     unitários (node:test) e tests/e2e (Playwright)
```

Fluxo: a aba **Sincronização** busca no Azure e preenche o `memoryStore`. As demais abas só leem o snapshot via `/api/*`. `domain/` não faz I/O; mantenha assim.

## Front-end

- Sem framework. Rotas por hash: `#/visao-geral`, `#/pessoas`, `#/atividades`, `#/sincronizacao`, `#/projeto/<nome>`. Eventos entre módulos passam por `bus.js` (`emit('open-work-items', …)`).
- `management.js` usa **delegação de eventos** em `document`: botões com `data-indicator`, `data-category`, `data-project`, `data-list`, etc. abrem a lista de atividades. Se um elemento deve ser clicável, ele precisa ser `button` com um desses atributos.
- Bootstrap 5.3, jQuery e DataTables 2 vêm de CDN (`index.html`). ApexCharts 8.10.1 é um arquivo local: `public/vendor/apexcharts.min.js`, carregado como `/vendor/apexcharts.min.js`.

## Layout e design system

`public/css/app.css` é a implementação do layout aprovado e `layout.html` (raiz) é a referência visual. **Os dois devem andar juntos**: o CSS foi extraído de `layout.html`. Ao mudar um, aplique no outro.

- Tokens em `:root`: azul `--primary #2563eb`, superfícies claras com tom azulado; o azul-marinho (`--side-1`, `--side-2`) fica na marca. Cores de status do gráfico e dos KPIs: `--s1` a `--s7` (do azul claro ao verde-azulado; `--s4` rosa é o "Bloqueado").
- Fonte Inter, pesos 400, 500, 600 e 700. Números tabulares.
- Raios 12px e 8px, bordas de 1px, sombras discretas. Hover com elevação **somente** em `button.kpi`, `button.metric` e `.project-card`; elemento não clicável não reage ao hover.
- A marca fica no início da topbar. As abas das seções (`.section-nav`) ficam no conteúdo, acima do título da página ("Visão geral"), sublinhadas em `--primary`, em todas as larguras; abaixo de 1080px a nota "Somente leitura" some. Pontos de quebra: 1280, 1080, 720 e 420px. Em celular o kanban rola por coluna.
- **Contrato JS ↔ CSS:** os módulos geram HTML com classes como `kpi`, `chart-card`, `status-row`, `project-card`, `attention-item`, `state-pill`, `item-relation`. Não renomeie nem remova uma classe sem procurar o uso em `public/js/`.

### Visão geral

- Os 7 cards de KPI vêm de `report.boardColumns` (totais das colunas dos quadros), em `statusColumns()` de `management.js`: Backlog, A Fazer, Em Execução, Bloqueado, Revisão de Código, Testes Funcionais e Concluído. A correspondência usa `column.standard`, calculado no backend por `src/domain/boardColumns.js` (sem acento, sem caixa, aceita "Concluidos" e "Bloquado"). Não recrie a regex no front.
- O card **Issues por status** (`statusCard()` em `overview-charts.js`) mostra os mesmos 7 valores e as mesmas cores. Cards e linhas dessa origem **não são clicáveis**, porque a lista de atividades não filtra por coluna de quadro.
- Se não houver nenhuma coluna de quadro, a tela volta aos 4 KPIs por categoria (`OVERVIEW_KPIS`) e o gráfico mostra os estados reais das Issues, com linhas clicáveis.
- Os outros três gráficos (usuário, impedidas, pendentes por projeto) continuam no ApexCharts, com a paleta azul definida no topo de `overview-charts.js`.

## Testes

- Mudou regra em `src/domain/`? Rode `npm test` e ajuste os testes correspondentes (`tests/management.test.js`, `overviewCharts.test.js`, `boardReport.test.js`…).
- Mudou a interface? O e2e procura textos e papéis na tela (`tests/e2e/explorer.spec.js`). Rode `npm run test:e2e` e atualize o que mudou de propósito.
- Para ver a tela sem token, intercepte `/api/filters`, `/api/management` e `/api/projects` com `page.route`, como o e2e faz. `buildManagement` (em `src/domain/managementReport.js`) gera um relatório real a partir de dados sintéticos.

## Convenções

- Alguns arquivos usam fim de linha CRLF (`public/index.html`, `public/js/management.js`). Preserve o que o arquivo já usa.
- Código e comentários em português ou inglês, seguindo o arquivo ao redor. Sem dependências novas sem necessidade.
- `README.md` (visão pública) e `docs/sistema.md` (técnica) são genéricos: não citam organização, projetos, pessoas nem quantidades reais. Mantenha assim e atualize-os quando mudar uma regra ou tela.
