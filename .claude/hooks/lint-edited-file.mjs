// PostToolUse hook: formats the TypeScript file Claude just edited, then lints
// it. Exit code 2 sends stderr back to Claude. CI stays the final gate.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { json } from 'node:stream/consumers';

function fail(message) {
  console.error(message);
  process.exit(2);
}

// Work from the edited file, not CLAUDE_PROJECT_DIR: that keeps pointing at the
// original checkout when a session moves into a worktree.
function findRoot(file) {
  let dir = dirname(file);
  while (!existsSync(join(dir, 'eslint.config.js'))) {
    if (dirname(dir) === dir) return undefined;
    dir = dirname(dir);
  }
  return dir;
}

const input = await json(process.stdin);
const editedPath = input.tool_input?.file_path;
if (!editedPath) process.exit(0);

const file = resolve(input.cwd ?? '.', editedPath);
const root = findRoot(file);
if (!root || !existsSync(file)) process.exit(0);

const path = relative(root, file).replaceAll('\\', '/');
if (!/^(src|test)\/.*\.ts$/.test(path) || path.startsWith('src/generated/')) {
  process.exit(0);
}

// Without the generated client every Prisma type is an error type, and the
// type-aware rules report code that is fine.
if (!existsSync(join(root, 'src/generated/prisma'))) {
  fail(`${path} was not linted: run "npm ci" and "npm run db:generate" first.`);
}

function run(packageName, bin, args) {
  let script;
  try {
    const manifest = createRequire(join(root, 'package.json')).resolve(
      `${packageName}/package.json`,
    );
    script = join(dirname(manifest), bin);
  } catch {
    fail(`${path} was not linted: ${packageName} is missing, run "npm ci".`);
  }
  const result = spawnSync(process.execPath, [script, ...args, path], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    fail(`${packageName} failed on ${path}:\n${result.stdout}${result.stderr}`);
  }
}

run('prettier', 'bin/prettier.cjs', ['--write', '--log-level', 'warn']);
run('eslint', 'bin/eslint.js', [
  '--max-warnings',
  '0',
  // Fixing old violations must not fail the edit; "npm run lint" reports
  // suppressions that are ready to be pruned.
  '--pass-on-unpruned-suppressions',
]);
