// Every relative import a Vercel function makes must point at a file GIT tracks,
// with its extension (2026-11-17, PYQ Vault SUGGESTIONS 2026-09-12).
//
// api/quiz-import.js imported ./_env.js while _env.js was untracked: `node --check`
// passed, every test passed (both read the disk), the Vercel build succeeded, and
// the deployed function crashed at module load with ERR_MODULE_NOT_FOUND, 500ing
// paper push, hydrate and quiz push for ~50 minutes. Vercel builds from git, so
// only a check against `git ls-files` can see it. The same crash's other cause,
// an extensionless import under Node ESM, is caught here too.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..');
const API = join(ROOT, 'api');

export function relativeSpecifiers(source) {
  const out = new Set();
  const patterns = [
    /\bimport\s+(?:[^'"]*?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/g,
    /\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
    /\brequire\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
    /\bexport\s+[^'"]*?\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/g,
  ];
  for (const re of patterns) for (const m of source.matchAll(re)) out.add(m[1]);
  return [...out];
}

function gitTracked() {
  try {
    return new Set(
      execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
        .split('\n')
        .filter(Boolean)
        .map((p) => p.replace(/\\/g, '/'))
    );
  } catch {
    return null; // not a git checkout: nothing to compare against
  }
}

describe('relativeSpecifiers', () => {
  it('finds static, dynamic, require and re-export forms', () => {
    const src = `import a from './_env.js'\nimport { b } from "../lib/b.js"\nconst c = await import('./c.js')\nconst d = require('./d.cjs')\nexport { e } from './e.js'\nimport x from 'node:fs'`;
    expect(relativeSpecifiers(src).sort()).toEqual(['../lib/b.js', './_env.js', './c.js', './d.cjs', './e.js']);
  });
});

const tracked = gitTracked();
describe.skipIf(!tracked)('api functions import only tracked files', () => {
  it('every relative import of every server file resolves to a tracked file with its extension', () => {
    const problems = [];
    const seen = new Set();
    const queue = readdirSync(API)
      .filter((f) => f.endsWith('.js'))
      .map((f) => join(API, f));
    while (queue.length) {
      const file = queue.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      for (const spec of relativeSpecifiers(readFileSync(file, 'utf8'))) {
        const target = resolve(dirname(file), spec);
        const rel = relative(ROOT, target).replace(/\\/g, '/');
        const from = relative(ROOT, file).replace(/\\/g, '/');
        if (!/\.[cm]?js$|\.json$/.test(spec)) problems.push(`${from}: '${spec}' has no extension (Node ESM will not resolve it)`);
        else if (!existsSync(target)) problems.push(`${from}: '${spec}' does not exist`);
        else if (!tracked.has(rel)) problems.push(`${from}: '${spec}' is not tracked by git (Vercel will not ship it)`);
        else if (/\.[cm]?js$/.test(rel)) queue.push(target);
      }
    }
    expect(problems).toEqual([]);
  });
});
