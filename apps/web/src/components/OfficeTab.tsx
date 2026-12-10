import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ACTIVITY_ICON } from '../format';
import { OfficeCanvas, officeView } from '../office/OfficeCanvas';
import {
  openHire,
  openNewTask,
  openSetup,
  PANEL_WIDTH_DEFAULT,
  savePanelWidth,
  selectEmployee,
  setInbox,
  setOfficeReady,
  stopReplay,
  storedPanelWidth,
  toggleGroup,
  useOffice,
  useT,
} from '../store';
import type { Employee } from '../types';
import { EmployeePanel } from './EmployeePanel';
import { EventLog } from './EventLog';
import { FavoriteButton } from './FavoriteButton';
import { Icon } from './icons';
import { Avatar, Button, Card, cx, Dot } from './ui';

const narrow = window.matchMedia('(max-width: 1023px)');
const subscribeNarrow = (cb: () => void) => (narrow.addEventListener('change', cb), () => narrow.removeEventListener('change', cb));
const subscribeViewport = (cb: () => void) => (window.addEventListener('resize', cb), () => window.removeEventListener('resize', cb));

// O painel nunca fica estreito demais para a conversa nem largo a ponto de esconder o escritório.
const PANEL_MIN = 360;
const PANEL_MAX_RATIO = 0.7;
const clampPanel = (width: number, viewport: number) => Math.round(Math.max(PANEL_MIN, Math.min(width, viewport * PANEL_MAX_RATIO)));

export function OfficeTab() {
  const t = useT();
  const loaded = useOffice((s) => s.loaded);
  const empty = useOffice((s) => s.state.departments.length === 0);
  const replay = useOffice((s) => s.replay);
  const isNarrow = useSyncExternalStore(subscribeNarrow, () => narrow.matches);
  // Celular trava renderizando a cena: em tela estreita começa recolhido e o canvas nem é criado. Replay abre sozinho.
  const [collapsed, setCollapsed] = useState(narrow.matches);
  const [panelWidth, setPanelWidth] = useState(storedPanelWidth);
  // Janela menor encolhe o painel só na tela; a largura escolhida continua salva.
  const viewport = useSyncExternalStore(subscribeViewport, () => window.innerWidth);
  const width = clampPanel(panelWidth, viewport);
  const hidden = isNarrow && collapsed && !replay && !empty;
  // Sem canvas não há cena para esperar.
  useEffect(() => {
    if (hidden) setOfficeReady();
  }, [hidden]);

  return (
    <div className="flex h-full flex-col lg:flex-row">
      {hidden ? (
        <button
          onClick={() => setCollapsed(false)}
          className="flex shrink-0 items-center gap-2 border-b border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
        >
          <Icon name="building" className="h-4 w-4" /> {t.office.show}
          <Icon name="chevronDown" className="ml-auto h-4 w-4" />
        </button>
      ) : (
        <div className="relative h-[45vh] shrink-0 overflow-hidden lg:h-auto lg:flex-1">
          <OfficeCanvas onBoss={() => selectEmployee(null)} />
  
          {replay && (
            <div className="absolute top-3 left-1/2 flex -translate-x-1/2 animate-rise items-center gap-3 rounded-full bg-zinc-900/90 px-4 py-2 text-sm text-white shadow-xl backdrop-blur">
              <Icon name="play" className="h-4 w-4" />
              <span>{t.office.replay(replay.taskId)}</span>
              <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white/20">
                <span className="block h-full rounded-full bg-white transition-[width] duration-300" style={{ width: `${(replay.index / replay.total) * 100}%` }} />
              </span>
              <button className="rounded-full bg-white/15 px-2 py-0.5 text-xs transition hover:bg-white/25" onClick={stopReplay}>
                {t.office.stop}
              </button>
            </div>
          )}
  
          <div className="absolute bottom-3 left-3 flex gap-2">
            <Button variant="secondary" size="sm" icon="maximize" onClick={() => officeView.fit()} title={t.office.centerHint}>
              {t.office.center}
            </Button>
            {isNarrow && !replay && (
              <Button variant="secondary" size="sm" icon="minus" onClick={() => setCollapsed(true)} title={t.office.collapseHint}>
                {t.office.collapse}
              </Button>
            )}
          </div>
  
          {loaded && empty && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center p-4">
              <Card className="pointer-events-auto max-w-sm animate-pop text-center">
                <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
                  <Icon name="building" className="h-6 w-6" />
                </div>
                <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">{t.office.emptyText}</p>
                <Button variant="primary" icon="sparkles" onClick={() => openSetup()}>
                  {t.office.setup}
                </Button>
              </Card>
            </div>
          )}
        </div>
      )}

      <aside
        style={isNarrow ? undefined : { width }}
        className="relative flex min-h-0 w-full flex-1 flex-col border-t border-zinc-200 bg-white p-4 lg:flex-none lg:border-t-0 lg:border-l dark:border-zinc-800 dark:bg-zinc-950"
      >
        {!isNarrow && <ResizeHandle width={width} onChange={setPanelWidth} />}
        <SidePanel />
      </aside>
    </div>
  );
}

