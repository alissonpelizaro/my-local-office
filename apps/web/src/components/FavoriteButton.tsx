import { toggleFavorite, useT } from '../store';
import type { Employee } from '../types';
import { Icon } from './icons';
import { cx } from './ui';

// Estrela de favoritar: na lista do painel e no cabeçalho do funcionário aberto.
export function FavoriteButton({ e, size = 'sm', className }: { e: Employee; size?: 'sm' | 'md'; className?: string }) {
  const t = useT();
  const label = e.favorite ? t.office.unfavorite : t.office.favorite;
  return (
    <button
      onClick={() => toggleFavorite(e)}
      title={label}
      aria-label={label}
      aria-pressed={!!e.favorite}
      className={cx(
        'grid shrink-0 place-items-center rounded-lg transition duration-150 active:scale-[0.9]',
        size === 'sm' ? 'h-7 w-7' : 'h-8 w-8',
        e.favorite ? 'text-amber-500 hover:bg-amber-500/10' : 'text-zinc-400 hover:bg-zinc-900/5 hover:text-zinc-700 dark:hover:bg-white/8 dark:hover:text-zinc-200',
        className,
      )}
    >
      <Icon name={e.favorite ? 'starFilled' : 'star'} className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
    </button>
  );
}
