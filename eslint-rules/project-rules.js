const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { decoratorName, toPosix } = require('./ast');

const rule = (description, create) => ({
  meta: { type: 'problem', docs: { description }, schema: [] },
  create,
});

const read = (file) =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';

const FIRST_LINE = { line: 1, column: 0 };

const ROLES = [
  'config',
  'constants',
  'controller',
  'decorator',
  'dto',
  'enum',
  'exception',
  'factory',
  'filter',
  'guard',
  'interceptor',
  'interface',
  'logger',
  'middleware',
  'module',
  'pipe',
  'repository',
  'service',
  'store',
  'strategy',
  'type',
  'util',
];
const CLASS_ROLES =
  /(Config|Controller|Dto|Exception|Filter|Guard|Interceptor|Middleware|Module|Pipe|Repository|Service|Strategy)$/;

const fileNaming = rule(
  'Files are named <feature>.<role>.ts and hold the class of that role',
  (context) => {
    if (context.filename.endsWith('.d.ts')) return {};
    const name = path.basename(context.filename, '.ts');
    const [base, role, ...rest] = name.split('.');
    return {
      Program() {
        const report = (message) =>
          context.report({ loc: FIRST_LINE, message });
        if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(base)) {
          report(`File name "${base}" must be kebab-case.`);
        }
        if (rest.length || (role && !ROLES.includes(role))) {
          report(
            `Name files <feature>.<role>.ts with one of the roles ${ROLES.join(', ')}.`,
          );
        }
        if (role === 'dto' && !/\/entities\//.test(toPosix(context.filename))) {
          report('DTOs belong in an entities/ directory.');
        }
      },
      ClassDeclaration(node) {
        const expected =
          (node.decorators ?? [])
            .map(decoratorName)
            .find((it) => it === 'Controller' || it === 'Module') ??
          CLASS_ROLES.exec(node.id?.name ?? '')?.[1];
        if (expected && expected.toLowerCase() !== role) {
          context.report({
            node: node.id ?? node,
            message: `Move this class to a *.${expected.toLowerCase()}.ts file.`,
          });
        }
      },
    };
  },
);

const entityExported = rule(
  'Everything in entities/ is exported from its index.ts',
  (context) => ({
    Program() {
      const directory = path.dirname(context.filename);
      const name = path.basename(context.filename, '.ts');
      if (path.basename(directory) !== 'entities' || name === 'index') return;
      const exported = [
        ...read(path.join(directory, 'index.ts')).matchAll(
          /from\s+['"]\.\/([^'"]+)['"]/g,
        ),
      ].map((it) => it[1]);
      if (!exported.includes(name)) {
        context.report({
          loc: FIRST_LINE,
          message: `Export "./${name}" from entities/index.ts.`,
        });
      }
    },
  }),
);