function ResizeHandle({ width, onChange }: { width: number; onChange: (width: number) => void }) {
  const t = useT();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const commit = (next: number) => {
    const w = clampPanel(next, window.innerWidth);
    onChange(w);
    return w;
  };

  const onPointerDown = (ev: PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    drag.current = { x: ev.clientX, width };
    setDragging(true);
  };
  // O painel fica à direita: arrastar para a esquerda aumenta a largura.
  const onPointerMove = (ev: PointerEvent<HTMLDivElement>) => {
    if (drag.current) commit(drag.current.width + drag.current.x - ev.clientX);
  };
  const onPointerUp = (ev: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    savePanelWidth(commit(drag.current.width + drag.current.x - ev.clientX));
    drag.current = null;
    setDragging(false);
  };
  const onKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    const step = ev.shiftKey ? 64 : 16;
    const delta = ev.key === 'ArrowLeft' ? step : ev.key === 'ArrowRight' ? -step : 0;
    if (!delta) return;
    ev.preventDefault();
    savePanelWidth(commit(width + delta));
  };

  // Durante o arraste o cursor não pode piscar nem o texto ser selecionado ao passar por cima do chat.
  useEffect(() => {
    if (!dragging) return;
    const { cursor, userSelect } = document.body.style;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
    };
  }, [dragging]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={clampPanel(Infinity, window.innerWidth)}
      tabIndex={0}
      title={t.office.resizeHint}
      aria-label={t.office.resizeHint}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => savePanelWidth(commit(PANEL_WIDTH_DEFAULT))}
      onKeyDown={onKeyDown}
      className="group absolute inset-y-0 -left-2 z-10 flex w-4 cursor-col-resize touch-none items-center justify-center outline-none"
    >
      <span
        className={cx(
          'flex h-10 w-3 items-center justify-center gap-[3px] rounded-full border bg-white shadow-sm transition dark:bg-zinc-900',
          dragging
            ? 'border-blue-500 text-blue-500'
            : 'border-zinc-200 text-zinc-400 group-hover:border-zinc-300 group-hover:text-zinc-600 group-focus-visible:border-blue-500 group-focus-visible:text-blue-500 dark:border-zinc-700 dark:group-hover:border-zinc-600 dark:group-hover:text-zinc-300',
        )}
      >
        <span className="h-4 w-px bg-current" />
        <span className="h-4 w-px bg-current" />
      </span>
    </div>
  );
}

function SidePanel() {
  const selected = useOffice((s) => s.selectedEmployeeId);
  // O painel do funcionário rola por dentro (lista do chat, histórico, ajustes); rolar também aqui criava uma segunda barra vertical.
  if (selected != null)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <EmployeePanel employeeId={selected} />
      </div>
    );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <Overview />
    </div>
  );
}

function Overview() {
  const t = useT();
  const { departments, employees, tasks, approvals } = useOffice((s) => s.state);
  const events = useOffice((s) => s.events);
  const recent = useMemo(() => events.slice(-150), [events]);
  const running = tasks.filter((t) => t.status === 'running').length;
  const favorites = employees.filter((e) => e.favorite);
  const deptOf = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t.office.team} value={employees.length} icon="users" />
        <Stat label={t.office.running} value={running} icon="zap" tone={running ? 'blue' : undefined} />
        <button onClick={() => setInbox(true)} className="text-left">
          <Stat label={t.office.requests} value={approvals.length} icon="bell" tone={approvals.length ? 'red' : undefined} />
        </button>
      </div>

      {departments.length > 0 && (
        <Group id="favorites" title={t.office.favorites} badge={<Icon name="starFilled" className="h-3.5 w-3.5 text-amber-500" />} team={favorites}>
          {!favorites.length && (
            <p className="flex items-center gap-1.5 rounded-xl border border-dashed border-zinc-300 p-2.5 text-xs text-zinc-500 dark:border-zinc-700">
              <Icon name="star" className="h-3.5 w-3.5" /> {t.office.favoritesEmpty}
            </p>
          )}
          {favorites.map((e) => {
            const d = deptOf.get(e.department_id);
            return <EmployeeRow key={e.id} e={e} color={d?.color ?? '#999'} department={d?.name} />;
          })}
        </Group>
      )}

      {departments.map((d) => {
        const team = employees.filter((e) => e.department_id === d.id);
        return (
          <Group
            key={d.id}
            id={`dept:${d.id}`}
            title={d.name}
            badge={<Dot color={d.color} />}
            team={team}
            action={
              <button
                onClick={() => openHire(d.id)}
                title={t.config.hire}
                aria-label={t.config.hire}
                className="grid h-6 w-6 place-items-center rounded-md text-zinc-400 opacity-0 transition group-hover/dept:opacity-100 hover:bg-zinc-100 hover:text-zinc-700 focus-visible:opacity-100 pointer-coarse:opacity-100 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <Icon name="userPlus" className="h-3.5 w-3.5" />
              </button>
            }
          >
            {!team.length && (
              <button onClick={() => openHire(d.id)} className="w-full rounded-xl border border-dashed border-zinc-300 p-2.5 text-xs text-zinc-500 transition hover:border-blue-400 hover:text-blue-600 dark:border-zinc-700">
                {t.config.noEmployees} {t.config.hire}…
              </button>
            )}
            {team.map((e) => (
              <EmployeeRow key={e.id} e={e} color={d.color} />
            ))}
          </Group>
        );
      })}

      <div>
        <h3 className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{t.office.activity}</h3>
        <EventLog events={recent} className="max-h-[42vh]" />
      </div>
    </div>
  );
}

