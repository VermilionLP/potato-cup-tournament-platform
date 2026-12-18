// Rules both apps apply live once, in packages/shared (AGENTS.md). This
// catches a function defined again in both apps/api/lib and
// apps/web/src/lib, and checks the one rule the site still keeps its own
// copy of (it would need the server's whole double-elimination planner).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groupBracketProblem as serverProblem } from '../lib/group-brackets.js';
import { groupBracketProblem as siteProblem } from '../../web/src/lib/event/tournament.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

function exportedFunctions(dir) {
  const names = new Set();
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      for (const n of exportedFunctions(path)) names.add(n);
    } else if (/\.m?js$/.test(entry)) {
      for (const m of readFileSync(path, 'utf8').matchAll(/^export (?:async )?function\*? ?(\w+)/gm)) names.add(m[1]);
    }
  }
  return names;
}

// Same name, deliberately different meaning: the server answers null for a
// bad channel number (a 400), pages fall back to channel 1.
const DIFFERENT_ON_PURPOSE = new Set(['parseChannel', 'groupBracketProblem']);

test('no rule is written twice in the API and the website', () => {
  const site = exportedFunctions(join(root, 'web/src/lib'));
  const both = [...exportedFunctions(join(root, 'api/lib'))].filter((n) => site.has(n) && !DIFFERENT_ON_PURPOSE.has(n));
  assert.deepEqual(both, [], 'move these into packages/shared and re-export them from both apps');
});

test("the site's group-bracket check agrees with the server's", () => {
  for (const format of ['single_elim', 'double_elim']) {
    for (let size = 1; size <= 40; size += 1) {
      for (let perGroup = 0; perGroup <= 20; perGroup += 1) {
        assert.equal(siteProblem(format, size, perGroup) || null, serverProblem(format, size, perGroup) || null, `${format} ${size} ${perGroup}`);
      }
    }
  }
});
