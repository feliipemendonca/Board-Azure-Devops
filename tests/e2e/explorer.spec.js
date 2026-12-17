const { test, expect } = require('@playwright/test');

const tabs = ['Visão geral', 'Pessoas', 'Atividades', 'Sincronização'];

const workItem = {
  id: 42,
  title: 'Ajustar login',
  type: 'Task',
  state: 'Active',
  azureStateCategory: 'InProgress',
  stateCategory: 'open',
  project: 'Alpha',
  assignee: 'Ana Lima',
  priority: 2,
  sprint: null,
  createdDate: '2026-01-02T15:00:00Z',
  changedDate: '2026-02-02T15:00:00Z',
  url: 'https://dev.azure.com/AzureDevOps/Alpha/_workitems/edit/42',
};

test('percorre as áreas vazias e recusa sincronizar sem token', async ({ page }) => {
  await page.goto('/');

  for (const name of tabs) {
    await page.getByRole('tab', { name }).click();
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  }

  await page.getByRole('tab', { name: 'Visão geral' }).click();
  await expect(page.locator('#overview-body')).toContainText('itens do quadro do time fora da coluna Concluído');
  await expect(page.locator('#overview-body')).toContainText('Nenhum projeto no recorte.');
  await expect(page.getByRole('tab', { name: 'Projetos' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Pessoas' }).click();
  await expect(page.locator('#people-body')).toContainText('Nenhuma pessoa neste recorte.');

  await expect(page.locator('#global-date')).toHaveValue('System.ChangedDate');
  await expect(page.locator('#global-date option')).toHaveText(['Última alteração', 'Criação', 'Conclusão']);

  await page.getByRole('tab', { name: 'Atividades' }).click();
  await page.getByRole('button', { name: 'Por quadro' }).click();
  await expect(page.getByText('Nenhum item de trabalho carregado para o quadro')).toBeVisible();

  await page.getByRole('tab', { name: 'Sincronização' }).click();
  const button = page.getByRole('button', { name: 'Iniciar sincronização' });
  await button.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Personal Access Token não configurado' })).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(page.locator('body')).not.toContainText('Authorization');
});

test('combina filtros de work items e kanban', async ({ page }) => {
  await page.route('**/api/filters', async (route) => {
    await route.fulfill({
      json: {
        data: {
          projects: ['Alpha'],
          assignees: [{ key: 'ana@example.com', label: 'Ana Lima' }],
          states: ['Active'],
          types: ['Task'],
          dateFields: [
            { value: 'System.ChangedDate', label: 'Última alteração' },
            { value: 'System.CreatedDate', label: 'Criação' },
          ],
          syncedAt: '2026-02-01T15:00:00Z',
        },
      },
    });
  });

  await page.route('**/api/work-items**', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('format') === 'kanban') {
      await route.fulfill({
        json: {
          data: {
            levels: [
              {
                key: 'team',
                label: 'Quadro do time',
                total: 1,
                columns: [
                  { id: 'standard:backlog', name: 'Backlog', names: ['Backlog'], standard: 'backlog', columnType: 'incoming', outside: false, total: 0, truncated: false, items: [] },
                  { id: 'standard:review', name: 'Revisão de Código', names: ['Revisão de Código', 'Revisão de código'], standard: 'review', columnType: 'inProgress', outside: false, total: 1, truncated: false, items: [workItem] },
                ],
              },
              {
                key: 'board:Epics',
                label: 'Epics',
                total: 1,
                columns: [
                  { id: 'name:Doing', name: 'Doing', names: ['Doing'], standard: null, columnType: 'inProgress', outside: false, total: 1, truncated: false, items: [{ ...workItem, id: 99, title: 'Épico do portal', type: 'Epic' }] },
                ],
              },
            ],
            total: 2,
            columnLimit: 100,
          },
        },
      });
      return;
    }

    const matches = url.searchParams.get('project') === 'Alpha'
      && url.searchParams.get('type') === 'Task'
      && url.searchParams.get('state') === 'Active'
      && url.searchParams.get('assignee') === 'ana@example.com'
      && url.searchParams.get('dateField') === 'System.CreatedDate'
      && !url.searchParams.get('from')
      && !url.searchParams.get('to');

    await route.fulfill({
      json: {
        data: matches ? [workItem] : [],
        pagination: { page: 1, pageSize: 25, total: matches ? 1 : 0, totalPages: 1 },
        totalUnfiltered: 1,
      },
    });
  });

  await page.goto('/');
  await page.getByRole('tab', { name: 'Atividades' }).click();
  await page.getByRole('button', { name: 'Filtros' }).click();
  const form = page.locator('#global-form');
  await form.getByLabel('Projeto').selectOption('Alpha');
  await form.getByLabel('Responsável').selectOption('ana@example.com');
  await form.getByLabel('Estado').selectOption('Active');
  await form.getByLabel('Tipo').selectOption('Task');
  await form.getByLabel('Campo de data').selectOption('System.CreatedDate');
  await expect(page.getByRole('cell', { name: 'Ajustar login' })).toBeVisible();

  await form.locator('#global-from').fill('2026-12-31');
  await form.locator('#global-to').fill('2026-01-01');
  await expect(form.getByText('A data inicial não pode ser posterior à data final.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Ajustar login' })).toHaveCount(0);

  await form.getByRole('button', { name: 'Limpar' }).click();
  await expect(form.locator('#global-date')).toHaveValue('System.ChangedDate');
  await expect(form.getByLabel('Projeto')).toHaveValue('');
  await expect(form.locator('#global-from')).toHaveValue('');
  await expect(form.getByText('A data inicial não pode ser posterior à data final.')).toBeHidden();

  await form.getByLabel('Projeto').selectOption('Alpha');
  await page.getByRole('button', { name: 'Por quadro' }).click();
  await page.locator('#activity-q').fill('login');
  const levels = page.locator('#kanban-levels');
  await expect(levels.getByRole('tab', { name: /Quadro do time/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Revisão de Código' })).toBeVisible();
  await expect(page.locator('#kanban-board .lane-head').filter({ hasText: 'Revisão de Código' })).toHaveAttribute('title', /Revisão de código/);
  await expect(page.getByRole('button', { name: /Ajustar login/ })).toBeVisible();
  await levels.getByRole('tab', { name: /Epics/ }).click();
  await expect(page.getByRole('heading', { name: 'Doing' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Épico do portal/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Revisão de Código' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Lista' }).click();
  await expect(levels).toBeHidden();
});

function measure(value, extra = {}) {
  return {
    availability: 'available',
    value,
    percent: extra.percent ?? null,
    explanation: extra.explanation ?? null,
  };
}

test('filtra a gestão e abre o recorte de sem responsável', async ({ page }) => {
  const seen = [];
  const rules = {
    pendingDefinition: 'Pendentes somam não iniciadas, em andamento e aguardando conclusão. Concluídas e removidas ficam de fora.',
    staleDays: 14,
    upcomingDays: 14,
    recentActivityDays: 7,
    attention: {
      unassigned: { minCount: 3, minPercent: 25 },
      stale: { minCount: 3, minPercent: 25 },
      bugs: { minCount: 2 },
      blocked: { minCount: 1 },
    },
    critical: { overdueMin: 1 },
    concentration: { minPending: 10, minPercent: 40 },
    completionRatioNote: 'Proporção de itens concluídos. Não é o progresso do projeto.',
  };
  const unavailable = {
    availability: 'missing_field',
    value: null,
    percent: null,
    explanation: 'O processo não devolveu a data de prazo nem a data alvo.',
  };
  const project = {
    name: 'Alpha',
    empty: false,
    situation: 'normal',
    situationReasons: [],
    concentration: false,
    total: measure(4),
    pending: measure(4),
    completed: measure(0),
    removed: measure(0),
    overdue: unavailable,
    stale: measure(1, { percent: 25 }),
    unassigned: measure(1, { percent: 25 }),
    bugs: measure(0),
    blocked: unavailable,
    upcoming: unavailable,
    completionRatio: measure(0),
    lastActivity: '2026-12-09T15:00:00Z',
    recent: true,
    categories: { Proposed: 2, InProgress: 2, Resolved: 0, Completed: 0, Removed: 0 },
    assignees: [{
      key: '__unassigned__',
      name: 'Não atribuído',
      unassigned: true,
      total: 1,
      pending: 1,
      categories: { Proposed: 1, InProgress: 0, Resolved: 0, Completed: 0, Removed: 0 },
    }],
  };
  const emptyGroup = { availability: 'missing_field', explanation: unavailable.explanation, items: [] };
  const payload = {
    referenceDate: '2026-12-10',
    syncedAt: '2026-12-10T15:00:00Z',
    rules,
    categories: {
      Proposed: measure(2),
      InProgress: measure(2),
      Resolved: measure(0),
      Completed: measure(0),
      Removed: measure(0),
      unknown: measure(0),
    },
    indicators: {
      projects: measure(1),
      recentProjects: measure(1),
      workItems: measure(4),
      pending: measure(4, { explanation: rules.pendingDefinition }),
      completed: measure(0),
      removed: measure(0),
      overdue: unavailable,
      stale: measure(1, { percent: 25 }),
      bugs: measure(0, { explanation: 'Somente o tipo Bug. O tipo Issue fica de fora desta conta.' }),
      unassigned: measure(1, { percent: 25 }),
      upcoming: unavailable,
      blocked: unavailable,
      completionRatio: measure(0, { explanation: rules.completionRatioNote }),
    },
    projects: [project],
    attention: {
      overdue: emptyGroup,
      stale: { availability: 'available', explanation: null, items: [] },
      upcoming: emptyGroup,
      bugs: { availability: 'available', explanation: 'Somente o tipo Bug.', items: [] },
      blocked: emptyGroup,
      unassigned: { availability: 'available', explanation: null, items: [] },
      concentration: { availability: 'available', explanation: rules.pendingDefinition, items: [] },
    },
    evolution: {
      createdByMonth: { availability: 'available', value: 1, explanation: null, points: [{ label: '2026-11', count: 1 }] },
      completedByMonth: { availability: 'missing_field', value: null, explanation: 'A data de conclusão não veio na sincronização. A data de alteração não substitui a conclusão.', points: [] },
      backlogOverTime: { availability: 'insufficient', value: null, explanation: 'A sincronização não guarda o histórico do estoque de pendências.', percent: null },
      bugsCreatedByMonth: { availability: 'available', value: 0, explanation: 'Nenhum bug no recorte.', points: [] },
      byState: { availability: 'available', value: 1, explanation: null, points: [{ label: 'New', count: 1 }] },
      byType: { availability: 'available', value: 1, explanation: null, points: [{ label: 'Task', count: 1 }] },
      byProject: { availability: 'available', value: 1, explanation: null, points: [{ label: 'Alpha', count: 1 }] },
      averageCompletionDays: { availability: 'missing_field', value: null, explanation: 'A data de conclusão não veio na sincronização. A média não usa a data de alteração.', percent: null },
      timeInState: { availability: 'insufficient', value: null, explanation: 'Não há histórico de revisões.', percent: null },
    },
    assignees: [],
  };

  await page.route('**/api/filters', async (route) => {
    await route.fulfill({
      json: {
        data: {
          projects: ['Alpha'],
          assignees: [],
          states: [],
          types: ['Task'],
          priorities: [2],
          dateFields: [
            { value: 'System.ChangedDate', label: 'Última alteração' },
            { value: 'System.CreatedDate', label: 'Criação' },
          ],
          syncedAt: '2026-12-10T15:00:00Z',
        },
      },
    });
  });
  await page.route('**/api/management**', async (route) => {
    seen.push(route.request().url());
    await route.fulfill({ json: { data: payload } });
  });
  await page.route('**/api/work-items**', async (route) => {
    const url = new URL(route.request().url());
    const matches = url.searchParams.get('project') === 'Alpha'
      && (url.searchParams.get('indicator') === 'unassigned'
        || url.searchParams.get('assignee') === '__unassigned__');
    await route.fulfill({
      json: {
        data: matches ? [workItem] : [],
        pagination: { page: 1, pageSize: 25, total: matches ? 1 : 0, totalPages: 1 },
        totalUnfiltered: 1,
      },
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Filtros' }).click();
  await page.locator('#global-form').getByLabel('Projeto').selectOption('Alpha');
  await expect.poll(() => seen.some((url) => url.includes('project=Alpha'))).toBe(true);
  await expect(page.getByRole('button', { name: /Alpha/ })).toContainText('pendentes');
  await page.getByRole('button', { name: /Alpha/ }).click();
  await expect(page).toHaveURL(/#\/projeto\/Alpha/);
  await expect(page.locator('#project-page h1')).toHaveText('Alpha');
  await page.getByRole('button', { name: 'Voltar à visão geral' }).click();
  await expect(page).toHaveURL(/#\/visao-geral/);
  await expect(page.getByRole('tab', { name: 'Visão geral' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /Alpha/ }).click();
  await expect(page).toHaveURL(/#\/projeto\/Alpha/);
  await expect(page.getByRole('tab', { name: 'Boards' })).toHaveCount(0);
  const projectPage = page.locator('#project-page');
  const overdueCard = projectPage.locator('#mgmt-kpis .metric').filter({ hasText: 'Atrasados' });
  await expect(overdueCard).toContainText('Indisponível');
  await expect(overdueCard).toContainText('data de prazo');
  await expect(overdueCard.locator('strong')).not.toHaveText('0');
  const unassignedCard = projectPage.getByRole('article').filter({ hasText: 'Não atribuído' });
  await expect(unassignedCard).toContainText('Sem colunas de quadro neste recorte.');
  await expect(unassignedCard).not.toContainText('Abertas');

  await projectPage.getByRole('button', { name: /Não atribuído/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Colunas dos quadros');
  await expect(dialog).toContainText('Sem colunas de quadro neste recorte.');
  await expect(dialog.getByRole('button', { name: /Abertas/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(dialog).toBeHidden();

  await projectPage.locator('#mgmt-kpis .metric').filter({ hasText: 'Sem responsável' }).click();
  await expect(page.getByRole('tab', { name: 'Atividades' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('cell', { name: 'Ajustar login' })).toBeVisible();
});

test('abre o work item do kanban sem alterar o quadro', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const unavailable = {
    availability: 'missing_field',
    value: null,
    percent: null,
    explanation: 'Campo ausente nesta sincronização.',
  };
  const project = {
    name: 'Alpha',
    empty: false,
    situation: 'normal',
    total: measure(1),
    pending: measure(1),
    completionRatio: measure(0, { explanation: 'Proporção de itens concluídos. Não é o progresso do projeto.' }),
    unassigned: measure(0),
    stale: measure(0),
    overdue: unavailable,
    bugs: unavailable,
    blocked: unavailable,
    lastActivity: '2026-12-09T15:00:00Z',
    categories: { Proposed: 0, InProgress: 1, Resolved: 0, Completed: 0, Removed: 0 },
    assignees: [],
    boards: {
      availability: 'available',
      explanation: '',
      outside: [],
      boards: [{
        id: 'issues',
        name: 'Issues',
        team: 'Time',
        columnField: 'WEF_X_Kanban.Column',
        total: 1,
        rows: [],
        unplaced: [],
        cardFields: [{ type: 'Issue', fields: ['System.Id', 'System.Title', 'System.AssignedTo', 'System.Tags'] }],
        columns: [{
          id: 'doing',
          name: 'Em Execução',
          count: 1,
          itemLimit: 0,
          isSplit: false,
          mappings: [],
          items: [{
            id: 42,
            title: 'Ajustar login',
            type: 'Issue',
            state: 'Doing',
            assignee: 'Ana Lima',
            tags: ['acesso'],
            priority: 2,
          }],
        }],
      }],
    },
  };
  const detail = {
    id: 42,
    title: 'Ajustar login',
    type: 'Issue',
    state: 'Doing',
    azureStateCategory: 'InProgress',
    project: 'Alpha',
    url: 'https://dev.azure.com/AzureDevOps/Alpha/_workitems/edit/42',
    descriptionHtml: '<p>Corrigir o acesso da intranet.</p>',
    acceptanceHtml: '<ul><li>Login válido</li></ul>',
    tags: ['acesso'],
    kanban: { board: 'Issues', column: 'Em Execução' },
    relations: {
      parent: null,
      children: [{ id: 43, type: 'Task', title: 'Revisar texto', state: 'To Do', azureStateCategory: 'Proposed', inSnapshot: true }],
    },
    extraFields: [{ name: 'Custom.Origem', label: 'Custom.Origem', value: 'Intranet' }],
    comments: {
      status: 'available',
      items: [{ id: 1, author: 'Ana Lima', createdDate: '2026-02-01T15:00:00Z', renderedHtml: '<p>Pode seguir.</p>', text: 'Pode seguir.' }],
    },
    history: { status: 'empty', items: [] },
    development: {
      status: 'available',
      branches: [{
        kind: 'branch',
        status: 'available',
        name: 'feature/login',
        repository: 'app',
        creator: 'Ana Lima',
        url: 'https://dev.azure.com/AzureDevOps/Alpha/_git/app?version=GBfeature%2Flogin',
      }],
      commits: [{
        kind: 'commit',
        status: 'available',
        id: 'abcdef1234567890',
        message: 'corrige login',
        author: 'Ana Lima',
        repository: 'app',
        workItemIds: [42],
        url: 'https://dev.azure.com/AzureDevOps/Alpha/_git/app/commit/abcdef1234567890',
      }],
      pullRequests: [{
        kind: 'pullRequest',
        status: 'available',
        id: 7,
        title: 'Ajuste de login',
        description: 'Inclui o fluxo novo.',
        author: 'Ana Lima',
        pullRequestStatus: 'active',
        source: 'refs/heads/feature/login',
        target: 'refs/heads/main',
        commits: [{ id: 'abcdef1234567890', message: 'corrige login' }],
        workItemIds: [42],
        url: 'https://dev.azure.com/AzureDevOps/Alpha/_git/app/pullrequest/7',
      }],
      builds: [{
        kind: 'build',
        status: 'available',
        id: 90,
        number: '20261211.1',
        buildStatus: 'completed',
        result: 'succeeded',
        definition: 'CI',
        url: 'https://dev.azure.com/AzureDevOps/Alpha/_build/results?buildId=90',
      }],
    },
    properties: {
      responsibility: [{ label: 'Responsável', value: 'Ana Lima' }],
      planning: [
        { label: 'Prioridade', value: 2 },
        { label: 'Área', value: 'Alpha' },
      ],
      dates: [{ label: 'Criado em', value: '2026-01-02T15:00:00Z' }],
      classification: [
        { label: 'Tipo', value: 'Issue' },
        { label: 'Estado', value: 'Doing', category: 'InProgress' },
      ],
    },
  };
  const child = {
    id: 43,
    title: 'Revisar texto',
    type: 'Task',
    state: 'To Do',
    project: 'Alpha',
    url: 'https://dev.azure.com/AzureDevOps/Alpha/_workitems/edit/43',
    descriptionHtml: '',
    acceptanceHtml: '',
    tags: [],
    kanban: null,
    boardColumn: null,
    relations: {
      parent: { id: 42, type: 'Issue', title: 'Ajustar login', state: 'Doing', inSnapshot: true },
      children: [],
    },
    extraFields: [],
    comments: { status: 'empty', items: [] },
    history: { status: 'unavailable', message: 'O histórico não foi coletado nesta sincronização.', items: [] },
    development: { status: 'unavailable', message: 'Os vínculos de desenvolvimento não foram coletados nesta sincronização.' },
    properties: {
      responsibility: [{ label: 'Responsável', value: 'Não atribuído' }],
      planning: [],
      dates: [],
      classification: [{ label: 'Estado', value: 'To Do' }],
    },
  };

  await page.route('**/api/filters', async (route) => {
    await route.fulfill({
      json: {
        data: {
          projects: ['Alpha'],
          assignees: [],
          states: [],
          types: ['Issue'],
          priorities: [],
          dateFields: [{ value: 'System.ChangedDate', label: 'Última alteração' }],
          syncedAt: '2026-12-10T15:00:00Z',
        },
      },
    });
  });
  await page.route('**/api/management**', async (route) => {
    await route.fulfill({
      json: {
        data: {
          syncedAt: '2026-12-10T15:00:00Z',
          rules: { pendingDefinition: 'Pendentes somam não iniciadas, em andamento e aguardando conclusão. Concluídas e removidas ficam de fora.' },
          categories: {
            Proposed: measure(0),
            InProgress: measure(1),
            Resolved: measure(0),
            Completed: measure(0),
            Removed: measure(0),
          },
          indicators: {
            pending: measure(1),
            completed: measure(0),
            completionRatio: project.completionRatio,
          },
          projects: [project],
          assignees: [],
        },
      },
    });
  });
  await page.route('**/api/work-items/42', async (route) => {
    await route.fulfill({ json: { data: detail } });
  });
  await page.route('**/api/work-items/43', async (route) => {
    await route.fulfill({ json: { data: child } });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/projeto/Alpha');
  await expect(page.locator('#project-page h1')).toHaveText('Alpha');
  const boardFilter = page.locator('#trello-filters select[data-board-filter="assignee"]');
  await boardFilter.selectOption('Ana Lima');
  await page.getByRole('button', { name: /Ajustar login/ }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Ajustar login' })).toBeVisible();
  await expect(dialog.locator('#item-kicker')).toContainText('Issue');
  await expect(dialog.locator('#item-kicker')).toContainText('#42');
  await expect(dialog.locator('#item-kicker')).toContainText('Alpha');
  await expect(dialog.locator('#item-header-meta .state-pill')).toHaveText('Doing');
  await expect(dialog.locator('#item-header-meta .state-pill')).toHaveClass(/state-progress/);
  await expect(dialog.locator('#item-header-meta .column-kicker')).toHaveText('Coluna');
  await expect(dialog.locator('#item-header-meta')).toContainText('Em Execução');
  await expect(dialog.locator('#item-header-meta')).toContainText('Issues');
  await expect(dialog.getByText('Corrigir o acesso da intranet.')).toBeVisible();
  await expect(dialog.getByText('Login válido')).toBeVisible();
  await expect(dialog.getByText('acesso', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Custom.Origem')).toBeVisible();
  await expect(dialog.getByText('Intranet', { exact: true })).toBeVisible();
  await expect(dialog.locator('.trello-avatar')).toHaveText('AL');
  await expect(dialog.getByRole('link', { name: 'Abrir no Azure DevOps' })).toHaveAttribute('href', detail.url);
  await expect(dialog.getByRole('button', { name: /Editar|Salvar|Comentar/ })).toHaveCount(0);
  await expect(dialog.getByText('Esforço')).toHaveCount(0);
  await expect(dialog.getByText('Bloqueio')).toHaveCount(0);
  const columns = await dialog.locator('.item-layout').evaluate((node) => getComputedStyle(node).gridTemplateColumns);
  expect(columns.split(' ').length).toBeGreaterThan(1);

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(dialog.locator('.item-properties')).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box.width).toBeLessThanOrEqual(390);

  await dialog.getByRole('tab', { name: /Comentários/ }).click();
  await expect(dialog.getByText('Pode seguir.')).toBeVisible();
  await dialog.getByRole('tab', { name: /Desenvolvimento/ }).click();
  await expect(dialog.getByText('feature/login', { exact: true })).toBeVisible();
  await expect(dialog.getByText('corrige login').first()).toBeVisible();
  await expect(dialog.getByText('Ajuste de login')).toBeVisible();
  await expect(dialog.getByText('20261211.1')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Abrir solicitação' })).toHaveAttribute('href', /pullrequest\/7/);
  await dialog.getByRole('tab', { name: /Relações/ }).click();
  await dialog.getByRole('button', { name: /Revisar texto/ }).click();
  await expect(dialog.getByRole('heading', { name: 'Revisar texto' })).toBeVisible();
  await expect(dialog.getByText('Sem descrição.')).toBeVisible();
  await dialog.getByRole('tab', { name: /Comentários/ }).click();
  await expect(dialog.getByText('Nenhum comentário neste item de trabalho.')).toBeVisible();
  await dialog.getByRole('tab', { name: /Histórico/ }).click();
  await expect(dialog.getByText('O histórico não foi coletado nesta sincronização.')).toBeVisible();
  await dialog.getByRole('tab', { name: /Desenvolvimento/ }).click();
  await expect(dialog.getByText('Os vínculos de desenvolvimento não foram coletados nesta sincronização.')).toBeVisible();
  await dialog.getByRole('tab', { name: 'Detalhes' }).click();
  await expect(dialog.getByText('Não atribuído')).toBeVisible();
  await expect(dialog.locator('.trello-avatar')).toHaveCount(0);
  await expect(dialog.getByRole('heading', { name: 'Etiquetas' })).toHaveCount(0);
  await expect(page).toHaveURL(/#\/projeto\/Alpha/);

  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(dialog).toBeHidden();
  await expect(boardFilter).toHaveValue('Ana Lima');
  await expect(page.locator('.trello-card')).toContainText('Ajustar login');
  expect(errors).toEqual([]);
});
