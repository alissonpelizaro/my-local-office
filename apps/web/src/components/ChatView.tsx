import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { activeTab, chatKey } from '../chatTabs';
import type { Dict } from '../i18n';
import { ACTIVITY_ICON, clock, dayLabel, everyLabel, money, names, statusLabel, STATUS_TONE, time, when } from '../format';
import { act, api, closeChat, NO_DRAFT, openChat, patchChat, setDraft, startChat, startReplay, toast, tr, useOffice, useT } from '../store';
import type { Activity, Approval, Employee, OfficeEvent, Task, Thread, ThreadDetail } from '../types';
import { ApprovalCard, QuestionCard } from './ApprovalCard';
import { Icon, type IconName } from './icons';
import { Markdown } from './Markdown';
import { MentionMenu, useMentions } from './Mentions';
import { PauseButton, RunNowButton } from './TasksTab';
import { Button, Chip, CopyButton, cx, Rich, Skeleton, Spinner } from './ui';

// Botão de copiar a 6px do balão (o hover redondo não encosta na mensagem). Aparece ao passar o mouse (ou focar com Tab); em tela de toque, sem hover, fica sempre visível.
const COPY_REVEAL = 'opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100';

type Todo = { content: string; status: 'pending' | 'in_progress' | 'completed'; activeForm?: string };
type Row = { key: string; ts: string } & (
  | { kind: 'user'; text: string; who: string; note?: string }
  | { kind: 'agent'; text: string }
  | { kind: 'tools'; items: OfficeEvent[] }
  | { kind: 'todos'; todos: Todo[] }
  | { kind: 'note'; icon: IconName; text: string; detail?: string; tone?: 'warn' }
  | { kind: 'question'; approvalId: number; text: string }
  | { kind: 'approval'; approvalId: number }
  | { kind: 'end'; status: string; cost: number; error?: string }
  | { kind: 'run' }
);

// O que o agente fez entre uma fala e outra, em linguagem natural.
const ACTIONS: [RegExp, IconName, keyof Dict['chat']['actions']][] = [
  [/^Read$/, 'book', 'read'],
  [/^(Grep|Glob)$/, 'search', 'search'],
  [/^Bash$/, 'terminal', 'command'],
  [/^(Edit|MultiEdit|Write|NotebookEdit)$/, 'pencil', 'edit'],
  [/^(WebFetch|WebSearch)$/, 'globe', 'web'],
  [/^(Task|Agent)$/, 'bot', 'subagent'],
  [/^mcp__office__/, 'handshake', 'office'],
  [/.*/, 'wrench', 'tool'],
];
const actionOf = (name: string) => ACTIONS.find(([re]) => re.test(name))!;
const HIDDEN_TOOLS = new Set(['AskUserQuestion', 'TodoWrite', 'mcp__office__ask_boss']);

// O estado ao vivo é do funcionário; com conversas em paralelo, cada uma mostra o que ela mesma está fazendo.
const TOOL_ACTIVITY: [RegExp, Activity][] = [
  [/^(Read|Grep|Glob|WebFetch|WebSearch)$/, 'reading'],
  [/^(Edit|MultiEdit|Write|NotebookEdit)$/, 'typing'],
  [/^(Task|Agent|mcp__office__delegate_task)$/, 'delegating'],
  [/^mcp__office__ask_colleague$/, 'talking'],
  [/.*/, 'running'],
];
function activityOf(events: OfficeEvent[], taskId: number, employeeId: number): Activity {
  const last = events.findLast((e) => e.taskId === taskId && e.employeeId === employeeId && ((e.type === 'agent.tool' && e.data.kind === 'task') || e.type === 'approval.resolved'));
  return last?.type === 'agent.tool' ? TOOL_ACTIVITY.find(([re]) => re.test(last.data.name))![1] : 'thinking';
}

function summarizeTools(items: OfficeEvent[]) {
  const counts = new Map<(typeof ACTIONS)[number], number>();
  for (const i of items) {
    const a = actionOf(i.data.name);
    counts.set(a, (counts.get(a) ?? 0) + 1);
  }
  return [...counts].map(([[, icon, key], n]) => ({ icon, text: tr().chat.actions[key](n) }));
}

