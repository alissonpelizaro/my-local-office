import { useEffect, useRef } from 'react';
import { setInbox, useOffice, useT } from '../store';
import { ApprovalCard } from './ApprovalCard';
import { Icon } from './icons';
import { ResizeHandle, useNarrow, usePanelWidth } from './PanelResize';
import { Button, cx, Empty, Modal } from './ui';

// Gaveta lateral com todos os pedidos aguardando o chefe, de qualquer funcionário.
export function InboxDrawer() {
  const t = useT();
  const open = useOffice((s) => s.inbox);
  const selected = useOffice((s) => s.inboxApprovalId);
  const isNarrow = useNarrow();
  const width = usePanelWidth();
  const approvals = useOffice((s) => s.state.approvals);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || selected == null) return;
    const frame = requestAnimationFrame(() => {
      target.current?.scrollIntoView({ block: 'nearest' });
      target.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, selected]);

  return (
    <Modal open={open} onClose={() => setInbox(false)} kind="drawer" style={isNarrow ? undefined : { width }}>
      <div className="flex h-full flex-col bg-white shadow-2xl dark:bg-zinc-950">
        <header className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <Icon name="bell" className="h-4.5 w-4.5" />
          <h2 className="font-semibold">{t.inbox.title}</h2>
          {approvals.length > 0 && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">{approvals.length}</span>}
          <Button variant="ghost" size="icon" icon="x" className="ml-auto" onClick={() => setInbox(false)} aria-label={t.common.close} />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {approvals.length === 0 ? (
            <Empty icon="circleCheck" title={t.inbox.emptyTitle}>
              {t.inbox.emptyText}
            </Empty>
          ) : (
            <div className="grid gap-3">
              {approvals.map((a) => (
                <div key={a.id}
                  ref={a.id === selected ? target : undefined}
                  tabIndex={a.id === selected ? -1 : undefined}
                  className={cx('animate-rise', a.id === selected && 'rounded-xl ring-2 ring-blue-600 ring-offset-2 dark:ring-blue-400 dark:ring-offset-zinc-950')}
                >
                  <ApprovalCard approval={a} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* Depois do conteúdo: o foco inicial do diálogo é o primeiro elemento focável. */}
      {!isNarrow && <ResizeHandle />}
    </Modal>
  );
}
