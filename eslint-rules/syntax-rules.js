const {
  decoratorArgs,
  findAll,
  findDecorator,
  handlersOf,
  httpDecorator,
  isStub,
  keyName,
  parametersOf,
  walk,
} = require('./ast');

const rule = (description, create) => ({
  meta: { type: 'problem', docs: { description }, schema: [] },
  create,
});

const isLoggerCall = (node, method) =>
  node.type === 'CallExpression' &&
  node.callee.type === 'MemberExpression' &&
  node.callee.object.property?.name === 'logger' &&
  node.callee.property.name === method;

/** Calls of an injected service; reading configuration does not count. */
const serviceCallsIn = (sourceCode, node) =>
  findAll(sourceCode, node, (it) => {
    if (it.type !== 'CallExpression') return false;
    const name = it.callee.object?.property?.name ?? '';
    return /Service$/.test(name) && name !== 'configService';
  });

const handlerLogging = rule(
  'Handlers log attempt, success and failure around one service call and rethrow',
  (context) => ({
    ClassBody({ parent }) {
      const { sourceCode } = context;
      for (const handler of handlersOf(parent)) {
        if (isStub(handler)) continue;
        const has = (node, predicate) =>
          findAll(sourceCode, node, predicate).length > 0;
        const catches = findAll(
          sourceCode,
          handler.value.body,
          (it) => it.type === 'CatchClause',
        );
        const problems = [];
        if (!has(handler.value.body, (it) => isLoggerCall(it, 'log'))) {
          problems.push('log the attempt and the success with this.logger.log');
        }
        if (!catches.length) {
          problems.push('wrap the service call in try/catch');
        }
        for (const clause of catches) {
          if (!has(clause, (it) => isLoggerCall(it, 'error'))) {
            problems.push('log the failure with this.logger.error');
          }
          // A browser redirect flow answers with an error page instead.
          const redirects = (it) =>
            it.type === 'CallExpression' &&
            it.callee.property?.name === 'redirect';
          if (
            !has(clause, (it) => it.type === 'ThrowStatement' || redirects(it))
          ) {
            problems.push('rethrow the error');
          }
        }
        const serviceCalls = serviceCallsIn(sourceCode, handler.value.body);
        if (serviceCalls.length > 1) {
          problems.push('call one service method and move the logic into it');
        }
        if (problems.length) {
          context.report({
            node: handler.key,
            message: `Route handler must: ${problems.join('; ')}.`,
          });
        }
      }
    },
  }),
);

const routeParams = rule(
  'Route parameters are camelCase and match the decorated arguments',
  (context) => ({
    ClassBody({ parent }) {
      const pathOf = (decorator) => {
        const [path] = decoratorArgs(decorator);
        if (!path) return '';
        return path.type === 'Literal' ? String(path.value) : undefined;
      };
      const prefix = pathOf(findDecorator(parent, 'Controller'));
      for (const handler of handlersOf(parent)) {
        const decorator = httpDecorator(handler);
        const path = pathOf(decorator);
        if (path === undefined || prefix === undefined) continue;
        const names = [
          ...`${prefix}/${path}`.matchAll(/[:*]([^/{}():*.]+)/g),
        ].map((it) => it[1].replace(/-$/, ''));
        for (const name of names) {
          if (!/^[a-z][A-Za-z0-9]*$/.test(name)) {
            context.report({
              node: decorator,
              message: `Route parameter ":${name}" must be camelCase; Express does not match names with dashes.`,
            });
          }
        }
        for (const param of parametersOf(handler)) {
          const paramDecorator = findDecorator(param, 'Param', 'IntParam');
          const [arg] = decoratorArgs(paramDecorator);
          if (arg?.type === 'Literal' && !names.includes(arg.value)) {
            context.report({
              node: arg,
              message: `Route "${path}" has no parameter ":${arg.value}".`,
            });
          }
          if (
            findDecorator(param, 'Param') &&
            param.typeAnnotation?.typeAnnotation.type === 'TSNumberKeyword'
          ) {
            context.report({
              node: param,
              message: 'Use @IntParam() for numeric route parameters.',
            });
          }
        }
      }
    },
  }),
);