// Linha do tempo da conversa: o que você disse, o que o agente respondeu e o que ele fez no caminho.
function buildRows(events: OfficeEvent[], employeeId: number, name: (id: number | null) => string): Row[] {
  const t = tr().chat;
  const rows: Row[] = [];
  let tools: OfficeEvent[] = [];
  let todosAt = -1; // um checklist por turno, sempre o mais recente
  // Série: o pedido aparece uma vez; as execuções seguintes viram divisores quando começam de fato
  // (a próxima é criada antes de a atual rodar, então ancorar no task.created embaralharia a ordem).
  let seriesShown = false;
  const runs = new Set<number>();
  const flush = () => {
    if (tools.length) rows.push({ kind: 'tools', key: `t${tools[0].id}`, ts: tools[0].ts, items: tools });
    tools = [];
  };
  for (const e of events) {
    const d = e.data;
    const mine = e.employeeId === employeeId;
    switch (e.type) {
      case 'task.created':
        if (d.repeat_every && seriesShown) {
          runs.add(d.id);
          break;
        }
        flush();
        todosAt = -1;
        seriesShown ||= !!d.repeat_every;
        rows.push({
          kind: 'user',
          key: `u${e.id}`,
          ts: e.ts,
          text: d.body || d.title,
          who: d.origin === 'agent' ? t.colleague(name(d.from_employee_id)) : d.origin === 'comms' ? t.comms : tr().common.you,
          note: d.repeat_every ? everyLabel(d.repeat_every) : undefined,
        });
        break;
      case 'task.status':
        if (d.status !== 'running' || !runs.delete(e.taskId!)) break;
        flush();
        todosAt = -1;
        rows.push({ kind: 'run', key: `r${e.id}`, ts: e.ts });
        break;
      case 'task.updated':
        flush();
        rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'pencil', text: t.editedRequest, detail: d.body || d.title });
        break;
      case 'boss.message':
        flush();
        rows.push({ kind: 'user', key: `u${e.id}`, ts: e.ts, text: d.text, who: tr().common.you, note: t.duringWork });
        break;
      case 'agent.text':
        if (!mine || d.kind !== 'task') break;
        flush();
        rows.push({ kind: 'agent', key: `a${e.id}`, ts: e.ts, text: d.text });
        break;
      case 'agent.tool':
        if (!mine || d.kind !== 'task') break;
        if (d.name === 'TodoWrite' && d.todos) {
          flush();
          const row: Row = { kind: 'todos', key: `d${e.id}`, ts: e.ts, todos: d.todos };
          if (todosAt >= 0) rows.splice(todosAt, 1);
          todosAt = rows.push(row) - 1;
        } else if (!HIDDEN_TOOLS.has(d.name)) {
          tools.push(e);
        }
        break;
      case 'agent.compact':
        if (!mine || d.kind !== 'task') break;
        flush();
        rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'shrink', text: t.compacted(d.preTokens ? Math.round(d.preTokens / 1000) : 0) });
        break;
      case 'colleague.ask':
        flush();
        rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'handshake', text: t.askedColleague(d.to), detail: d.question });
        break;
      case 'colleague.answer':
        flush();
        rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'message', text: t.colleagueAnswered(d.from), detail: d.answer });
        break;
      case 'task.delegated':
        flush();
        rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'file', text: t.delegatedTo(d.to, d.title) });
        break;
      case 'approval.requested':
        flush();
        if (d.kind === 'question') rows.push({ kind: 'question', key: `q${e.id}`, ts: e.ts, approvalId: d.id, text: d.payload.question });
        else rows.push({ kind: 'approval', key: `p${e.id}`, ts: e.ts, approvalId: d.id });
        break;
      case 'approval.resolved':
        flush();
        if (d.kind === 'question' && d.status === 'answered') rows.push({ kind: 'user', key: `u${e.id}`, ts: e.ts, text: d.answer, who: tr().common.you });
        else if (d.kind === 'question') rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'message', text: d.status === 'expired' ? t.questionExpired : t.answerInChat });
        else if (d.status === 'denied') rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'ban', text: t.denied(d.answer), tone: 'warn' });
        else if (d.status === 'expired') rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'hourglass', text: t.requestExpired });
        break;
      case 'task.worktree':
        flush();
        rows.push({ kind: 'note', key: `n${e.id}`, ts: e.ts, icon: 'branch', text: t.worktreeKept, detail: d.dir });
        break;
      case 'task.finished':
        flush();
        rows.push({ kind: 'end', key: `e${e.id}`, ts: e.ts, status: d.status, cost: d.costUsd ?? 0, error: d.status === 'failed' ? d.result : undefined });
        break;
    }
  }
  flush();
  return rows;
}

