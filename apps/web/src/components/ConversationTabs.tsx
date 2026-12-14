import { useEffect, useRef } from 'react';
import type { ChatTab } from '../chatTabs';
import { closeChat, openChat, patchChat, showChat, useOffice, useT } from '../store';
import type { OfficeState } from '../types';
import { Icon } from './icons';
import { cx, Spinner } from './ui';

type Mark = 'waiting' | 'running' | 'queued' | 'failed' | 'unread' | null;

function describe(tab: ChatTab, state: OfficeState) {
  const { target } = tab;
  if (target.kind !== 'thread') return { title: target.kind === 'native' ? `↪ ${target.title}` : '', mark: null as Mark, finished: '' };
  const turns = state.tasks.filter((x) => x.thread_id === target.id);
  const last = turns.filter((x) => x.finished_at && (x.status === 'done' || x.status === 'failed')).sort((a, b) => b.finished_at!.localeCompare(a.finished_at!))[0];
  const finished = last?.finished_at ?? '';
  const mark: Mark = state.approvals.some((a) => turns.some((x) => x.id === a.task_id))
    ? 'waiting'
    : turns.some((x) => x.status === 'running')
      ? 'running'
      : turns.some((x) => x.status === 'queued' || x.status === 'pending_approval')
        ? 'queued'
        : finished > tab.seen
          ? last.status === 'failed'
            ? 'failed'
            : 'unread'
          : null;
  return { title: turns.find((x) => x.id === target.id)?.title ?? tab.title, mark, finished };
}

export function ConversationTabs({ employeeId }: { employeeId: number }) {
  const t = useT();
  const state = useOffice((s) => s.state);
  const chats = useOffice((s) => s.chats[employeeId]);
  const visible = useOffice((s) => s.tab === 'office');
  const tabs = (chats?.tabs ?? []).map((tab) => ({ tab, on: tab.id === chats.active, ...describe(tab, state) }));
  const current = tabs.find((x) => x.on);
  const strip = useRef<HTMLDivElement>(null);

  // A conversa na tela conta como lida.
  const unseen = visible && current && current.finished > current.tab.seen ? current.finished : null;
  useEffect(() => {
    if (unseen) patchChat(employeeId, chats.active, { seen: unseen });
  }, [employeeId, chats?.active, unseen]);

  useEffect(() => {
    strip.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [chats?.active, tabs.length]);

  return (
    <div className="flex items-center gap-1 border-b border-zinc-200 dark:border-zinc-800">
      <div
        ref={strip}
        role="group"
        aria-label={t.sessions.conversations}
        // A roda do mouse comum só rola na vertical: aqui ela percorre as abas que não couberam.
        onWheel={(e) => !e.deltaX && e.currentTarget.scrollBy({ left: e.deltaY })}
        className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map(({ tab, on, title, mark }) => {
          const label = title || (tab.target.kind === 'new' ? t.chat.newChat : '…');
          const closable = tabs.length > 1 || tab.target.kind !== 'new';
          return (
            <div
              key={tab.id}
              data-active={on || undefined}
              // Botão do meio fecha, como no navegador.
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => e.button === 1 && closable && closeChat(employeeId, tab.id)}
              className={cx(
                'group flex h-9 max-w-48 min-w-34 flex-1 items-center border-b-2 pr-1 text-xs transition-colors',
                on ? 'border-blue-500 font-semibold' : 'border-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200',
                !on && mark && mark !== 'queued' && 'font-medium text-zinc-800 dark:text-zinc-200',
              )}
            >
              <button
                aria-current={on || undefined}
                title={mark ? `${label} · ${t.chat.tabState[mark]}` : label}
                onClick={() => showChat(employeeId, tab.id)}
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-2 text-left -outline-offset-2"
              >
                {mark && <TabMark mark={mark} label={t.chat.tabState[mark]} />}
                <span className="truncate">{label}</span>
              </button>
              {closable && (
                <button
                  title={t.chat.closeTab}
                  aria-label={t.chat.closeTab}
                  onClick={() => closeChat(employeeId, tab.id)}
                  className={cx(
                    'grid h-5 w-5 shrink-0 place-items-center rounded text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 focus-visible:opacity-100 dark:hover:bg-zinc-700 dark:hover:text-zinc-200 [@media(hover:none)]:opacity-100',
                    !on && 'opacity-0 group-hover:opacity-100',
                  )}
                >
                  <Icon name="x" className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button
        title={t.chat.newChat}
        aria-label={t.chat.newChat}
        onClick={() => openChat(employeeId, { kind: 'new' })}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
      >
        <Icon name="plus" className="h-4 w-4" />
      </button>
    </div>
  );
}

function TabMark({ mark, label }: { mark: NonNullable<Mark>; label: string }) {
  return (
    <span role="img" aria-label={label} className="grid h-3 w-3 shrink-0 place-items-center">
      {mark === 'running' ? (
        <Spinner className="h-3 w-3 text-blue-500" />
      ) : mark === 'waiting' ? (
        <Icon name="lock" className="h-3 w-3 text-amber-600 dark:text-amber-400" />
      ) : mark === 'queued' ? (
        <Icon name="clock" className="h-3 w-3" />
      ) : mark === 'failed' ? (
        <Icon name="circleX" className="h-3 w-3 text-red-500" />
      ) : (
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
      )}
    </span>
  );
}
