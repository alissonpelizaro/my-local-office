// Sugestões do campo de mensagem: `@` lista arquivos do repo (ou da pasta do estagiário), `@/…` e `@~/…` do computador,
// `/` no começo lista skills e comandos. O texto vai como está para o Claude Code, que expande tudo sozinho.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, useT } from '../store';
import { Icon, type IconName } from './icons';
import { cx, Rich, Spinner } from './ui';

type Command = { name: string; description: string };
type SystemEntry = { path: string; label: string; dir: boolean };
type Scope = 'repo' | 'system' | 'command';
// value: o que entra no texto; label: o que a lista mostra (no computador, ~/… em vez do caminho inteiro).
type Suggestion = { kind: 'file' | 'dir' | 'command'; value: string; label: string; detail?: string; quotedValue?: string };
export type Trigger = { kind: '@' | '/'; scope: Scope; start: number; end: number; query: string; quoted: boolean };

// `/` só no começo da mensagem (como no Claude Code); `@` no começo ou depois de espaço, com ou sem aspas abertas
// (`@"pasta com espaço/`). Começando com / ou ~, o caminho é do computador.
export function findTrigger(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const slash = before.match(/^\/([\w:.-]*)$/);
  if (slash) return { kind: '/', scope: 'command', start: 0, end: caret, query: slash[1], quoted: false };
  const at = before.match(/(?:^|\s)@(?:"([^"]*)|([^\s@"]*))$/);
  if (!at) return null;
  const quoted = at[1] !== undefined;
  const query = at[1] ?? at[2];
  return { kind: '@', scope: /^[/~]/.test(query) ? 'system' : 'repo', start: caret - query.length - (quoted ? 2 : 1), end: caret, query, quoted };
}

// Caminho com espaço vai entre aspas (`@"a b.md"`), que o Claude Code também entende; pasta deixa a aspa aberta para
// continuar descendo.
export function insertion(s: Suggestion, quoted = false) {
  if (s.kind === 'command') return `/${s.value} `;
  const quote = quoted || /\s/.test(s.value);
  const p = quote ? (s.quotedValue ?? s.value) : s.value;
  if (s.kind === 'dir') return quote ? `@"${p}` : `@${p}`;
  return quote ? `@"${p}" ` : `@${p} `;
}

const fromPath = (p: string): Suggestion => ({ kind: p.endsWith('/') ? 'dir' : 'file', value: p, label: p });
// ~ entre aspas não é garantido que expanda: com aspas vai o caminho absoluto.
const fromSystem = (e: SystemEntry): Suggestion => ({ kind: e.dir ? 'dir' : 'file', value: e.label, label: e.label, quotedValue: e.path });

export function rankCommands(list: Command[], query: string, limit = 50): Command[] {
  const q = query.toLowerCase();
  const score = (c: Command) => {
    const n = c.name.toLowerCase();
    return n.startsWith(q) ? 0 : n.split(':').pop()!.startsWith(q) ? 1 : n.includes(q) ? 2 : c.description.toLowerCase().includes(q) ? 3 : -1;
  };
  return list
    .map((c) => [score(c), c] as const)
    .filter(([s]) => s >= 0)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name))
    .slice(0, limit)
    .map(([, c]) => c);
}

