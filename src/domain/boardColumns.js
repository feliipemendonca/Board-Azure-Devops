// Padrão de colunas dos quadros de time da organização (Backlog … Concluído).
// O Azure DevOps devolve o nome digitado em cada projeto, com variações de
// caixa, acento, plural e grafia ("Revisão de código", "Concluidos", "Bloquado").
// Aqui cada nome é reconhecido pelo padrão; o nome real continua no quadro.
const STANDARD_COLUMNS = [
  { key: 'backlog', label: 'Backlog', pattern: /^backlog$/ },
  { key: 'todo', label: 'A Fazer', pattern: /^a fazer$/ },
  { key: 'doing', label: 'Em Execução', pattern: /execu/ },
  { key: 'blocked', label: 'Bloqueado', pattern: /^bloq/ },
  { key: 'review', label: 'Revisão de Código', pattern: /^revis/ },
  { key: 'testing', label: 'Testes Funcionais', pattern: /^testes?\b/ },
  { key: 'done', label: 'Concluído', pattern: /^conclu/ },
];

function plainName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

// Chave do padrão para o nome da coluna, ou null quando o nome é de outro padrão.
function standardColumnKey(name) {
  const plain = plainName(name);
  if (!plain) return null;
  return STANDARD_COLUMNS.find((column) => column.pattern.test(plain))?.key || null;
}

function standardColumn(key) {
  const index = STANDARD_COLUMNS.findIndex((column) => column.key === key);
  if (index === -1) return null;
  return { key, label: STANDARD_COLUMNS[index].label, order: index };
}

// Quadro do time: o que segue o padrão (pelo menos metade das colunas reconhecidas).
// Quadros de Epics e Features (To Do/Doing/Done, New/Active/Closed) ficam de fora.
function isStandardBoard(columns) {
  const keys = new Set((columns || []).map((column) => standardColumnKey(column?.name)).filter(Boolean));
  return keys.size >= Math.ceil(STANDARD_COLUMNS.length / 2);
}

module.exports = {
  STANDARD_COLUMNS,
  plainName,
  standardColumnKey,
  standardColumn,
  isStandardBoard,
};