const importViaIndex = rule(
  'Other directories are imported through their index.ts',
  (context) => {
    const check = (node) => {
      const source = node.source?.value;
      if (!source?.startsWith('.')) return;
      const from = path.dirname(context.filename);
      const target = path.resolve(from, source);
      const directory = path.dirname(target);
      const inside = !path.relative(directory, from).startsWith('..');
      if (inside || !fs.existsSync(`${target}.ts`)) return;
      if (/\bexport\b/.test(read(path.join(directory, 'index.ts')))) {
        context.report({
          node: node.source,
          message: `Import from "${path.posix.dirname(source)}" instead of a file inside it.`,
        });
      }
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
);

const parse = (file) =>
  ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);

const resolveImport = (from, source) => {
  const target = path.resolve(path.dirname(from), source);
  return [`${target}.ts`, path.join(target, 'index.ts')].find((it) =>
    fs.existsSync(it),
  );
};

/** The file that declares `name`, following re-exports from `file`. */
function declaringFile(file, name, seen = new Set()) {
  if (!file || seen.has(file)) return undefined;
  seen.add(file);
  const { statements } = parse(file);
  if (statements.some((it) => it.name?.text === name)) return file;
  for (const it of statements) {
    if (!ts.isExportDeclaration(it) || !it.moduleSpecifier) continue;
    const named = it.exportClause?.elements;
    const match = named?.find((element) => element.name.text === name);
    if (named && !match) continue;
    const found = declaringFile(
      resolveImport(file, it.moduleSpecifier.text),
      match?.propertyName?.text ?? name,
      seen,
    );
    if (found) return found;
  }
  return undefined;
}

/** Files of the classes that a module lists under imports or controllers. */
function registeredFiles(file) {
  const sourceFile = parse(file);
  const imported = new Map();
  const variables = new Map();
  const lists = [];
  const collect = (node) => {
    if (ts.isImportDeclaration(node)) {
      for (const it of node.importClause?.namedBindings?.elements ?? []) {
        imported.set(it.name.text, {
          source: node.moduleSpecifier.text,
          name: (it.propertyName ?? it.name).text,
        });
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      variables.set(node.name.getText(), node.initializer);
    }
    if (
      ts.isPropertyAssignment(node) &&
      ['imports', 'controllers'].includes(node.name.getText())
    ) {
      lists.push(node.initializer);
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);

  const files = [];
  const visited = new Set();
  const visit = (node) => {
    if (ts.isIdentifier(node) && !visited.has(node.text)) {
      visited.add(node.text);
      const { source, name } = imported.get(node.text) ?? {};
      if (source?.startsWith('.')) {
        files.push(declaringFile(resolveImport(file, source), name));
      }
      if (variables.has(node.text)) visit(variables.get(node.text));
    }
    ts.forEachChild(node, visit);
  };
  lists.forEach(visit);
  return files.filter(Boolean);
}

/** Module and controller files registered in app.module.ts, transitively. */
function wiredFiles(entry) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    if (file.endsWith('.module.ts')) queue.push(...registeredFiles(file));
  }
  return seen;
}

const wiredToApp = rule(
  'Controllers and modules are registered in AppModule, directly or through other modules',
  (context) => ({
    Program() {
      const entry = path.join(context.cwd, 'src', 'app.module.ts');
      if (!wiredFiles(entry).has(path.normalize(context.filename))) {
        context.report({
          loc: FIRST_LINE,
          message:
            'Not registered in AppModule, so its routes are not served; list it in the imports or controllers of a module that AppModule imports.',
        });
      }
    },
  }),
);

const hasSpec = rule(
  'Controllers, services and repositories have a spec next to them',
  (context) => ({
    Program() {
      const directory = path.dirname(context.filename);
      const name = path.basename(context.filename, '.ts');
      const tested = fs
        .readdirSync(directory)
        .filter((it) => it.endsWith('.spec.ts'))
        .some((it) =>
          [...read(path.join(directory, it)).matchAll(/['"]\.\/([^'"]+)['"]/g)]
            .map((match) => match[1])
            .includes(name),
        );
      if (!tested) {
        context.report({
          loc: FIRST_LINE,
          message: `No *.spec.ts in this directory imports "./${name}"; add ${name}.spec.ts.`,
        });
      }
    },
  }),
);

const deriveDto = rule(
  'Create/Update DTOs are derived from the base DTO',
  (context) => ({
    ClassDeclaration(node) {
      const base = /^(?:create|update)-(.+)\.dto\.ts$/.exec(
        path.basename(context.filename),
      )?.[1];
      const baseFile = `${base}.dto.ts`;
      if (
        !base ||
        !fs.existsSync(path.join(path.dirname(context.filename), baseFile))
      ) {
        return;
      }
      if (
        !/^(Omit|Pick|Partial|Intersection)Type$/.test(
          node.superClass?.callee?.name ?? '',
        )
      ) {
        context.report({
          node: node.id ?? node,
          message: `Derive this DTO from ${baseFile} with OmitType, PickType or PartialType.`,
        });
      }
    },
  }),
);

module.exports = {
  'file-naming': fileNaming,
  'entity-exported': entityExported,
  'import-via-index': importViaIndex,
  'wired-to-app': wiredToApp,
  'has-spec': hasSpec,
  'derive-dto': deriveDto,
};
