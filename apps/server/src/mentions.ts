// Sugestões do campo de mensagem: `@arquivo` do repo, `@/…` ou `@~/…` do computador e `/skill`. Quem expande tudo é o
// próprio Claude Code (no -p também, inclusive caminho absoluto): a UI só ajuda a escrever o texto certo.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA, type Employee, get, run } from './db.ts';
import { collapse } from './folders.ts';
import { msg } from './i18n.ts';
import { HttpError } from './office.ts';
import { isInside } from './policy.ts';

const LIMIT = 50;
const SCAN_MAX = 20_000;
const CACHE_MS = 10_000;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', '.venv', '__pycache__']);

const employee = (id: number) => {
  const e = get<Employee>('SELECT * FROM employees WHERE id = ?', id);
  if (!e) throw new HttpError(404, msg().employeeNotFound);
  return e;
};

// --- arquivos -------------------------------------------------------------------------------------------------

// Worktrees são cópias temporárias (das tasks do escritório, do Claude Code ou feitas à mão): ninguém menciona arquivo
// de lá. Um worktree ligado tem `.git` como arquivo apontando para `<repo>/.git/worktrees/<nome>`.
export function isWorktree(dir: string, data = DATA) {
  if (isInside(path.join(data, 'worktrees'), dir)) return true;
  try {
    return /^gitdir:.*[\\/]worktrees[\\/]/m.test(fs.readFileSync(path.join(dir, '.git'), 'utf8'));
  } catch {
    return false;
  }
}

const insideWorktree = (dir: string, data = DATA) => {
  for (let d = dir; ; d = path.dirname(d)) {
    if (isWorktree(d, data)) return true;
    if (path.dirname(d) === d) return false;
  }
};

// A lista inteira do repo fica alguns segundos em memória: cada tecla digitada depois do @ pede de novo.
const fileCache = new Map<string, { at: number; paths: string[] }>();

function repoPaths(root: string, git: boolean): string[] {
  const hit = fileCache.get(root);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.paths;
  const files = (git && gitFiles(root)) || walk(root);
  const dirs = new Set<string>();
  for (const f of files) for (let d = path.posix.dirname(f); d !== '.'; d = path.posix.dirname(d)) dirs.add(`${d}/`);
  const paths = [...dirs, ...files];
  fileCache.set(root, { at: Date.now(), paths });
  return paths;
}

// Versionados + novos não ignorados: o que o .gitignore esconde (node_modules, build) fica de fora.
function gitFiles(root: string): string[] | null {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
    // Repo aninhado ou worktree dentro do repo aparece como `pasta/`; worktree sai.
    const paths = new Set(out.split('\0').filter((p) => p && !(p.endsWith('/') && isWorktree(path.join(root, p)))));
    return [...paths].slice(0, SCAN_MAX * 5);
  } catch {
    return null;
  }
}

// Pasta do estagiário (pode estar dentro de outro repo, cujo git não é dela) ou repo sem git: percorre sem entrar em pastas ocultas ou pesadas, com teto.
function walk(root: string): string[] {
  const out: string[] = [];
  const queue = [''];
  while (queue.length && out.length < SCAN_MAX) {
    const rel = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) !isWorktree(path.join(root, p)) && queue.push(p);
      else if (e.isFile()) out.push(p);
    }
  }
  return out;
}

// Nome que começa com o termo > nome que contém > caminho que contém > letras na ordem (fuzzy).
export function rank(paths: string[], query: string, limit = LIMIT): string[] {
  const q = query.toLowerCase();
  if (!q) return paths.filter((p) => !p.includes('/') || /^[^/]+\/$/.test(p)).slice(0, limit);
  // Pasta escolhida (`src/app/`): o que tem dentro dela, os filhos diretos primeiro; a própria pasta sai da lista.
  if (q.endsWith('/')) {
    const depth = (p: string) => p.slice(q.length).replace(/\/$/, '').split('/').length;
    return paths
      .filter((p) => p.length > q.length && p.toLowerCase().startsWith(q))
      .sort((a, b) => depth(a) - depth(b) || Number(b.endsWith('/')) - Number(a.endsWith('/')) || a.localeCompare(b))
      .slice(0, limit);
  }
  const scored: [number, string][] = [];
  for (const p of paths) {
    const lower = p.toLowerCase();
    const base = path.posix.basename(lower.replace(/\/$/, ''));
    const s = base.startsWith(q) ? 0 : base.includes(q) ? 1 : lower.includes(q) ? 2 : subsequence(lower, q) ? 3 : -1;
    if (s >= 0) scored.push([s * 1000 + Math.min(p.length, 999), p]);
  }
  return scored
    .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]))
    .slice(0, limit)
    .map(([, p]) => p);
}

function subsequence(text: string, q: string) {
  let i = 0;
  for (const c of text) if (c === q[i] && ++i === q.length) return true;
  return false;
}

export function listFiles(employeeId: number, query: string) {
  const e = employee(employeeId);
  return rank(repoPaths(e.repo_path, e.kind !== 'intern'), query.trim());
}

export type SystemEntry = { path: string; label: string; dir: boolean };

