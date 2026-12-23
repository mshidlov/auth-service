const ts = require('typescript');
const {
  findDecorator,
  handlersOf,
  httpDecorator,
  keyName,
  parametersOf,
  toPosix,
} = require('./ast');

const rule = (description, create) => ({
  meta: { type: 'problem', docs: { description }, schema: [] },
  create(context) {
    const services = context.sourceCode.parserServices;
    return create(context, services, services.program.getTypeChecker());
  },
});

const unwrap = (checker, type) => {
  const awaited = checker.getAwaitedType(type) ?? type;
  return checker.isArrayType(awaited)
    ? checker.getTypeArguments(awaited)[0]
    : awaited;
};

const returnType = (checker, services, method) => {
  const node = services.esTreeNodeToTSNodeMap.get(method);
  const signature = checker.getSignatureFromDeclaration(node);
  return unwrap(checker, checker.getReturnTypeOfSignature(signature));
};

const isObject = (type) =>
  Boolean(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection));

const declarationsOf = (symbol) => symbol.declarations ?? [];
const fileOf = (declaration) => toPosix(declaration.getSourceFile().fileName);
const isExternal = (declaration) =>
  /\/node_modules\//.test(fileOf(declaration));

function containsPrismaRow(checker, type, depth = 0) {
  const target = unwrap(checker, type);
  if (depth > 3 || !isObject(target)) return false;
  return checker.getPropertiesOfType(target).some((property) => {
    const declarations = declarationsOf(property);
    if (declarations.some((it) => /\/generated\/prisma\//.test(fileOf(it)))) {
      return true;
    }
    return (
      !declarations.some(isExternal) &&
      containsPrismaRow(checker, checker.getTypeOfSymbol(property), depth + 1)
    );
  });
}

const noPrismaRow = rule(
  'Services and controllers return DTOs, never Prisma rows',
  (context, services, checker) => ({
    MethodDefinition(node) {
      if (
        node.kind !== 'method' ||
        ['private', 'protected'].includes(node.accessibility) ||
        !node.value.body
      ) {
        return;
      }
      if (containsPrismaRow(checker, returnType(checker, services, node))) {
        context.report({
          node: node.key,
          message: 'Map the Prisma row to a DTO before returning it.',
        });
      }
    },
  }),
);

const isOnly = (type, flag) =>
  (type.isUnion() ? type.types : [type]).every((it) => it.flags & flag);

const PRISMA_CALL =
  /^(find(Unique|First|Many)(OrThrow)?|create(Many)?|update(Many)?|upsert|delete(Many)?|count|aggregate|groupBy)$/;

const idConversion = rule(
  'Ids are BigInt in repositories and Number in services',
  (context, services, checker) => {
    const inRepository = context.filename.endsWith('.repository.ts');
    const enclosingCalls = (node) =>
      context.sourceCode
        .getAncestors(node)
        .filter((it) => it.type === 'CallExpression');
    const isPrismaCall = (call) =>
      PRISMA_CALL.test(call.callee.property?.name ?? '');
    const isRepositoryCall = (call) =>
      /repo(sitory)?$/i.test(call.callee.object?.property?.name ?? '');
    return {
      'CallExpression ObjectExpression > Property'(node) {
        const type = checker.getTypeAtLocation(
          services.esTreeNodeToTSNodeMap.get(node.value),
        );
        if (
          inRepository &&
          /^id$|Id$/.test(keyName(node) ?? '') &&
          isOnly(type, ts.TypeFlags.NumberLike) &&
          enclosingCalls(node).some(isPrismaCall)
        ) {
          context.report({
            node: node.value,
            message: 'Convert ids with BigInt(...) before they reach Prisma.',
          });
        }
        if (
          !inRepository &&
          isOnly(type, ts.TypeFlags.BigIntLike) &&
          !enclosingCalls(node).some(isRepositoryCall)
        ) {
          context.report({
            node: node.value,
            message: 'JSON cannot hold a BigInt; convert it with Number(...).',
          });
        }
      },
    };
  },
);

const importedFrom = (sourceFile, module) =>
  sourceFile.statements
    .filter(
      (it) => ts.isImportDeclaration(it) && it.moduleSpecifier.text === module,
    )
    .flatMap((it) => it.importClause?.namedBindings?.elements ?? [])
    .map((it) => it.name.text);

function dtoProblems(checker, type, needsValidation, seen = new Set()) {
  if (seen.has(type) || !isObject(type)) return [];
  seen.add(type);
  return checker.getPropertiesOfType(type).flatMap((property) => {
    const [declaration] = declarationsOf(property);
    if (
      !declaration ||
      isExternal(declaration) ||
      /\/generated\/prisma\//.test(fileOf(declaration))
    ) {
      return [];
    }
    if (ts.isMethodDeclaration(declaration)) return [];
    const isGetter = ts.isGetAccessor(declaration);
    if (!isGetter && !ts.isPropertyDeclaration(declaration)) {
      return [`${property.name} (declare it in a DTO class)`];
    }
    const sourceFile = declaration.getSourceFile();
    const label = `${declaration.parent.name?.text}.${property.name}`;
    const decorators = (ts.getDecorators(declaration) ?? [])
      .map((it) => it.expression)
      .filter(ts.isCallExpression);
    const problems = [];
    const documented = decorators.some(
      (it) =>
        /^ApiProperty(Optional)?$/.test(it.expression.getText(sourceFile)) &&
        [/^(type|enum)$/, /^example$/].every((key) =>
          it.arguments[0]?.properties?.some((entry) =>
            key.test(entry.name?.text),
          ),
        ),
    );
    if (!documented) {
      problems.push(`${label} (@ApiProperty with type and example)`);
    }
    // Anything else on a field is a validator, built in or the project's own.
    const otherDecorators = [
      ...importedFrom(sourceFile, '@nestjs/swagger'),
      ...importedFrom(sourceFile, 'class-transformer'),
    ];
    if (
      needsValidation &&
      !isGetter &&
      !decorators.some(
        (it) => !otherDecorators.includes(it.expression.getText(sourceFile)),
      )
    ) {
      problems.push(`${label} (class-validator decorator)`);
    }
    return [
      ...problems,
      ...dtoProblems(
        checker,
        unwrap(checker, checker.getTypeOfSymbol(property)),
        needsValidation,
        seen,
      ),
    ];
  });
}

const dtoContract = rule(
  'Request DTOs are validated, request and response DTOs are documented',
  (context, services, checker) => ({
    ClassBody({ parent }) {
      for (const handler of handlersOf(parent)) {
        const report = (node, problems) => {
          if (problems.length) {
            context.report({
              node,
              message: `DTO fields are missing decorators: ${problems.join(', ')}.`,
            });
          }
        };
        for (const param of parametersOf(handler)) {
          if (!findDecorator(param, 'Body')) continue;
          const type = unwrap(checker, services.getTypeAtLocation(param));
          if (isObject(type)) {
            report(param, dtoProblems(checker, type, true));
          } else {
            context.report({
              node: param,
              message: 'Type @Body() with a DTO class, so it is validated.',
            });
          }
        }
        report(
          httpDecorator(handler),
          dtoProblems(checker, returnType(checker, services, handler), false),
        );
      }
    },
  }),
);

module.exports = {
  'no-prisma-row': noPrismaRow,
  'id-conversion': idConversion,
  'dto-contract': dtoContract,
};
