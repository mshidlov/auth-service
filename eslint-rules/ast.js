const HTTP_DECORATORS = new Set([
  'Get',
  'Post',
  'Put',
  'Patch',
  'Delete',
  'Head',
  'Options',
  'All',
]);

const decoratorName = (decorator) => {
  const { expression } = decorator;
  return (expression.callee ?? expression).name;
};

const findDecorator = (node, ...names) =>
  (node.decorators ?? []).find((it) => names.includes(decoratorName(it)));

const decoratorArgs = (decorator) => decorator?.expression.arguments ?? [];

/** Parameters written as `private x: X` are wrapped in a TSParameterProperty. */
const parametersOf = (method) =>
  method.value.params.map((it) => it.parameter ?? it);

const httpDecorator = (method) =>
  findDecorator(method, ...HTTP_DECORATORS.values());

const handlersOf = (classNode) =>
  classNode.body.body.filter(
    (it) => it.type === 'MethodDefinition' && httpDecorator(it),
  );

/** Visits `node` and its descendants; return false to skip the children. */
function walk(sourceCode, node, visit) {
  if (visit(node) === false) return;
  for (const key of sourceCode.visitorKeys[node.type] ?? []) {
    for (const child of [node[key]].flat()) {
      if (child) walk(sourceCode, child, visit);
    }
  }
}

function findAll(sourceCode, node, predicate) {
  const found = [];
  walk(sourceCode, node, (it) => {
    if (predicate(it)) found.push(it);
  });
  return found;
}

/** An empty handler, or one that only throws (NotImplementedException). */
const isStub = (method) => {
  const statements = method.value.body?.body ?? [];
  return !statements.length || statements[0].type === 'ThrowStatement';
};

const keyName = (property) =>
  property.computed ? undefined : (property.key?.name ?? property.key?.value);

const toPosix = (path) => path.replace(/\\/g, '/');

module.exports = {
  decoratorArgs,
  decoratorName,
  findAll,
  findDecorator,
  handlersOf,
  httpDecorator,
  isStub,
  keyName,
  parametersOf,
  toPosix,
  walk,
};
