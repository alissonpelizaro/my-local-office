// Escolha de pasta: o diálogo nativo do sistema (Finder, Files, Explorer) aberto pelo próprio servidor, que é quem
// enxerga o disco (o navegador não entrega o caminho de uma pasta). Só para quem está nesta máquina: pelo celular ou
// túnel o diálogo abriria longe de quem clicou, então a UI cai no navegador de pastas (listDirs).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { msg } from './i18n.ts';
import { HttpError } from './office.ts';

export const expand = (p: string) => p.replace(/^~(?=\/|\\|$)/, os.homedir());
// O inverso, para mostrar: /home/me/Projects → ~/Projects (contratar e importar expandem o ~ de volta).
export const collapse = (p: string, home = os.homedir()) => (p === home ? '~' : p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p);

type Env = Record<string, string | undefined>;
type Command = { cmd: string; args: string[]; env?: Env; cancelled: (code: number | null, stderr: string) => boolean };

function onPath(bin: string, env: Env) {
  return (env.PATH ?? '').split(path.delimiter).some((dir) => {
    try {
      fs.accessSync(path.join(dir, bin), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

// O comando que abre o diálogo em cada sistema, ou null quando não há como (sem tela, sem zenity/kdialog).
export function pickerCommand(platform: NodeJS.Platform, start: string, title: string, env: Env = process.env, has = (bin: string) => onPath(bin, env)): Command | null {
  if (platform === 'darwin') {
    // Título e pasta inicial entram por argv: nada do usuário é interpolado no AppleScript. -128 = Cancelar.
    const script = ['on run argv', 'activate', 'POSIX path of (choose folder with prompt (item 1 of argv) default location (POSIX file (item 2 of argv)))', 'end run'];
    return { cmd: 'osascript', args: [...script.flatMap((l) => ['-e', l]), title, start], cancelled: (code, err) => code === 1 && err.includes('-128') };
  }
  if (platform === 'linux') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
    const kde = /kde/i.test(env.XDG_CURRENT_DESKTOP ?? '');
    const zenity: Command = { cmd: 'zenity', args: ['--file-selection', '--directory', `--title=${title}`, `--filename=${path.join(start, '/')}`], cancelled: (code) => code === 1 };
    const kdialog: Command = { cmd: 'kdialog', args: ['--title', title, '--getexistingdirectory', start], cancelled: (code) => code === 1 };
    const order = kde ? [kdialog, zenity] : [zenity, kdialog];
    return order.find((c) => has(c.cmd)) ?? null;
  }
  if (platform === 'win32') {
    const ps = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$d.Description = $env:MLO_PICK_TITLE',
      '$d.SelectedPath = $env:MLO_PICK_START',
      "if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }",
    ].join('; ');
    return { cmd: 'powershell.exe', args: ['-NoProfile', '-STA', '-Command', ps], env: { MLO_PICK_TITLE: title, MLO_PICK_START: start }, cancelled: () => false };
  }
  return null;
}

export type PickResult = { status: 'picked'; path: string } | { status: 'cancelled' } | { status: 'unavailable' };

// Um diálogo por vez: um segundo clique enquanto ele está aberto espera o mesmo resultado.
let pending: Promise<PickResult> | null = null;

export function pickFolder(body: { start?: unknown; title?: unknown }, local: boolean): Promise<PickResult> {
  if (!local) return Promise.resolve({ status: 'unavailable' });
  if (pending) return pending;
  const wanted = expand(String(body.start ?? '').trim() || '~');
  const start = fs.existsSync(wanted) ? wanted : os.homedir();
  const command = pickerCommand(process.platform, start, String(body.title ?? '').slice(0, 120) || 'My Local Office');
  if (!command) return Promise.resolve({ status: 'unavailable' });
  pending = run(command).finally(() => {
    pending = null;
  });
  return pending;
}

function run({ cmd, args, env, cancelled }: Command): Promise<PickResult> {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', () => resolve({ status: 'unavailable' }));
    child.on('close', (code) => {
      const picked = out.trim().replace(/(.)[/\\]+$/, '$1');
      if (code === 0) return resolve(picked ? { status: 'picked', path: collapse(picked) } : { status: 'cancelled' });
      resolve(cancelled(code, err) ? { status: 'cancelled' } : { status: 'unavailable' });
    });
  });
}

export type DirEntry = { name: string; path: string; git: boolean };

// Navegador de pastas da UI (quando o diálogo nativo não dá): subpastas visíveis, marcando as que são repositório git.
export function listDirs(dir: string): { path: string; parent: string | null; home: string; dirs: DirEntry[] } {
  const full = path.resolve(expand(dir.trim() || '~'));
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(full, { withFileTypes: true });
  } catch {
    throw new HttpError(400, msg().cannotRead(full));
  }
  const dirs = entries
    .filter((e) => !e.name.startsWith('.'))
    .map((e) => ({ name: e.name, path: path.join(full, e.name), link: e.isSymbolicLink(), dir: e.isDirectory() }))
    .filter((e) => e.dir || (e.link && isDir(e.path)))
    .map(({ name, path: p }) => ({ name, path: p, git: fs.existsSync(path.join(p, '.git')) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  const parent = path.dirname(full);
  return { path: full, parent: parent === full ? null : parent, home: os.homedir(), dirs };
}

function isDir(p: string) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
