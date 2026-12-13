import tls from 'node:tls';

// Node only trusts its bundled CAs. On networks that inspect HTTPS, the CA that signs every connection is installed
// in the system, so curl and the browsers work while fetch fails with SELF_SIGNED_CERT_IN_CHAIN.
export function trustSystemCerts() {
  if (!tls.setDefaultCACertificates) return; // Node < 22.19
  try {
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]);
  } catch (e) {
    console.warn(`system certificates: ${(e as Error).message}`);
  }
}
