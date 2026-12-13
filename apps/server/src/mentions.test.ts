import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.OFFICE_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-'));
process.env.OFFICE_CLAUDE_BIN = 'false';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-home-'));
process.env.CLAUDE_CONFIG_DIR = home;
const { run } = await import('./db.ts');
const { frontmatter, isWorktree, listCommands, listFiles, listSystemFiles, rank, rememberCommands, scanCommands } = await import('./mentions.ts');

const write = (file: string, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const skill = (dir: string, name: string, extra = '') => write(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: "About ${name}"\n${extra}---\n\nbody`);

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-'));
write(path.join(repo, 'src/app/main.ts'));
write(path.join(repo, 'src/app/main.test.ts'));
write(path.join(repo, 'README.md'));
write(path.join(repo, 'ignored/big.bin'));
write(path.join(repo, '.gitignore'), 'ignored/\n');
execFileSync('git', ['init', '-q', repo]);
// Worktree de verdade dentro do repo (não ignorado): aparece no ls-files como `wt/` e tem que sumir.
const g = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore' });
g('add', '.');
g('commit', '-qm', 'init');
g('worktree', 'add', '-q', '--detach', path.join(repo, 'wt'));
// Worktree feito à mão: `.git` como arquivo apontando para worktrees/.
const fakeWorktree = (dir: string) => write(path.join(dir, '.git'), 'gitdir: /somewhere/repo/.git/worktrees/copy\n');
const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
write(path.join(plain, 'draft.md'));
write(path.join(plain, 'node_modules/x/index.js'));
write(path.join(plain, '.hidden/secret.md'));
write(path.join(plain, 'copy/draft-copy.md'));
fakeWorktree(path.join(plain, 'copy'));

run(`INSERT INTO departments (id, name) VALUES (1, 'd')`);
const workspace = path.join(repo, 'ignored/workspace');
write(path.join(workspace, 'notes.md'));

run(`INSERT INTO employees (id, department_id, name, repo_path) VALUES (1, 1, 'git', ?), (2, 1, 'plain', ?)`, repo, plain);
run(`INSERT INTO employees (id, department_id, name, repo_path, kind) VALUES (3, 1, 'intern', ?, 'intern')`, workspace);

test('repo files: honors .gitignore and includes folders', () => {
  const all = listFiles(1, 'main');
  assert.deepEqual(all.slice(0, 2), ['src/app/main.ts', 'src/app/main.test.ts']);
  assert.ok(listFiles(1, 'app').includes('src/app/'));
  assert.deepEqual(listFiles(1, 'big'), []);
});

test('repo files: worktrees inside the repo are left out', () => {
  assert.ok(fs.existsSync(path.join(repo, 'wt/README.md')));
  assert.ok(!listFiles(1, 'wt').some((p) => p.startsWith('wt/')));
  assert.ok(!listFiles(1, 'readme').some((p) => p.startsWith('wt/')));
});

test('folder without git: walks it, skipping hidden folders and node_modules', () => {
  assert.deepEqual(listFiles(2, ''), ['draft.md']);
  assert.deepEqual(listFiles(2, 'secret'), []);
  assert.deepEqual(listFiles(2, 'index'), []);
  assert.deepEqual(listFiles(2, 'copy'), []);
});

test("intern inside another repo: lists its own folder, not the outer repo's git", () => {
  assert.deepEqual(listFiles(3, ''), ['notes.md']);
});

test('worktree detection: office worktrees folder, linked worktrees, not repos or submodules', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'data-'));
  assert.equal(isWorktree(path.join(data, 'worktrees'), data), true);
  assert.equal(isWorktree(path.join(data, 'worktrees/ana/task-1'), data), true);
  assert.equal(isWorktree(path.join(repo, 'wt'), data), true);
  assert.equal(isWorktree(path.join(plain, 'copy'), data), true);
  assert.equal(isWorktree(repo, data), false);
  const sub = path.join(plain, 'sub');
  write(path.join(sub, '.git'), 'gitdir: ../.git/modules/sub\n');
  assert.equal(isWorktree(sub, data), false);
});

test('system files: lists the typed folder, hides dotfiles and worktrees, local only', () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const data = path.join(h, 'office-data');
  write(path.join(h, 'Documents/report.pdf'));
  write(path.join(h, 'Docs/x.md'));
  write(path.join(h, 'my docs.txt'));
  write(path.join(h, '.secret'));
  write(path.join(h, 'clone/a.ts'));
  fakeWorktree(path.join(h, 'clone'));
  write(path.join(data, 'worktrees/ana/task-1/b.ts'));
  write(path.join(data, 'office.db'));

  const ls = (input: string) => listSystemFiles(input, true, h, data);
  assert.deepEqual(ls('~/doc'), [
    { path: path.join(h, 'Docs') + '/', label: '~/Docs/', dir: true },
    { path: path.join(h, 'Documents') + '/', label: '~/Documents/', dir: true },
    { path: path.join(h, 'my docs.txt'), label: '~/my docs.txt', dir: false },
  ]);
  assert.deepEqual(ls('~').map((e) => e.label), ['~/Docs/', '~/Documents/', '~/office-data/', '~/my docs.txt']);
  assert.deepEqual(ls('~/.se').map((e) => e.label), ['~/.secret']);
  assert.deepEqual(ls(`${h}/Documents/`).map((e) => e.label), ['~/Documents/report.pdf']);
  assert.deepEqual(ls('~/office-data/').map((e) => e.label), ['~/office-data/office.db']);
  assert.deepEqual(ls('~/office-data/worktrees/ana/'), []);
  assert.deepEqual(ls('~/clone/'), []);
  assert.deepEqual(ls('~/missing/'), []);
  assert.deepEqual(ls('relative/'), []);
  assert.throws(() => listSystemFiles('~/', false, h, data), { status: 403 });
});

test('ranking: name prefix > name match > path match > fuzzy; empty query lists the root', () => {
  const paths = ['docs/', 'docs/readme-old.md', 'a/old-readme.md', 'readme/x.ts', 'r/e/a/d.md', 'top.md'];
  assert.deepEqual(rank(paths, 'readme'), ['docs/readme-old.md', 'a/old-readme.md', 'readme/x.ts']);
  assert.deepEqual(rank(paths, 'read'), ['docs/readme-old.md', 'a/old-readme.md', 'readme/x.ts', 'r/e/a/d.md']);
  assert.deepEqual(rank(paths, ''), ['docs/', 'top.md']);
  const tree = ['src/', 'src/a/', 'src/a/deep.ts', 'src/z.ts', 'src/b.ts', 'srcx.ts'];
  assert.deepEqual(rank(tree, 'src/'), ['src/a/', 'src/b.ts', 'src/z.ts', 'src/a/deep.ts']);
});

test('frontmatter: quotes and folded blocks', () => {
  const f = path.join(home, 'fm.md');
  write(f, '---\nname: x\ndescription: >\n  first line\n  second line\nuser-invocable: false\n---\n');
  assert.deepEqual(frontmatter(f), { name: 'x', description: 'first line second line', 'user-invocable': 'false' });
  assert.equal(frontmatter(path.join(home, 'missing.md')), null);
});

test('skills and commands: user, project, enabled plugins and subfolders', () => {
  skill(path.join(home, 'skills'), 'deploy');
  skill(path.join(home, 'skills'), 'internal', 'user-invocable: false\n');
  write(path.join(home, 'commands/git/pr.md'), '---\ndescription: Open a PR\n---\n');
  skill(path.join(repo, '.claude/skills'), 'deploy', 'description: Project deploy\n');
  const plugin = path.join(home, 'plugins/cache/p/1');
  skill(path.join(plugin, 'skills'), 'render');
  const off = path.join(home, 'plugins/cache/q/1');
  skill(path.join(off, 'skills'), 'nope');
  write(path.join(home, 'plugins/installed_plugins.json'), JSON.stringify({ plugins: { 'p@m': [{ installPath: plugin }], 'q@m': [{ installPath: off }] } }));
  write(path.join(home, 'settings.json'), JSON.stringify({ enabledPlugins: { 'p@m': true, 'q@m': false } }));

  const found = scanCommands(repo, home);
  assert.deepEqual([...found.keys()].sort(), ['deploy', 'git:pr', 'p:render']);
  assert.equal(found.get('deploy'), 'Project deploy');
  assert.equal(found.get('git:pr'), 'Open a PR');
});

test('init list: only skills and commands useful in -p, described from disk', () => {
  assert.deepEqual(
    listCommands(1).map((c) => c.name),
    ['deploy', 'git:pr', 'p:render'],
  );
  rememberCommands(1, ['compact', 'config', 'deploy', 'code-review', 'p:render'], ['deploy', 'code-review', 'p:render']);
  assert.deepEqual(listCommands(1), [
    { name: 'code-review', description: '' },
    { name: 'compact', description: '' },
    { name: 'deploy', description: 'Project deploy' },
    { name: 'p:render', description: 'About render' },
  ]);
  rememberCommands(1, 'garbage', null);
  assert.equal(listCommands(1).length, 4);
});

test('unknown employee: 404', () => {
  assert.throws(() => listFiles(99, ''), { status: 404 });
  assert.throws(() => listCommands(99), { status: 404 });
});