const guardedRoutes = rule(
  'Routes are guarded or explicitly public, and guarded writes need a permission',
  (context) => ({
    ClassBody({ parent }) {
      for (const handler of handlersOf(parent)) {
        const isPublic = findDecorator(handler, 'Public');
        if (isPublic) {
          const commented = [
            ...context.sourceCode.getCommentsInside(handler),
            ...context.sourceCode.getCommentsBefore(handler),
          ].some((it) => it.range[0] < handler.key.range[0]);
          if (!commented) {
            context.report({
              node: isPublic,
              message: 'Explain in a comment why this route is @Public().',
            });
          }
          continue;
        }
        if (
          !findDecorator(handler, 'UseGuards') &&
          !findDecorator(parent, 'UseGuards')
        ) {
          context.report({
            node: handler.key,
            message:
              'Add @UseGuards(JwtGuard), or @Public() with a comment that says why.',
          });
        } else if (
          findDecorator(handler, 'Post', 'Put', 'Patch', 'Delete') &&
          !findDecorator(handler, 'RequirePermissions')
        ) {
          context.report({
            node: handler.key,
            message: 'A route that writes needs @RequirePermissions(...).',
          });
        }
      }
    },
  }),
);

/** `@Param('id')`, `@IntParam('id')`, `@Query('userId')`. */
const takesId = (param) =>
  findDecorator(param, 'Param', 'IntParam') ||
  /^id$|Id$/.test(decoratorArgs(findDecorator(param, 'Query'))[0]?.value ?? '');

const accountScope = rule(
  "Handlers that take a path parameter or a query id pass the caller's account on",
  (context) => ({
    ClassBody({ parent }) {
      const { sourceCode } = context;
      for (const handler of handlersOf(parent)) {
        // Nest runs the guards of the controller and of the handler.
        const guards = [handler, parent].flatMap((it) =>
          decoratorArgs(findDecorator(it, 'UseGuards')),
        );
        const params = parametersOf(handler);
        if (
          isStub(handler) ||
          findDecorator(handler, 'Public') ||
          !guards.some((it) => it.name === 'JwtGuard') ||
          !params.some(takesId)
        ) {
          continue;
        }
        const payload = params.find((it) => findDecorator(it, 'JwtPayload'));
        const carriesAccount = (it) =>
          (it.type === 'MemberExpression' && it.property.name === 'account') ||
          (it.type === 'Identifier' &&
            (/^account(Id)?$/.test(it.name) || it.name === payload?.name));
        const passesAccount = (call) =>
          call.arguments.some((arg) => {
            let found = false;
            walk(sourceCode, arg, (it) => {
              found ||= carriesAccount(it);
              // In `jwtPayload.id` the payload itself is not passed on.
              return it.type !== 'MemberExpression';
            });
            return found;
          });
        const calls = serviceCallsIn(sourceCode, handler.value.body);
        if (!calls.length || !calls.every(passesAccount)) {
          context.report({
            node: handler.key,
            message:
              "Pass the caller's jwtPayload.account to the service, so the query is scoped to it.",
          });
        }
      }
    },
  }),
);

const SECRET_WORDS = new Set([
  'authorization',
  'cookie',
  'credential',
  'email',
  'passwd',
  'password',
  'secret',
  'token',
  'username',
]);
// `emailId`, `tokenService` and `passwordLength` do not hold the value itself.
const HARMLESS_ENDING =
  /^(ids?|bytes|config|count|length|module|purpose|repository|service|size|template|ttl|type|version)$/;
const HARMLESS_START = /^(is|has|should|can|needs|requires)$/;

const wordsOf = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

function isSecretName(name) {
  const words = wordsOf(name);
  if (
    !words.length ||
    HARMLESS_START.test(words[0]) ||
    HARMLESS_ENDING.test(words.at(-1))
  ) {
    return false;
  }
  return (
    words.some((it) => SECRET_WORDS.has(it.replace(/s$/, ''))) ||
    /(^|_)(api_key|user_name)(_|$)/.test(words.join('_'))
  );
}

/** Objects that carry secrets when they are logged as a whole. */
const isRequestObject = (name) =>
  /^(req|request|headers|body|dto)$/.test(wordsOf(name).at(-1) ?? '');

