export const PORT = Number(process.env.OFFICE_PORT) || 4410;
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isExec = (p: string) => {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

// Opened from the desktop menu, the app may not inherit the terminal's PATH (the login shell can time out or fail),
// so `claude` in ~/.local/bin would give `spawn claude ENOENT`: also look in the installer's usual places.
export function resolveClaudeBin(env: Record<string, string | undefined> = process.env, home = os.homedir(), exists = isExec): string {
  if (env.OFFICE_CLAUDE_BIN) return env.OFFICE_CLAUDE_BIN;
  if (process.platform === 'win32') return 'claude';
  const dirs = [...(env.PATH ?? '').split(path.delimiter).filter(Boolean), path.join(home, '.local/bin'), path.join(home, '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin'];
  return dirs.map((d) => path.join(d, 'claude')).find(exists) ?? 'claude';
}

export const CLAUDE_BIN = resolveClaudeBin();
export const MAX_CONCURRENT = Number(process.env.OFFICE_MAX_CONCURRENT) || 3;
export const DELEGATION_NEEDS_APPROVAL = process.env.OFFICE_DELEGATION_APPROVAL !== '0';
export const MAX_CONSULT_DEPTH = 2;
export const CONSULT_TIMEOUT_MS = 30 * 60_000;
export const OFFICE_TOOL_TIMEOUT_MS = 24 * 3_600_000; // espera máxima por uma tool do escritório (resposta do chefe incluída)
export const PRECHECK_TIMEOUT_MS = 2 * 60_000;
export const HOST = process.env.OFFICE_HOST || '127.0.0.1';
export const TOKEN = process.env.OFFICE_TOKEN ?? '';
