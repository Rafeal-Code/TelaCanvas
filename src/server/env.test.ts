import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { displayPath } from './env';

test('displayPath: an existing path resolves, a missing path is returned unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-env-'));
  try {
    const file = join(dir, 'project.json');
    writeFileSync(file, '{}');
    const real = displayPath(file);
    assert.ok(existsSync(real), 'the resolved path exists');
    assert.ok(!real.includes('~'), `no 8.3 short names in the result: ${real}`);
    // idempotent: resolving an already-real path changes nothing
    assert.equal(displayPath(real), real);

    // a path that does not exist (yet) must come back exactly as it went in
    const missing = join(dir, 'exports', 'still-not-written.json');
    assert.equal(displayPath(missing), missing);
    assert.equal(displayPath(''), '');
    assert.equal(displayPath('D:\\definitely\\not\\here\\TRAEWO~1\\x.json'), 'D:\\definitely\\not\\here\\TRAEWO~1\\x.json');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
