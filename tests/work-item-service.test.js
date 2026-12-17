const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { HttpError } = require('../src/errors/httpError');
const {
  buildWiql,
  chunkIds,
  collectWorkItemIds,
  fetchWorkItemBatches,
  listStateCategories,
} = require('../src/services/azure/workItemService');
const { FULL_FIELDS } = require('../src/services/azure/constants');

describe('consulta WIQL e lotes', () => {
  test('escapa aspas do projeto e pagina pelo último id', () => {
    assert.equal(
      buildWiql("O'Brien", 10),
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = 'O''Brien' AND [System.Id] > 10 ORDER BY [System.Id] ASC",
    );
  });

  test('recusa lote acima do limite da API', () => {
    assert.throws(() => chunkIds([1], 201), (error) => error instanceof HttpError);
    assert.deepEqual(chunkIds([1, 2, 3], 2), [[1, 2], [3]]);
  });

  test('continua a leitura enquanto a página vem cheia', async () => {
    const calls = [];
    const ids = await collectWorkItemIds(async (lastId) => {
      calls.push(lastId);
      if (lastId === 0) return [1, 2, 3];
      if (lastId === 3) return [4, 5];
      return [];
    }, 3);

    assert.deepEqual(calls, [0, 3]);
    assert.deepEqual(ids, [1, 2, 3, 4, 5]);
  });

  test('não consulta o Azure quando não há ids', async () => {
    let calls = 0;
    const result = await fetchWorkItemBatches([], async () => {
      calls += 1;
      return [];
    });
    assert.equal(calls, 0);
    assert.equal(result.fieldMode, 'full');
  });

  test('remove campo opcional rejeitado e mantém lotes de 200', async () => {
    const calls = [];
    const ids = Array.from({ length: 450 }, (_, index) => index + 1);
    let rejected = false;

    const result = await fetchWorkItemBatches(ids, async (chunk, fields) => {
      calls.push({ size: chunk.length, hasStoryPoints: fields.includes('Microsoft.VSTS.Scheduling.StoryPoints') });
      if (!rejected && fields.includes('Microsoft.VSTS.Scheduling.StoryPoints')) {
        rejected = true;
        const error = new Error('campo inválido');
        error.status = 400;
        error.details = "The field 'Microsoft.VSTS.Scheduling.StoryPoints' does not exist.";
        throw error;
      }
      return chunk.map((id) => ({ id }));
    }, { batchSize: 200, fields: FULL_FIELDS });

    assert.deepEqual(calls.map((call) => call.size), [200, 200, 200, 50]);
    assert.equal(calls[0].hasStoryPoints, true);
    assert.equal(calls[1].hasStoryPoints, false);
    assert.equal(calls[3].hasStoryPoints, false);
    assert.deepEqual(result.dropped, ['Microsoft.VSTS.Scheduling.StoryPoints']);
    assert.equal(result.items.length, 450);
    assert.equal(result.fieldMode, 'reduced');
  });

  test('remove prazo ou bloqueio rejeitados e mantém a conclusão no mesmo lote', async () => {
    const rejected = new Set();
    const result = await fetchWorkItemBatches([1, 2], async (_chunk, fields) => {
      const blocking = [
        'Microsoft.VSTS.Scheduling.DueDate',
        'Microsoft.VSTS.Scheduling.TargetDate',
        'Microsoft.VSTS.CMMI.Blocked',
      ].find((field) => fields.includes(field));
      if (blocking && !rejected.has(blocking)) {
        rejected.add(blocking);
        const error = new Error('campo inválido');
        error.status = 400;
        error.details = `The field '${blocking}' does not exist.`;
        throw error;
      }
      return [{ id: 1 }, { id: 2 }];
    }, { fields: FULL_FIELDS });

    assert.equal(result.items.length, 2);
    assert.equal(result.fields.includes('Microsoft.VSTS.Common.ClosedDate'), true);
    assert.equal(result.fields.includes('Microsoft.VSTS.Scheduling.DueDate'), false);
    assert.equal(result.fields.includes('Microsoft.VSTS.Scheduling.TargetDate'), false);
    assert.equal(result.fields.includes('Microsoft.VSTS.CMMI.Blocked'), false);
    assert.equal(result.fieldMode, 'reduced');
  });

  test('registra ids omitidos pelo lote', async () => {
    const result = await fetchWorkItemBatches([7, 8], async () => [{ id: 7 }]);
    assert.deepEqual(result.missingIds, [8]);
  });
});

describe('categorias oficiais de status', () => {
  test('indexa a categoria retornada para cada tipo e ignora categoria desconhecida', async () => {
    const calls = [];
    const client = {
      async get(url) {
        calls.push(url);
        if (url.endsWith('/states')) {
          return {
            data: {
              value: [
                { name: 'To Do', category: 'Proposed' },
                { name: 'Done', category: 'Invented' },
              ],
            },
          };
        }
        return {
          data: {
            value: [
              {
                name: 'Bug',
                states: [
                  { name: 'New', category: 'Proposed' },
                  { name: 'Resolved', category: 'Resolved' },
                  { name: 'Closed', category: 'Completed' },
                ],
              },
              { name: 'Task', states: [] },
            ],
          },
        };
      },
    };

    const categories = await listStateCategories(client, 'Alpha');
    assert.equal(categories.get('Bug\0Resolved'), 'Resolved');
    assert.equal(categories.get('Bug\0Closed'), 'Completed');
    assert.equal(categories.get('Task\0To Do'), 'Proposed');
    assert.equal(categories.has('Task\0Done'), false);
    assert.equal(calls.some((url) => url.endsWith('/states')), true);
  });

  test('segue sem categorias quando a lista de tipos falha', async () => {
    const categories = await listStateCategories({
      async get() {
        const error = new Error('sem permissão');
        error.status = 403;
        throw error;
      },
    }, 'Alpha');
    assert.equal(categories.size, 0);
  });
});
