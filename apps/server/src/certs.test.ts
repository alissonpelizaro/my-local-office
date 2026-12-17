import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { test } from 'node:test';
import tls from 'node:tls';
import { trustSystemCerts } from './certs.ts';

test('trusts the system CAs on top of the bundled ones', { skip: !tls.setDefaultCACertificates }, () => {
  const id = (pem: string) => new X509Certificate(pem).fingerprint256; // Node reformats the PEMs it is given
  const expected = [...tls.getCACertificates('default'), ...tls.getCACertificates('system')].map(id);
  trustSystemCerts();
  const trusted = new Set(tls.getCACertificates('default').map(id));
  assert.deepEqual(expected.filter((ca) => !trusted.has(ca)), []);
});
