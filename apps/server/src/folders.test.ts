import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.OFFICE_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-'));
const { collapse, listDirs, pickerCommand, pickFolder } = await import('./folders.ts');
const { isLocal } = await import('./access.ts');

test('macOS: osascript recebe título e pasta por argv, sem interpolar no script', () => {
  const c = pickerCommand('darwin', '/Users/me/"x"', 'Pick "it"')!;
  assert.equal(c.cmd, 'osascript');
  assert.deepEqual(c.args.slice(-2), ['Pick "it"', '/Users/me/"x"']);
  assert.ok(!c.args.slice(0, -2).join(' ').includes('Pick'));
  assert.equal(c.cancelled(1, 'execution error: User canceled. (-128)'), true);
  assert.equal(c.cancelled(1, 'execution error: no user interaction allowed'), false);
});

test('Linux: zenity por padrão, kdialog no KDE, nada sem tela ou sem ferramenta', () => {
  const env = { DISPLAY: ':0', PATH: '/usr/bin' };
  const both = () => true;
  assert.equal(pickerCommand('linux', '/home/me', 't', env, both)!.cmd, 'zenity');
  assert.deepEqual(pickerCommand('linux', '/home/me', 't', env, both)!.args.at(-1), '--filename=/home/me/');
  assert.equal(pickerCommand('linux', '/home/me', 't', { ...env, XDG_CURRENT_DESKTOP: 'KDE' }, both)!.cmd, 'kdialog');
  assert.equal(pickerCommand('linux', '/home/me', 't', env, (b) => b === 'kdialog')!.cmd, 'kdialog');
  assert.equal(pickerCommand('linux', '/home/me', 't', env, () => false), null);
  assert.equal(pickerCommand('linux', '/home/me', 't', { PATH: '/usr/bin' }, both), null);
  assert.equal(pickerCommand('linux', '/home/me', 't', { WAYLAND_DISPLAY: 'wayland-0' }, both)!.cmd, 'zenity');
});

test('Windows: título e pasta inicial por variável de ambiente', () => {
  const c = pickerCommand('win32', 'C:\\src', 'Pick')!;
  assert.equal(c.cmd, 'powershell.exe');
  assert.deepEqual(c.env, { MLO_PICK_TITLE: 'Pick', MLO_PICK_START: 'C:\\src' });
});

test('collapse troca a pasta pessoal por ~, sem pegar quem só começa igual', () => {
  assert.equal(collapse('/home/me/Projects', '/home/me'), '~/Projects');
  assert.equal(collapse('/home/me', '/home/me'), '~');
  assert.equal(collapse('/home/me2/Projects', '/home/me'), '/home/me2/Projects');
  assert.equal(collapse('/opt/repo', '/home/me'), '/opt/repo');
});

test('quem não está nesta máquina não abre diálogo nativo', async () => {
  assert.deepEqual(await pickFolder({ start: '~' }, false), { status: 'unavailable' });
});

test('isLocal: só loopback com Host local (túnel no loopback com Host externo não conta)', () => {
  const port = process.env.OFFICE_PORT ?? '4410';
  assert.equal(isLocal({ remote: '127.0.0.1', host: `127.0.0.1:${port}` }), true);
  assert.equal(isLocal({ remote: '::1', host: `localhost:${port}` }), true);
  assert.equal(isLocal({ remote: '127.0.0.1', host: 'abc.trycloudflare.com' }), false);
  assert.equal(isLocal({ remote: '192.168.0.10', host: `127.0.0.1:${port}` }), false);
});

test('listDirs lista subpastas visíveis, marca repositórios git e aponta a pasta acima', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dirs-'));
  fs.mkdirSync(path.join(root, 'beta', '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'alpha'));
  fs.mkdirSync(path.join(root, '.hidden'));
  fs.writeFileSync(path.join(root, 'file.txt'), '');
  fs.symlinkSync(path.join(root, 'beta'), path.join(root, 'gamma'));
  const r = listDirs(root);
  assert.equal(r.path, root);
  assert.equal(r.parent, path.dirname(root));
  assert.deepEqual(
    r.dirs.map((d) => [d.name, d.git]),
    [
      ['alpha', false],
      ['beta', true],
      ['gamma', true],
    ],
  );
  assert.equal(listDirs('/').parent, null);
  assert.throws(() => listDirs(path.join(root, 'missing')), /missing/);
});