export function useMentions(employeeId: number, text: string, setText: (v: string) => void, input: React.RefObject<HTMLTextAreaElement | null>) {
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  // Resultado marcado com o gatilho que o pediu: trocar `/` por `@` (ou reabrir) não mostra a lista do anterior.
  const [results, setResults] = useState<{ id: string | null; scope: Scope | null; list: Suggestion[]; error?: string }>({ id: null, scope: null, list: [] });
  const [loading, setLoading] = useState(false);
  const commands = useRef<Promise<Command[]> | null>(null);
  // Texto que pick acabou de pôr: até o textarea mostrá-lo, eventos de seleção leem o cursor no texto antigo
  // (logo depois de `@READ`) e reabririam o menu que acabou de fechar.
  const inserted = useRef<string | null>(null);

  const trigger = useMemo(() => findTrigger(text, caret), [text, caret]);
  const id = trigger && `${trigger.kind}${trigger.start}`;
  const armed = focused && !!trigger && dismissed !== id;
  // Só aparece com o primeiro resultado do gatilho: sem o vaivém de altura de "carregando" para "nada encontrado".
  // Trocar de escopo no mesmo gatilho (`@` → `@/`): até a resposta nova, linha de carregando em vez da lista antiga.
  const open = armed && results.id === id;
  const fresh = open && results.scope === trigger.scope;
  const items = fresh ? results.list : [];
  const error = fresh ? results.error : undefined;

  useEffect(() => {
    if (!armed || !trigger) return;
    let live = true;
    setLoading(true);
    const { scope, query } = trigger;
    // Arquivos: o servidor filtra (o repo pode ter milhares); espera a digitação parar um instante.
    const later = <T,>(fn: () => Promise<T>) => new Promise((r) => setTimeout(r, 80)).then(() => (live ? fn() : Promise.reject(new Error(''))));
    const load: Promise<{ list: Suggestion[]; error?: string }> =
      scope === 'command'
        ? (commands.current ??= api<Command[]>('GET', `/api/employees/${employeeId}/commands`).catch(() => [])).then((list) => ({
            list: rankCommands(list, query).map((c): Suggestion => ({ kind: 'command', value: c.name, label: `/${c.name}`, detail: c.description })),
          }))
        : scope === 'system'
          ? later(() => api<SystemEntry[]>('GET', `/api/fs?path=${encodeURIComponent(query)}`)).then(
              (list) => ({ list: list.map(fromSystem) }),
              (e: Error) => ({ list: [], error: e.message }),
            )
          : later(() => api<string[]>('GET', `/api/employees/${employeeId}/files?q=${encodeURIComponent(query)}`)).then(
              (list) => ({ list: list.map(fromPath) }),
              () => ({ list: [] }),
            );
    load.then((r) => {
      if (!live) return;
      setResults({ id, scope, ...r });
      setActive(0);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [armed, id, trigger?.scope, trigger?.query, employeeId]);

  const pick = (s: Suggestion) => {
    if (!trigger) return;
    const piece = insertion(s, trigger.quoted);
    const next = text.slice(0, trigger.start) + piece + text.slice(trigger.end);
    inserted.current = next;
    setText(next);
    const at = trigger.start + piece.length;
    setCaret(at);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(at, at);
    });
  };

  // true = a tecla foi do menu (o Composer não envia nem quebra linha).
  const onKeyDown = (e: React.KeyboardEvent): boolean => {
    if (!armed || e.nativeEvent.isComposing) return false;
    if (e.key === 'Escape') return (setDismissed(id), true);
    if (!items.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + items.length) % items.length);
      return true;
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') return (pick(items[active]), true);
    return false;
  };

  // typed: veio do onChange, que sempre reflete o textarea; seleção só vale quando o textarea já mostra o texto inserido.
  const sync = (el: HTMLTextAreaElement, typed = false) => {
    if (!typed && inserted.current !== null && el.value !== inserted.current) return;
    inserted.current = null;
    setCaret(el.selectionStart ?? 0);
    setFocused(true);
  };
  const close = () => setFocused(false);
  return { open, trigger, items, error, active, setActive, loading: loading || (open && !fresh), pick, onKeyDown, sync, close };
}

const SCOPE_ICON: Record<Scope, IconName> = { repo: 'branch', system: 'monitor', command: 'sparkles' };
// Cor do ícone diz de onde é o arquivo: azul = repositório/pasta do funcionário, âmbar = resto do computador.
const SCOPE_TONE: Record<Scope, string> = { repo: 'text-blue-500', system: 'text-amber-500', command: 'text-violet-500' };

export function MentionMenu({ m, workspace }: { m: ReturnType<typeof useMentions>; workspace?: boolean }) {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [m.active, m.items]);
  if (!m.open || !m.trigger) return null;
  const scope = m.trigger.scope;
  const title = scope === 'command' ? t.chat.mentionCommands : scope === 'system' ? t.chat.mentionSystem : workspace ? t.chat.mentionWorkspace : t.chat.mentionRepo;
  return (
    <div className="absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
      <div className="flex items-center gap-1.5 border-b border-zinc-100 px-3 py-1.5 text-[11px] font-medium text-zinc-500 dark:border-zinc-800">
        <Icon name={workspace && scope === 'repo' ? 'folder' : SCOPE_ICON[scope]} className={cx('h-3 w-3', SCOPE_TONE[scope])} />
        {title}
        {m.loading && m.items.length > 0 && <Spinner className="ml-auto h-3 w-3" />}
      </div>
      <div ref={list} role="listbox" className="max-h-64 overflow-y-auto p-1">
        {/* Mesma linha, mesma altura: carregando e "nada encontrado" se alternam sem o menu mudar de tamanho. */}
        {!m.items.length && (
          <div className="flex h-7 items-center px-2 text-xs text-zinc-400">{m.loading ? <Spinner className="h-3 w-3" /> : (m.error ?? t.chat.mentionEmpty)}</div>
        )}
        {m.items.map((s, i) => (
          <button
            key={s.kind + s.value}
            type="button"
            role="option"
            aria-selected={i === m.active}
            data-active={i === m.active}
            // mousedown: escolhe antes do textarea perder o foco.
            onMouseDown={(e) => {
              e.preventDefault();
              m.pick(s);
            }}
            onMouseEnter={() => m.setActive(i)}
            className={cx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm', i === m.active && 'bg-zinc-100 dark:bg-zinc-800')}
          >
            <Icon name={s.kind === 'command' ? 'sparkles' : s.kind === 'dir' ? 'folder' : 'file'} className={cx('h-3.5 w-3.5 shrink-0', SCOPE_TONE[scope])} />
            <span className="min-w-0 flex-1">
              <span className={cx('block truncate', s.kind !== 'command' && 'font-mono text-xs')}>{s.label}</span>
              {s.detail && <span className="block truncate text-xs text-zinc-400">{s.detail}</span>}
            </span>
          </button>
        ))}
      </div>
      {scope === 'repo' && (
        <div className="flex items-center gap-1.5 border-t border-zinc-100 px-3 py-1.5 text-[11px] text-zinc-400 dark:border-zinc-800">
          <Icon name="monitor" className="h-3 w-3 text-amber-500" />
          <Rich text={t.chat.mentionSystemHint} />
        </div>
      )}
    </div>
  );
}