// Conversas já carregadas e onde cada uma parou de rolar: trocar de aba mostra na hora e atualiza por trás.
const details = new Map<number, ThreadDetail>();
const scrolls = new Map<number, number>();

export function ChatView({ employee }: { employee: Employee }) {
  const t = useT();
  const tab = useOffice((s) => activeTab(s.chats[employee.id]));
  const target = tab?.target;
  const state = useOffice((s) => s.state);
  const live = useOffice((s) => s.events);
  const threadId = target?.kind === 'thread' ? target.id : null;
  const [detail, setDetail] = useState<ThreadDetail | null>(() => (threadId && details.get(threadId)) || null);
  const name = useMemo(() => names(state), [state]);

  // Sem conversa escolhida, abre a sua mais recente (ou uma nova). As delegadas só viram aba quando você abre.
  useEffect(() => {
    if (target) return;
    api<Thread[]>('GET', `/api/employees/${employee.id}/threads`).then(
      (list) => {
        const last = list.find((x) => x.origin !== 'agent');
        openChat(employee.id, last ? { kind: 'thread', id: last.id } : { kind: 'new' });
      },
      () => openChat(employee.id, { kind: 'new' }),
    );
  }, [target, employee.id]);

  useEffect(() => {
    if (!threadId || !tab) return setDetail(null);
    let stale = false;
    api<ThreadDetail>('GET', `/api/threads/${threadId}`).then(
      (d) => {
        // Aba salva de um banco que mudou por baixo: a conversa é de outra pessoa.
        if (d.employeeId !== employee.id) return closeChat(employee.id, tab.id);
        details.set(threadId, d);
        if (stale) return;
        setDetail(d);
        if (d.title !== tab.title) patchChat(employee.id, tab.id, { title: d.title });
      },
      (e) => stale || toast(e.message),
    );
    return () => void (stale = true);
  }, [threadId]);

  // Histórico do server + eventos ao vivo dos turnos desta conversa (inclusive turnos criados depois).
  const { events, tasks, current } = useMemo(() => {
    if (!detail) return { events: [] as OfficeEvent[], tasks: [] as Task[], current: [] as Task[] };
    const ids = new Set(detail.tasks.map((t) => t.id));
    for (const e of live) if (e.type === 'task.created' && e.data.thread_id === detail.id) ids.add(e.data.id);
    const last = detail.events.at(-1)?.id ?? 0;
    // Situação (rodando, fila, série) só do estado ao vivo; o histórico da conversa completa contagem e custo,
    // já que o estado guarda só a última execução encerrada de cada série.
    const current = state.tasks.filter((t) => ids.has(t.id));
    const fresh = new Map(current.map((t) => [t.id, t]));
    const old = new Map(detail.tasks.map((t) => [t.id, t]));
    return {
      events: [...detail.events, ...live.filter((e) => e.id > last && e.taskId != null && ids.has(e.taskId))],
      tasks: [...ids].sort((a, b) => a - b).flatMap((id) => fresh.get(id) ?? old.get(id) ?? []),
      current,
    };
  }, [detail, live, state.tasks]);

  const rows = useMemo(() => buildRows(events, employee.id, name), [events, employee.id, name, t]);
  const series = current.find((x) => (x.status === 'scheduled' || x.status === 'paused') && x.repeat_every);
  const running = current.find((x) => x.status === 'running');
  const queued = current.find((x) => x.status === 'scheduled' || x.status === 'queued' || x.status === 'pending_approval');
  const cost = tasks.reduce((s, x) => s + x.cost_usd, 0);
  const taskIds = new Set(tasks.map((x) => x.id));
  const waiting = state.approvals.filter((a) => a.task_id != null && taskIds.has(a.task_id));
  const question = waiting.find((a): a is Extract<Approval, { kind: 'question' }> => a.kind === 'question');

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const autoScrollUntil = useRef(0);
  const [optimistic, setOptimistic] = useState<string | null>(null);
  useEffect(() => setOptimistic(null), [rows.length]);
  useEffect(() => {
    if (!stick.current || !scroller.current) return;
    autoScrollUntil.current = performance.now() + 300;
    scroller.current.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [rows.length, running?.id, waiting.length, optimistic]);

  // Antes de pintar: a conversa aparece no fim (ou onde você parou de ler), sem rolar à vista.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !detail) return;
    const at = scrolls.get(detail.id);
    stick.current = at === undefined;
    autoScrollUntil.current = performance.now() + 300;
    el.scrollTop = at ?? el.scrollHeight;
    return () => void (stick.current ? scrolls.delete(detail.id) : scrolls.set(detail.id, el.scrollTop));
  }, [detail?.id]);

  // Linhas que já existiam ao abrir a conversa entram sem animação; só as novas deslizam.
  const seen = useRef<{ thread: number; keys: Set<string> } | null>(null);
  if (detail && seen.current?.thread !== detail.id) seen.current = { thread: detail.id, keys: new Set(rows.map((r) => r.key)) };
  const lastRun = tasks.findLast((x) => x.status !== 'scheduled' && x.status !== 'paused' && x.status !== 'queued');

  const send = async (text: string) => {
    stick.current = true;
    if (!question) setOptimistic(text);
    const ok = await deliver(text);
    if (!ok) setOptimistic(null);
    return ok;
  };
  const deliver = async (text: string) => {
    // Pergunta pendente: o que você escreve vira a resposta dela.
    if (question) {
      const q = question.payload.questions?.[0]?.question;
      const body = q ? { decision: 'answer', answers: { [q]: text } } : { decision: 'answer', text };
      return (await act(() => api('POST', `/api/approvals/${question.id}`, body))) !== undefined;
    }
    const task =
      target?.kind === 'thread'
        ? await act(() => api<Task>('POST', `/api/threads/${target.id}/messages`, { text }))
        : await act(() => api<Task>('POST', `/api/employees/${employee.id}/threads`, { text, resumeSessionId: target?.kind === 'native' ? target.sessionId : undefined }));
    if (task && target?.kind !== 'thread') startChat(employee.id, target ?? { kind: 'new' }, task);
    return !!task;
  };

  const activity = running && activityOf(events, running.id, employee.id);
  const status: { icon?: IconName; text: string } | null = question
    ? { icon: 'question', text: t.chat.waitingAnswer }
    : waiting.length
      ? { icon: 'lock', text: t.chat.waitingPermission }
      : activity
        ? { icon: ACTIVITY_ICON[activity], text: `${t.activity[activity]}…` }
        : queued?.status === 'scheduled'
          ? { icon: queued.repeat_every ? 'repeat' : 'calendar', text: queued.repeat_every ? t.chat.seriesNext(everyLabel(queued.repeat_every), when(queued.run_at!)) : t.chat.scheduled(when(queued.run_at!)) }
          : queued?.status === 'pending_approval'
            ? { text: t.chat.awaitingDelegation }
            : queued
              ? { text: t.chat.queued }
              : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {target?.kind === 'thread' && (
        <div className="flex min-h-9 items-center gap-2 text-xs text-zinc-500">
          <span>
            {t.chat.turns(tasks.length)} · {money(cost)}
          </span>
          {tasks.at(-1)?.worktree && <Icon name="branch" className="h-3 w-3" />}
          {series && (
            <Chip tone={series.status === 'paused' ? 'amber' : 'violet'} icon={series.status === 'paused' ? 'pause' : 'repeat'}>
              {everyLabel(series.repeat_every!)}
            </Chip>
          )}
          <span className="flex-1" />
          {series && <RunNowButton task={series} compact />}
          {series && <PauseButton task={series} compact />}
          {lastRun && <Button variant="ghost" size="icon" icon="play" title={t.chat.watchLast} onClick={() => startReplay(lastRun.id)} />}
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <ScrollDay key={threadId} scroller={scroller} autoScrollUntil={autoScrollUntil} />
        <div
          ref={scroller}
          onScroll={(ev) => {
            const el = ev.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          }}
          className="h-full overflow-x-hidden overflow-y-auto py-3"
        >
          {target?.kind === 'native' && (
            <p className="mb-3 rounded-lg bg-blue-50 p-2 text-xs text-blue-800 dark:bg-blue-950/50 dark:text-blue-200">
              {t.chat.nativeNote(employee.name)}
            </p>
          )}
          {target?.kind === 'new' && !optimistic && (
            <div className="mt-8 grid animate-fade-in justify-items-center gap-2 text-center">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <Icon name="message" className="h-6 w-6" />
              </div>
              <p className="max-w-xs text-sm text-zinc-500">
                <Rich text={t.chat.empty(employee.name)} />
              </p>
            </div>
          )}
          {target?.kind === 'thread' && !detail && !optimistic && (
            <div className="grid gap-3">
              <Skeleton className="ml-auto h-10 w-2/3 rounded-2xl" />
              <Skeleton className="h-20 w-5/6 rounded-2xl" />
              <Skeleton className="h-4 w-1/3" />
            </div>
          )}
          {series && (
            <p className="mb-3 flex items-center gap-2 rounded-lg bg-violet-50 p-2 text-xs text-violet-800 dark:bg-violet-950/40 dark:text-violet-200">
              <Icon name="repeat" className="h-3.5 w-3.5" /> {t.chat.seriesBanner(everyLabel(series.repeat_every!), series.status === 'paused' ? null : when(series.run_at!))}
            </p>
          )}
          {detail && detail.hiddenTurns > 0 && (
            <p className="mb-3 text-center text-xs text-zinc-400">{t.chat.hiddenTurns(detail.hiddenTurns)}</p>
          )}
          <div className="grid gap-3">
            {rows.map((r) => (
              <div key={r.key} data-ts={r.ts} className={cx('grid', !seen.current?.keys.has(r.key) && 'animate-rise')}>
                <RowView row={r} />
              </div>
            ))}
            {optimistic && (
              <div className="ml-10 animate-rise justify-self-end opacity-70">
                <div className="rounded-2xl rounded-br-md bg-blue-600 px-3.5 py-2 text-sm whitespace-pre-wrap text-white [overflow-wrap:anywhere]"><UserText text={optimistic} /></div>
              </div>
            )}
            {status && (
              <div key={status.text} className="flex animate-fade-in items-center gap-2 text-xs text-zinc-500">
                {!waiting.length && (running || queued?.status === 'queued') && (
                  <span className="inline-flex gap-1 rounded-full bg-zinc-100 px-2.5 py-2 dark:bg-zinc-800">
                    {[0, 150, 300].map((d) => (
                      <span key={d} className="h-1.5 w-1.5 animate-bob rounded-full bg-zinc-500" style={{ animationDelay: `${d}ms` }} />
                    ))}
                  </span>
                )}
                {status.icon && <Icon name={status.icon} className="h-3.5 w-3.5" />}
                {status.text}
              </div>
            )}
          </div>
        </div>
      </div>

      <Composer
        employeeId={employee.id}
        workspace={employee.kind === 'intern'}
        draftKey={`${employee.id}:${target ? chatKey(target) : 'new'}`}
        autoFocus={target?.kind === 'new'}
        busy={!!running && !question}
        disabled={!!queued && queued.status !== 'scheduled' && !running}
        onSend={send}
        onStop={running ? () => act(() => api('POST', `/api/tasks/${running.id}/stop`)) : undefined}
        placeholder={
          question ? t.chat.answerPlaceholder : running ? t.chat.runningPlaceholder : t.chat.messageTo(employee.name)
        }
      />
    </div>
  );
}

