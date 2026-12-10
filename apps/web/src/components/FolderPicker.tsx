// Campo de pasta com seletor: o ícone e o botão "Escolher diretório" pedem ao servidor o diálogo nativo do sistema
// (Finder, Files, Explorer). Pelo celular/túnel, ou sem diálogo disponível, abre o navegador de pastas do próprio app.
import { useEffect, useState } from 'react';
import { api, toast, useT } from '../store';
import { Icon } from './icons';
import { Button, cx, Empty, Input, Modal, Spinner } from './ui';

type PickResult = { status: 'picked'; path: string } | { status: 'cancelled' } | { status: 'unavailable' };
type Listing = { path: string; parent: string | null; home: string; dirs: { name: string; path: string; git: boolean }[] };

// value/onChange: o texto do campo (continua dá para digitar ou colar). onPicked: escolhido no seletor.
export function FolderInput({
  value,
  onChange,
  onPicked,
  start,
  placeholder,
  autoFocus,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onPicked?: (path: string) => void;
  start?: string;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const from = value.trim() || start || '~';

  const picked = (path: string) => {
    onChange(path);
    onPicked?.(path);
  };
  const pick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api<PickResult>('POST', '/api/pick-folder', { start: from, title: t.folders.nativeTitle });
      if (r.status === 'picked') picked(r.path);
      else if (r.status === 'unavailable') setBrowsing(true);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cx('flex flex-wrap gap-2', className)}>
      <div className="relative min-w-48 flex-1">
        {/* O campo vem antes do botão: num <label>, clicar no rótulo foca o primeiro controle, e não deve abrir o seletor. */}
        <Input autoFocus={autoFocus} className="pl-10 font-mono" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
        <button
          type="button"
          onClick={pick}
          disabled={busy}
          title={t.folders.choose}
          aria-label={t.folders.choose}
          className="absolute top-1/2 left-1 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-zinc-400 transition hover:bg-blue-50 hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:hover:bg-blue-950/50 dark:hover:text-blue-400"
        >
          {busy ? <Spinner className="h-4 w-4" /> : <Icon name="folder" className="h-4 w-4" />}
        </button>
      </div>
      <Button type="button" icon="folder" onClick={pick} disabled={busy}>
        {t.folders.choose}
      </Button>
      <FolderBrowser
        open={browsing}
        start={from}
        onClose={() => setBrowsing(false)}
        onPick={(path) => {
          setBrowsing(false);
          picked(path);
        }}
      />
    </div>
  );
}

// Navegador de pastas da máquina do escritório: entra nas subpastas, sobe, e usa a pasta aberta.
function FolderBrowser({ open, start, onClose, onPick }: { open: boolean; start: string; onClose: () => void; onPick: (path: string) => void }) {
  const t = useT();
  const [list, setList] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);

  // first: pasta inicial que não existe (caminho digitado pela metade) começa da pasta pessoal.
  const go = (path: string, first = false) => {
    setError(null);
    api<Listing>('GET', `/api/dirs?path=${encodeURIComponent(path)}`).then(setList, (e: Error) => (first && path !== '~' ? go('~') : setError(e.message)));
  };
  useEffect(() => {
    if (!open) return;
    setList(null);
    go(start, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // /home/me/Projects → ~/Projects, no caminho mostrado e no que vai para o campo.
  const shown = list && (list.path === list.home ? '~' : list.path.startsWith(`${list.home}/`) ? `~${list.path.slice(list.home.length)}` : list.path);
  const repos = list?.dirs.filter((d) => d.git).length ?? 0;

  return (
    <Modal open={open} onClose={onClose} className="w-[min(560px,calc(100vw-2rem))]">
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-1 flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
            <Icon name="folder" className="h-5 w-5" />
          </span>
          <h2 className="flex-1 text-lg font-semibold">{t.folders.browseTitle}</h2>
          <Button variant="ghost" size="icon" icon="x" onClick={onClose} aria-label={t.common.close} />
        </div>
        <p className="mb-4 text-xs text-zinc-500">{t.folders.browseHint}</p>

        <div className="flex items-center gap-1.5 rounded-lg bg-zinc-100 p-1.5 dark:bg-zinc-800">
          <Button variant="ghost" size="iconSm" icon="arrowUp" disabled={!list?.parent} onClick={() => list?.parent && go(list.parent)} aria-label={t.folders.up} title={t.folders.up} />
          <Button variant="ghost" size="iconSm" icon="home" disabled={!list || list.path === list.home} onClick={() => go('~')} aria-label={t.folders.home} title={t.folders.home} />
          <span className="min-w-0 flex-1 truncate px-1 font-mono text-xs text-zinc-600 dark:text-zinc-300" title={list?.path}>
            {shown ?? '…'}
          </span>
        </div>

        <div className="mt-3 h-72 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          {error ? (
            <Empty icon="alert">{error}</Empty>
          ) : !list ? (
            <div className="grid h-full place-items-center">
              <Spinner />
            </div>
          ) : list.dirs.length ? (
            list.dirs.map((d) => (
              <button
                key={d.path}
                type="button"
                onClick={() => go(d.path)}
                className="flex w-full items-center gap-2.5 border-b border-zinc-100 px-3 py-2.5 text-left text-sm transition-colors last:border-0 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/40"
              >
                <Icon name={d.git ? 'branch' : 'folder'} className={cx('h-4 w-4 shrink-0', d.git ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-400')} />
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                {d.git && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">git</span>}
                <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />
              </button>
            ))
          ) : (
            <Empty>{t.folders.empty}</Empty>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-zinc-500">{list ? t.folders.reposHere(repos) : ''}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t.common.cancel}
            </Button>
            <Button type="button" variant="primary" icon="check" disabled={!list} onClick={() => shown && onPick(shown)}>
              {t.folders.useThis}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