// Seção recolhível do painel; recolhida, ainda avisa quantos estão trabalhando para ninguém sumir de vista.
function Group({ id, title, badge, team, action, children }: { id: string; title: string; badge: ReactNode; team: Employee[]; action?: ReactNode; children: ReactNode }) {
  const t = useT();
  const open = !useOffice((s) => s.collapsedGroups.includes(id));
  const working = team.filter((e) => e.activity !== 'idle').length;
  const body = useId();
  return (
    <section>
      <h3 className="group/dept mb-2 flex items-center gap-2 text-sm font-semibold">
        <button
          onClick={() => toggleGroup(id)}
          aria-expanded={open}
          aria-controls={body}
          className="-mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-0.5 text-left transition hover:text-zinc-950 dark:hover:text-white"
        >
          <Icon name="chevronRight" className={cx('h-3.5 w-3.5 text-zinc-400 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} />
          {badge}
          <span className="truncate">{title}</span>
          <span className="text-xs font-normal text-zinc-400">{team.length}</span>
          {!open && working > 0 && (
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 text-[11px] font-medium text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
              {t.office.workingCount(working)}
            </span>
          )}
        </button>
        {action}
      </h3>
      {open && (
        <div id={body} className="grid gap-1.5">
          {children}
        </div>
      )}
    </section>
  );
}

function EmployeeRow({ e, color, department }: { e: Employee; color: string; department?: string }) {
  const t = useT();
  return (
    <div className="group flex items-center gap-2.5 rounded-xl border border-zinc-200/80 p-2 transition hover:-translate-y-px hover:border-zinc-300 hover:shadow-sm dark:border-zinc-800 dark:hover:border-zinc-700">
      <button className="flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={() => selectEmployee(e.id)}>
        <Avatar name={e.name} color={color} size="sm" activity={e.activity} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 truncate text-sm font-medium">
            {e.name}
            {e.kind === 'intern' && <Icon name="intern" className="h-3.5 w-3.5 text-violet-500" />}
          </div>
          <div className="flex items-center gap-1 truncate text-xs text-zinc-500">
            <Icon name={ACTIVITY_ICON[e.activity]} className="h-3 w-3" /> {department && <>{department} ·</>} {t.activity[e.activity]}
          </div>
        </div>
      </button>
      <FavoriteButton e={e} className={cx(!e.favorite && 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100')} />
      <Button
        variant="ghost"
        size="iconSm"
        icon="plus"
        title={t.office.newTaskFor(e.name)}
        aria-label={t.office.newTaskFor(e.name)}
        onClick={() => openNewTask(e.id)}
        className="opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      />
    </div>
  );
}

function Stat({ label, value, icon, tone }: { label: string; value: number; icon: Parameters<typeof Icon>[0]['name']; tone?: 'blue' | 'red' }) {
  return (
    <div
      className={cx(
        'rounded-xl border p-3 transition',
        tone === 'red' ? 'border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/30' : tone === 'blue' ? 'border-blue-200 bg-blue-50 dark:border-blue-900/50 dark:bg-blue-950/30' : 'border-zinc-200/80 dark:border-zinc-800',
      )}
    >
      <Icon name={icon} className={cx('mb-1 h-4 w-4', tone === 'red' ? 'text-red-600 dark:text-red-400' : tone === 'blue' ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-400')} />
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-zinc-500">{label}</div>
    </div>
  );
}