// Dia das mensagens no topo da área visível, só enquanto você rola. Componente à parte: rolar não re-renderiza a conversa.
function ScrollDay({ scroller, autoScrollUntil }: { scroller: RefObject<HTMLDivElement | null>; autoScrollUntil: RefObject<number> }) {
  useT();
  const pill = useRef<HTMLDivElement>(null);
  const [ts, setTs] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = scroller.current!;
    let timer: ReturnType<typeof setTimeout>;
    const onScroll = () => {
      // Rolagem automática (abrir a conversa, mensagem nova) não mostra o dia; vale até os eventos dela pararem.
      const now = performance.now();
      if (now < autoScrollUntil.current) {
        autoScrollUntil.current = Math.max(autoScrollUntil.current, now + 150);
        return;
      }
      // A linha escondida atrás da etiqueta não conta: vale a primeira que aparece abaixo dela.
      const top = pill.current!.getBoundingClientRect().bottom;
      const row = [...el.querySelectorAll<HTMLElement>('[data-ts]')].find((r) => r.getBoundingClientRect().bottom > top);
      if (!row) return;
      setTs(row.dataset.ts!);
      setVisible(true);
      clearTimeout(timer);
      timer = setTimeout(() => setVisible(false), 1200);
    };
    const onInput = () => {
      autoScrollUntil.current = 0;
    };
    const inputs = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
    el.addEventListener('scroll', onScroll, { passive: true });
    for (const type of inputs) el.addEventListener(type, onInput, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener('scroll', onScroll);
      for (const type of inputs) el.removeEventListener(type, onInput);
    };
  }, [scroller, autoScrollUntil]);
  return (
    <div
      ref={pill}
      aria-hidden
      className={cx(
        'pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-full border border-zinc-200 bg-white/95 px-3 py-1 text-xs font-medium text-zinc-600 tabular-nums shadow-sm transition-opacity duration-200 dark:border-zinc-700 dark:bg-zinc-800/95 dark:text-zinc-300',
        !visible && 'opacity-0',
      )}
    >
      {ts ? dayLabel(ts) : '\u00a0'}
    </div>
  );
}

