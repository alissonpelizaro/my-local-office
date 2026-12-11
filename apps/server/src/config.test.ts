import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveClaudeBin } from './config.ts';

const has = (...paths: string[]) => (p: string) => paths.includes(p);

test('resolveClaudeBin honors OFFICE_CLAUDE_BIN', () => {
  assert.equal(resolveClaudeBin({ OFFICE_CLAUDE_BIN: 'false', PATH: '/usr/bin' }, '/home/me', has('/usr/bin/claude')), 'false');
});

test('resolveClaudeBin prefers PATH', () => {
  assert.equal(resolveClaudeBin({ PATH: '/opt/x:/usr/bin' }, '/home/me', has('/usr/bin/claude', '/home/me/.local/bin/claude')), '/usr/bin/claude');
});

test('resolveClaudeBin falls back to ~/.local/bin when PATH lacks it', () => {
  assert.equal(resolveClaudeBin({ PATH: '/usr/bin:/bin' }, '/home/me', has('/home/me/.local/bin/claude')), '/home/me/.local/bin/claude');
});

test('resolveClaudeBin keeps the bare name when nothing is found', () => {
  assert.equal(resolveClaudeBin({ PATH: '/usr/bin' }, '/home/me', has()), 'claude');
});