const sensitiveLog = rule(
  'Logs never contain emails, usernames, tokens, secrets or request bodies',
  (context) => ({
    CallExpression(node) {
      const { sourceCode } = context;
      const { callee } = node;
      if (callee.type !== 'MemberExpression') return;
      const target = callee.object.property?.name ?? callee.object.name;
      if (!['logger', 'Logger', 'console'].includes(target)) return;

      const report = (it, name) =>
        context.report({
          node: it,
          message: `Do not log "${name}"; log an id instead.`,
        });
      // `partial`: only a part of this value is logged, as in `request.ip`.
      const inspect = (root, partial = false) =>
        walk(sourceCode, root, (it) => {
          switch (it.type) {
            case 'Identifier':
              if (
                isSecretName(it.name) ||
                (!partial && isRequestObject(it.name))
              ) {
                report(it, it.name);
              }
              return false;
            case 'MemberExpression': {
              const name = it.computed ? it.property.value : it.property.name;
              if (typeof name !== 'string') {
                inspect(it.object, partial);
              } else if (
                isSecretName(name) ||
                (!partial && isRequestObject(name))
              ) {
                report(it, name);
              } else if (!HARMLESS_ENDING.test(wordsOf(name).at(-1) ?? '')) {
                inspect(it.object, true);
              }
              return false;
            }
            case 'Property':
              inspect(it.value, partial);
              return false;
            case 'ConditionalExpression':
              inspect(it.consequent, partial);
              inspect(it.alternate, partial);
              return false;
            case 'UnaryExpression':
              return false;
            case 'CallExpression': {
              const name = it.callee.property?.name ?? it.callee.name ?? '';
              if (/^(hide|mask|redact)/.test(name)) return false;
              if (isSecretName(name)) {
                report(it, name);
                return false;
              }
              if (it.callee.object) inspect(it.callee.object, true);
              it.arguments.forEach((arg) => inspect(arg, partial));
              return false;
            }
          }
        });
      node.arguments.forEach((arg) => inspect(arg));
    },
  }),
);

const isTransaction = (node) =>
  node.type === 'CallExpression' &&
  node.callee.property?.name === '$transaction';

const transactionClient = rule(
  'Inside $transaction only the client passed to the callback is used',
  (context) => ({
    CallExpression(node) {
      const [callback] = node.arguments;
      if (!isTransaction(node) || !callback?.body) return;
      const client = context.sourceCode.getText(node.callee.object);
      walk(context.sourceCode, callback.body, (it) => {
        if (
          it.type === 'MemberExpression' &&
          context.sourceCode.getText(it) === client
        ) {
          context.report({
            node: it,
            message: `"${client}" runs outside this transaction; use the callback's client.`,
          });
          return false;
        }
      });
    },
  }),
);

const WRITES =
  /^(create|createMany|update|updateMany|upsert|delete|deleteMany)$/;

const longest = (...lists) =>
  lists.reduce((best, it) => (it.length > best.length ? it : best), []);

const leaves = (statement) => {
  const last =
    statement?.type === 'BlockStatement' ? statement.body.at(-1) : statement;
  return ['ReturnStatement', 'ThrowStatement'].includes(last?.type);
};

/** The writes on the path through `node` that has the most of them. */
function writesOnOnePath(sourceCode, node) {
  const visit = (it) => writesOnOnePath(sourceCode, it);
  if (!node || isTransaction(node)) return [];
  switch (node.type) {
    case 'BlockStatement': {
      const run = ([first, ...rest]) => {
        if (!first) return [];
        if (first.type === 'IfStatement' && leaves(first.consequent)) {
          return [
            ...visit(first.test),
            ...longest(visit(first.consequent), [
              ...visit(first.alternate),
              ...run(rest),
            ]),
          ];
        }
        return [...visit(first), ...run(rest)];
      };
      return run(node.body);
    }
    case 'IfStatement':
    case 'ConditionalExpression':
      return [
        ...visit(node.test),
        ...longest(visit(node.consequent), visit(node.alternate)),
      ];
    case 'SwitchStatement':
      return longest(...node.cases.map((it) => it.consequent.flatMap(visit)));
    case 'TryStatement':
      return [
        ...longest(visit(node.block), visit(node.handler)),
        ...visit(node.finalizer),
      ];
  }
  const nested = (sourceCode.visitorKeys[node.type] ?? [])
    .flatMap((key) => node[key])
    .filter(Boolean)
    .flatMap(visit);
  const isWrite =
    node.type === 'CallExpression' &&
    WRITES.test(node.callee.property?.name ?? '') &&
    node.callee.object.object?.object?.type === 'ThisExpression';
  return isWrite ? [node, ...nested] : nested;
}