function RowView({ row: r }: { row: Row }) {
  const t = useT();
  const pending = useOffice((s) => ('approvalId' in r ? s.state.approvals.find((a) => a.id === r.approvalId) : undefined));
  switch (r.kind) {
    case 'user':
      return (
        <div className="group ml-10 justify-self-end">
          <div className="mb-1 text-right text-[11px] text-zinc-400">
            {r.who} · {time(r.ts)}
            {r.note && ` · ${r.note}`}
          </div>
          <div className="relative">
            <CopyButton text={r.text} tip="start" className={cx(COPY_REVEAL, 'absolute top-1/2 -left-[30px] -translate-y-1/2')} />
            <div className="rounded-2xl rounded-br-md bg-gradient-to-br from-blue-500 to-blue-600 px-3.5 py-2 text-sm whitespace-pre-wrap text-white shadow-sm shadow-blue-600/20 [overflow-wrap:anywhere]">
              <UserText text={r.text} />
            </div>
          </div>
        </div>
      );
    case 'agent':
      // A margem deixa o botão de copiar fora dos ~21px da borda onde a barra de rolagem do WebKitGTK (app no Linux) cresce e captura o mouse.
      return (
        <div className="group relative mr-13">
          <div className="rounded-2xl rounded-bl-md bg-zinc-100 px-3.5 py-2.5 text-sm leading-relaxed dark:bg-zinc-800/70">
            <Markdown text={r.text} />
          </div>
          <CopyButton text={r.text} tip="end" className={cx(COPY_REVEAL, 'absolute bottom-0 -right-[30px]')} />
        </div>
      );
    case 'question':
      return pending?.kind === 'question' ? (
        <div className="mr-4">
          <QuestionCard id={pending.id} who={null} payload={pending.payload} />
        </div>
      ) : (
        <div className="mr-6 flex gap-1.5 rounded-2xl rounded-bl-md bg-zinc-100 px-3.5 py-2 text-sm leading-relaxed dark:bg-zinc-800/70">
          <Icon name="question" className="mt-[0.2rem] h-3.5 w-3.5 shrink-0 text-blue-500" />
          <div className="min-w-0 flex-1">
            <Markdown text={r.text} />
          </div>
        </div>
      );
    case 'approval':
      return pending ? <ApprovalCard approval={pending} compact /> : null;
    case 'tools':
      return (
        <details className="group text-xs text-zinc-500">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-full px-2 py-1 transition select-none hover:bg-zinc-100 dark:hover:bg-zinc-800 [&::-webkit-details-marker]:hidden">
            <Icon name="chevronRight" className="h-3 w-3 transition-transform duration-200 group-open:rotate-90" />
            {summarizeTools(r.items).map((a, i) => (
              <span key={a.icon} className="inline-flex items-center gap-1">
                {i > 0 && <span className="text-zinc-300 dark:text-zinc-600">·</span>}
                <Icon name={a.icon} className="h-3 w-3" /> {a.text}
              </span>
            ))}
          </summary>
          <ul className="mt-1 ml-3 grid animate-fade-in gap-1 border-l border-zinc-200 pl-3 dark:border-zinc-800">
            {r.items.map((i) => (
              <li key={i.id} className="[overflow-wrap:anywhere]">
                <Icon name={actionOf(i.data.name)[1]} className="mr-1 inline h-3 w-3 align-[-2px]" />
                {i.data.description && <span className="text-zinc-600 dark:text-zinc-300">{i.data.description} </span>}
                <span className="font-mono text-zinc-400">
                  {i.data.name.startsWith('mcp__office__') ? i.data.name.slice(12) : i.data.name === 'Bash' ? '' : `${i.data.name} `}
                  {i.data.summary}
                </span>
              </li>
            ))}
          </ul>
        </details>
      );
    case 'todos': {
      const done = r.todos.filter((x) => x.status === 'completed').length;
      return (
        <div className="mr-6 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-zinc-500">
            <Icon name="list" className="h-3.5 w-3.5" /> {t.chat.plan}
            <span className="ml-auto tabular-nums">
              {done}/{r.todos.length}
            </span>
          </div>
          <div className="mb-2 h-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div className="h-full origin-left rounded-full bg-emerald-500 transition-transform duration-500 ease-[var(--ease-out-expo)]" style={{ transform: `scaleX(${done / Math.max(1, r.todos.length)})` }} />
          </div>
          <ul className="grid gap-1">
            {r.todos.map((x, i) => (
              <li key={i} className={cx('flex items-start gap-2', x.status === 'completed' && 'text-zinc-400 line-through', x.status === 'in_progress' && 'font-medium')}>
                <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center">
                  {x.status === 'completed' ? (
                    <Icon name="check" className="h-3.5 w-3.5 text-emerald-500" />
                  ) : x.status === 'in_progress' ? (
                    <Spinner className="h-3.5 w-3.5 text-blue-500" />
                  ) : (
                    <span className="h-2.5 w-2.5 rounded-full border border-zinc-300 dark:border-zinc-600" />
                  )}
                </span>
                {x.status === 'in_progress' ? (x.activeForm ?? x.content) : x.content}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case 'note':
      return r.detail ? (
        <details className={cx('group text-xs', r.tone === 'warn' ? 'text-red-600 dark:text-red-400' : 'text-zinc-500')}>
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-full px-2 py-1 transition select-none hover:bg-zinc-100 dark:hover:bg-zinc-800 [&::-webkit-details-marker]:hidden">
            <Icon name="chevronRight" className="h-3 w-3 transition-transform duration-200 group-open:rotate-90" />
            <Icon name={r.icon} className="h-3 w-3" /> {r.text}
          </summary>
          <p className="mt-1 ml-3 animate-fade-in border-l border-zinc-200 pl-3 whitespace-pre-wrap [overflow-wrap:anywhere] dark:border-zinc-800">{r.detail}</p>
        </details>
      ) : (
        <div className={cx('flex items-center gap-1 px-2 text-xs', r.tone === 'warn' ? 'text-red-600 dark:text-red-400' : 'text-zinc-500')}>
          <Icon name={r.icon} className="h-3 w-3" /> {r.text}
        </div>
      );
    case 'run':
      return (
        <div className="flex items-center gap-2 pt-2 text-[11px] font-medium text-violet-600 dark:text-violet-400">
          <span className="h-px flex-1 bg-violet-200 dark:bg-violet-900/60" />
          <Icon name="repeat" className="h-3 w-3" /> {t.chat.runAt(clock(r.ts))}
          <span className="h-px flex-1 bg-violet-200 dark:bg-violet-900/60" />
        </div>
      );
    case 'end':
      return (
        <div className="grid gap-1">
          <div className={cx('flex items-center gap-2 text-[11px]', r.status === 'failed' ? 'text-red-600' : 'text-zinc-400')}>
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
            <Chip tone={STATUS_TONE[r.status as keyof typeof STATUS_TONE] ?? 'default'}>{statusLabel(r.status)}</Chip>
            {r.cost > 0 && money(r.cost)}
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
          </div>
          {r.error && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700 [overflow-wrap:anywhere] dark:bg-red-950/40 dark:text-red-300">{r.error.slice(0, 400)}</p>}
        </div>
      );
  }
}

// Anexo viaja no texto como uma linha `📎 <caminho>`: o funcionário lê o arquivo com Read e a conversa mostra a miniatura.
const ATTACHMENT = /^📎 (\/\S+)$/;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const fileName = (file: string) => file.split('/').pop()!.replace(/^[a-z0-9]+-/, '');

function Attachment({ file }: { file: string }) {
  const src = `/api/uploads/${file.split('/').pop()}`;
  return IMAGE.test(file) ? (
    <a href={src} target="_blank" rel="noreferrer" title={fileName(file)}>
      <img src={src} alt={fileName(file)} className="max-h-40 max-w-full rounded-lg object-contain" />
    </a>
  ) : (
    <a href={src} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-black/10 px-2 py-1 text-xs [overflow-wrap:anywhere]">
      <Icon name="paperclip" className="h-3.5 w-3.5 shrink-0" /> {fileName(file)}
    </a>
  );
}

function UserText({ text }: { text: string }) {
  const lines = text.split('\n');
  const files = lines.flatMap((l) => l.match(ATTACHMENT)?.[1] ?? []);
  const rest = lines.filter((l) => !ATTACHMENT.test(l)).join('\n').trim();
  return (
    <>
      {rest}
      {files.length > 0 && (
        <div className={cx('flex flex-wrap gap-1.5', rest && 'mt-2')}>
          {files.map((f) => (
            <Attachment key={f} file={f} />
          ))}
        </div>
      )}
    </>
  );
}

function Composer(p: { employeeId: number; workspace: boolean; draftKey: string; autoFocus: boolean; busy: boolean; disabled: boolean; placeholder: string; onSend: (text: string) => Promise<boolean>; onStop?: () => void }) {
  const t = useT();
  // No store: trocar de aba ou de pessoa não perde o que estava escrito, nem um anexo que terminou de subir depois.
  const { text, files } = useOffice((s) => s.drafts[p.draftKey] ?? NO_DRAFT);
  const setText = (text: string) => setDraft(p.draftKey, (d) => ({ ...d, text }));
  const setFiles = (fn: (files: string[]) => string[]) => setDraft(p.draftKey, (d) => ({ ...d, files: fn(d.files) }));
  const [uploading, setUploading] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const mentions = useMentions(p.employeeId, text, setText, input);
  const attach = async (list: FileList | File[]) => {
    for (const f of list) {
      setUploading((n) => n + 1);
      const r = await act(async () => {
        const res = await fetch(`/api/uploads?name=${encodeURIComponent(f.name || 'pasted.png')}`, { method: 'POST', body: f });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? res.statusText);
        return data as { path: string };
      });
      if (r) setFiles((x) => [...x, r.path]);
      setUploading((n) => n - 1);
    }
  };
  const [sending, setSending] = useState(false);
  const ready = (text.trim() || files.length) && !uploading && !p.disabled;
  const submit = async () => {
    if (!ready || sending) return;
    setSending(true);
    const message = [text.trim(), ...files.map((f) => `📎 ${f}`)].filter(Boolean).join('\n');
    if (await p.onSend(message)) {
      setDraft(p.draftKey, () => NO_DRAFT);
    }
    setSending(false);
  };
  return (
    <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <div
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          attach(e.dataTransfer.files);
        }}
        className="relative rounded-xl border border-zinc-200 bg-white shadow-xs transition focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/15 dark:border-zinc-700/80 dark:bg-zinc-900"
      >
        {(files.length > 0 || uploading > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
            {files.map((f) => (
              <span key={f} className="group relative inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 p-1 pr-2 text-xs dark:bg-zinc-800">
                {IMAGE.test(f) ? <img src={`/api/uploads/${f.split('/').pop()}`} alt="" className="h-8 w-8 rounded object-cover" /> : <Icon name="paperclip" className="ml-1 h-3.5 w-3.5" />}
                <span className="max-w-32 truncate">{fileName(f)}</span>
                <button type="button" onClick={() => setFiles((x) => x.filter((y) => y !== f))} className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200">
                  <Icon name="x" className="h-3 w-3" />
                </button>
              </span>
            ))}
            {uploading > 0 && <Spinner className="h-4 w-4 text-zinc-400" />}
          </div>
        )}
        <MentionMenu m={mentions} workspace={p.workspace} />
        <textarea
          ref={input}
          autoFocus={p.autoFocus}
          rows={Math.min(6, Math.max(1, text.split('\n').length))}
          value={text}
          disabled={p.disabled}
          onChange={(e) => {
            setText(e.target.value);
            mentions.sync(e.target, true);
          }}
          onSelect={(e) => mentions.sync(e.currentTarget)}
          onBlur={() => mentions.close()}
          onPaste={(e) => {
            // Print ou arquivo copiado no Finder chegam como File; texto segue o caminho normal.
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            attach(e.clipboardData.files);
          }}
          onKeyDown={(e) => {
            if (mentions.onKeyDown(e)) return e.preventDefault();
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={p.disabled ? t.chat.queuedPlaceholder : p.placeholder}
          className="max-h-40 w-full resize-none bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-zinc-400"
        />
        <div className="flex items-center gap-2 px-2 pb-2">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) attach([...e.target.files]);
              e.target.value = '';
            }}
          />
          <Button variant="ghost" size="icon" icon="paperclip" title={t.chat.attach} disabled={p.disabled} onClick={() => picker.current?.click()} />
          <span className="flex-1 text-[11px] text-zinc-400">
            <Rich text={t.chat.keys} />
          </span>
          {p.onStop && (
            <Button variant="danger" size="sm" icon="stop" onClick={p.onStop}>
              {t.chat.stop}
            </Button>
          )}
          <Button variant="primary" size="sm" icon={p.busy ? 'zap' : 'arrowUp'} busy={sending} disabled={!ready} onClick={submit}>
            {p.busy ? t.chat.sendNow : t.common.send}
          </Button>
        </div>
      </div>
    </div>
  );
}
