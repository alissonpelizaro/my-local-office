import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.OFFICE_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-'));
const { checkUpdate, newer } = await import('./update.ts');

test('compara versões numericamente e ignora sufixo', () => {
  assert.equal(newer('1.10.0', '1.9.3'), true);
  assert.equal(newer('v2.0.0', '1.99.99'), true);
  assert.equal(newer('1.2.3', '1.2.3'), false);
  assert.equal(newer('1.2.3', '1.2.4'), false);
  assert.equal(newer('1.3.0', '1.3.0-dev'), false);
});

test('a failed check reports why, and the next one that works clears it', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('self-signed certificate'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }) });
  });
  const failed = await checkUpdate();
  assert.equal(failed.checkError, 'fetch failed: SELF_SIGNED_CERT_IN_CHAIN');
  assert.equal(failed.available, false);

  fetch.mock.mockImplementation(async () => new Response('', { status: 403 }));
  assert.equal((await checkUpdate()).checkError, 'HTTP 403');

  fetch.mock.mockImplementation(async () => Response.json({ tag_name: 'v999.0.0', html_url: 'https://example.com' }));
  const ok = await checkUpdate();
  assert.equal(ok.checkError, null);
  assert.equal(ok.latest, '999.0.0');
  assert.equal(ok.available, true);
});