// `@/…` ou `@~/…`: o que está na pasta digitada, filtrado pelo pedaço depois da última barra. Só nesta máquina: pelo
// celular ou túnel não se navega o disco de quem roda o escritório. Ocultos só quando o pedaço começa com ponto.
export function listSystemFiles(input: string, local: boolean, home = os.homedir(), data = DATA): SystemEntry[] {
  if (!local) throw new HttpError(403, msg().systemFilesLocalOnly);
  if (!/^[/~]/.test(input)) return [];
  const typed = input === '~' ? '~/' : input;
  const cut = typed.lastIndexOf('/');
  const dir = path.resolve(typed.slice(0, cut + 1).replace(/^~(?=\/)/, home) || '/');
  const part = typed.slice(cut + 1).toLowerCase();
  if (insideWorktree(dir, data)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => (part.startsWith('.') || !e.name.startsWith('.')) && e.name.toLowerCase().includes(part))
    .map((e) => {
      const full = path.join(dir, e.name);
      return { name: e.name, full, dir: e.isDirectory() || (e.isSymbolicLink() && isDir(full)) };
    })
    .filter((e) => !(e.dir && isWorktree(e.full, data)))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(part)) - Number(!b.name.toLowerCase().startsWith(part)) || Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    .slice(0, LIMIT)
    .map((e) => {
      const p = e.dir ? `${e.full}/` : e.full;
      return { path: p, label: collapse(p, home), dir: e.dir };
    });
}

// --- skills e comandos -------------------------------------------------------------------------------------------

export type Command = { name: string; description: string };

// Comandos nativos (fora as skills) que fazem sentido no -p; o resto é de terminal (/config, /model, /clear…).
const BUILTINS = new Set(['compact', 'init', 'security-review']);

const configDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

// O `init` de cada execução traz a lista completa (skills nativas e sincronizadas incluídas), mas sem descrição.
export function rememberCommands(employeeId: number, commands: unknown, skills: unknown) {
  if (!Array.isArray(commands)) return;
  const skillSet = new Set(Array.isArray(skills) ? skills.map(String) : []);
  const names = commands.map(String).filter((c) => skillSet.has(c) || BUILTINS.has(c));
  run(
    `INSERT INTO employee_commands (employee_id, names, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(employee_id) DO UPDATE SET names = excluded.names, updated_at = excluded.updated_at`,
    employeeId,
    JSON.stringify(names),
  );
}

// Lista do último `init` com as descrições lidas do disco; antes da primeira execução, só o que está no disco.
export function listCommands(employeeId: number): Command[] {
  const e = employee(employeeId);
  const found = scanCommands(e.repo_path);
  const cached = get<{ names: string }>('SELECT names FROM employee_commands WHERE employee_id = ?', employeeId);
  const names: string[] = cached ? JSON.parse(cached.names) : [...found.keys()];
  return [...new Set(names)]
    .map((name) => ({ name, description: found.get(name) ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function scanCommands(repo: string, home = configDir()): Map<string, string> {
  const out = new Map<string, string>();
  const add = (prefix: string, base: string) => {
    for (const [name, description] of skillsIn(path.join(base, 'skills'))) out.set(prefix + name, description);
    for (const [name, description] of commandsIn(path.join(base, 'commands'))) out.set(prefix + name, description);
  };
  for (const p of enabledPlugins(repo, home)) add(`${p.name}:`, p.dir);
  add('', home);
  add('', path.join(repo, '.claude')); // as do projeto valem sobre as do usuário com o mesmo nome
  return out;
}

function skillsIn(dir: string): [string, string][] {
  return readdir(dir).flatMap((name) => {
    const meta = frontmatter(path.join(dir, name, 'SKILL.md'));
    if (!meta || meta['user-invocable'] === 'false') return [];
    return [[meta.name || name, meta.description ?? '']];
  });
}

// .claude/commands/foo.md → /foo; subpastas viram prefixo: commands/git/pr.md → /git:pr.
function commandsIn(dir: string, prefix = ''): [string, string][] {
  return readdir(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (isDir(full)) return commandsIn(full, `${prefix}${name}:`);
    if (!name.endsWith('.md')) return [];
    const meta = frontmatter(full);
    return meta ? [[prefix + name.slice(0, -3), meta.description ?? '']] : [];
  });
}

function enabledPlugins(repo: string, home: string): { name: string; dir: string }[] {
  const installed = readJson(path.join(home, 'plugins', 'installed_plugins.json'))?.plugins ?? {};
  const enabled = { ...readJson(path.join(home, 'settings.json'))?.enabledPlugins, ...readJson(path.join(repo, '.claude', 'settings.json'))?.enabledPlugins };
  return Object.entries(installed).flatMap(([key, installs]) => {
    const dir = Array.isArray(installs) ? installs[0]?.installPath : undefined;
    return enabled[key] === true && typeof dir === 'string' ? [{ name: key.split('@')[0], dir }] : [];
  });
}

// Só o essencial do YAML: `chave: valor` de nível 0, com ou sem aspas, e blocos `>`/`|` juntados numa linha.
export function frontmatter(file: string): Record<string, string> | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const lines = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1].split(/\r?\n/) ?? [];
  const meta: Record<string, string> = {};
  let block: string | null = null;
  for (const line of lines) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) {
      const value = kv[2].trim();
      block = /^[>|][+-]?$/.test(value) ? kv[1] : null;
      meta[kv[1]] = block ? '' : value.replace(/^(["'])(.*)\1$/, '$2');
    } else if (block && /^\s/.test(line)) meta[block] = `${meta[block]} ${line.trim()}`.trim();
  }
  return meta;
}

const readdir = (dir: string) => {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
};
const isDir = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;
const readJson = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
