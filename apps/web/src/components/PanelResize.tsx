import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PANEL_WIDTH_DEFAULT, savePanelWidth, setPanelWidth, useOffice, useT } from '../store';
import { cx } from './ui';

const narrow = window.matchMedia('(max-width: 1023px)');
const subscribeNarrow = (cb: () => void) => (narrow.addEventListener('change', cb), () => narrow.removeEventListener('change', cb));
const subscribeViewport = (cb: () => void) => (window.addEventListener('resize', cb), () => window.removeEventListener('resize', cb));

export const isNarrowScreen = () => narrow.matches;
// Tela estreita: o painel lateral ocupa a largura toda e não é redimensionável.
export const useNarrow = () => useSyncExternalStore(subscribeNarrow, isNarrowScreen);

// O painel nunca fica estreito demais para a conversa nem largo a ponto de esconder o conteúdo ao lado.
const PANEL_MIN = 360;
const PANEL_MAX_RATIO = 0.7;
const clampPanel = (width: number, viewport: number) => Math.round(Math.max(PANEL_MIN, Math.min(width, viewport * PANEL_MAX_RATIO)));

// Uma largura só para todos os painéis à direita (escritório, tarefas, pedidos).
// Janela menor encolhe o painel só na tela; a largura escolhida continua salva.
export function usePanelWidth() {
  const width = useOffice((s) => s.panelWidth);
  const viewport = useSyncExternalStore(subscribeViewport, () => window.innerWidth);
  return clampPanel(width, viewport);
}

// Alça na borda esquerda do painel, que precisa ser posicionado e não pode cortar o que passa da borda (overflow).
export function ResizeHandle() {
  const t = useT();
  const width = usePanelWidth();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const commit = (next: number) => {
    const w = clampPanel(next, window.innerWidth);
    setPanelWidth(w);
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
      title={t.common.resizeHint}
      aria-label={t.common.resizeHint}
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