const atomicWrites = rule(
  'A repository method with several writes runs them in one transaction',
  (context) => ({
    MethodDefinition(node) {
      const writes = writesOnOnePath(context.sourceCode, node.value.body);
      if (writes.length > 1) {
        context.report({
          node: writes[1],
          message: 'Run the writes of one method in a single $transaction.',
        });
      }
    },
  }),
);

/** Whether a `where` object filters on isDeleted, directly or inside AND. */
const filtersDeleted = (where) =>
  where?.type === 'ObjectExpression' &&
  where.properties.some(
    (it) =>
      it.type === 'SpreadElement' ||
      keyName(it) === 'isDeleted' ||
      (keyName(it) === 'AND' &&
        (it.value.elements ?? [it.value]).some(filtersDeleted)),
  );

const softDelete = rule('Queries on user filter on isDeleted', (context) => ({
  CallExpression(node) {
    const { callee } = node;
    if (
      !/^(find\w+|count|update|updateMany)$/.test(
        callee.property?.name ?? '',
      ) ||
      callee.object.type !== 'MemberExpression' ||
      callee.object.property.name !== 'user'
    ) {
      return;
    }
    const [args] = node.arguments;
    if (args && args.type !== 'ObjectExpression') return;
    const where = args?.properties.find((it) => keyName(it) === 'where');
    if (where && where.value.type !== 'ObjectExpression') return;
    if (!filtersDeleted(where?.value)) {
      context.report({
        node: callee.property,
        message: 'Filter user queries on isDeleted.',
      });
    }
  },
}));

const duplicateMapper = rule(
  'An entity is mapped to its DTO in one place',
  (context) => {
    const seen = new Set();
    return {
      ObjectExpression(node) {
        const keys = node.properties.map(keyName);
        if (keys.length < 5 || keys.includes(undefined)) return;
        const shape = keys.sort().join();
        if (seen.has(shape)) {
          context.report({
            node,
            message:
              'This object is already built elsewhere in the file; share one private mapper.',
          });
        }
        seen.add(shape);
      },
    };
  },
);

const prismaNaming = rule(
  'Prisma models and enums are snake_case, fields are camelCase',
  (context) => ({
    Program() {
      let block;
      context.sourceCode.lines.forEach((line, index) => {
        const open = /^\s*(model|enum|\w+)\s+(\w+)\s*\{/.exec(line);
        const report = (name, expected) =>
          context.report({
            loc: { line: index + 1, column: line.indexOf(name) },
            message: `"${name}" must be ${expected}.`,
          });
        if (open) {
          block = open[1];
          if (
            ['model', 'enum'].includes(block) &&
            !/^[a-z][a-z0-9_]*$/.test(open[2])
          ) {
            report(open[2], 'snake_case');
          }
        } else if (/^\s*\}/.test(line)) {
          block = undefined;
        } else if (block === 'model') {
          const field = /^\s*(\w+)\s+\w/.exec(line)?.[1];
          if (field && !/^[a-z][A-Za-z0-9]*$/.test(field)) {
            report(field, 'camelCase');
          }
        }
      });
    },
  }),
);

module.exports = {
  'handler-logging': handlerLogging,
  'route-params': routeParams,
  'guarded-routes': guardedRoutes,
  'account-scope': accountScope,
  'no-sensitive-log': sensitiveLog,
  'transaction-client': transactionClient,
  'atomic-writes': atomicWrites,
  'user-soft-delete': softDelete,
  'no-duplicate-mapper': duplicateMapper,
  'prisma-naming': prismaNaming,
};
