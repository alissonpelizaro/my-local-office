import { Fragment, type ReactNode } from 'react';

// Markdown das respostas dos agentes (subconjunto do GFM): blocos de código, títulos, listas aninhadas e de tarefas,
// citações, tabelas, `inline`, **negrito**, *itálico*, ~~tachado~~ e links. Sem HTML; links só http(s): o texto vem dos agentes.

const linkClass = 'text-blue-600 underline decoration-blue-600/30 underline-offset-2 hover:decoration-blue-600 dark:text-blue-400';

// Ordem importa quando dois padrões começam no mesmo ponto: o primeiro da lista vence.
const INLINE = new RegExp(
  [
    /\\([\\`*_{}[\]()#+\-.!|~>])/.source, // 1: escape
    /(`+)([^`]|[^`][\s\S]*?[^`])\2(?!`)/.source, // 2,3: código
    /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/.source, // 4,5: imagem (vira link, sem carregar nada)
    /\[((?:[^[\]]|\[[^\]]*\])+)\]\((https?:\/\/[^)\s]+)\)/.source, // 6,7: link
    /(https?:\/\/[^\s<>]+)/.source, // 8: URL solta
    /\*\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*\*/.source, // 9: negrito + itálico
    /\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*/.source, // 10: negrito
    /(?<!\w)__(?=\S)([\s\S]+?)(?<=\S)__(?!\w)/.source, // 11: negrito
    /~~(?=\S)([\s\S]+?)(?<=\S)~~/.source, // 12: tachado
    /\*(?=[^\s*])([\s\S]+?)(?<=[^\s*])\*(?!\*)/.source, // 13: itálico
    /(?<!\w)_(?=[^\s_])([\s\S]+?)(?<=[^\s_])_(?!\w)/.source, // 14: itálico; snake_case fica intacto
  ].join('|'),
  'g',
);

// Pontuação no fim de uma URL solta é da frase, não do link; ")" só fica se abrir dentro da URL.
function trimUrl(url: string) {
  let end = url.length;
  for (;;) {
    const ch = url[end - 1];
    if ('.,;:!?\'"*_'.includes(ch)) end--;
    else if (ch === ')' && (url.slice(0, end).match(/\(/g)?.length ?? 0) < (url.slice(0, end).match(/\)/g)?.length ?? 0)) end--;
    else return url.slice(0, end);
  }
}

// noLinks: dentro de um <button> um <a> é HTML inválido e o clique escolheria a opção; o link vira só texto.
function inline(text: string, noLinks = false): ReactNode[] {
  const link = (key: number, href: string, label: ReactNode) =>
    noLinks ? (
      <Fragment key={key}>{label}</Fragment>
    ) : (
      <a key={key} href={href} target="_blank" rel="noreferrer" className={linkClass}>
        {label}
      </a>
    );
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  const flush = (to: number) => to > last && out.push(<Fragment key={k++}>{text.slice(last, to)}</Fragment>);
  for (const m of text.matchAll(INLINE)) {
    const at = m.index;
    if (at < last) continue;
    let end = at + m[0].length;
    let node: ReactNode;
    if (m[1] !== undefined) node = m[1];
    else if (m[3] !== undefined)
      node = (
        <code key={k} className="rounded bg-zinc-900/[0.07] px-1 py-px font-mono text-[0.85em] dark:bg-white/10">
          {m[3].replace(/\n/g, ' ').replace(/^ (.+) $/, '$1')}
        </code>
      );
    else if (m[5] !== undefined) node = link(k, m[5], m[4] || m[5]);
    else if (m[7] !== undefined) node = link(k, m[7], inline(m[6], noLinks));
    else if (m[8] !== undefined) {
      const url = trimUrl(m[8]);
      end = at + url.length;
      node = link(k, url, url);
    } else if (m[9] !== undefined)
      node = (
        <b key={k}>
          <i>{inline(m[9], noLinks)}</i>
        </b>
      );
    else if (m[10] !== undefined || m[11] !== undefined) node = <b key={k}>{inline((m[10] ?? m[11])!, noLinks)}</b>;
    else if (m[12] !== undefined) node = <s key={k}>{inline(m[12], noLinks)}</s>;
    else node = <i key={k}>{inline((m[13] ?? m[14])!, noLinks)}</i>;
    flush(at);
    out.push(typeof node === 'string' ? <Fragment key={k}>{node}</Fragment> : node);
    k++;
    last = end;
  }
  flush(text.length);
  return out;
}

type Align = 'left' | 'center' | 'right' | undefined;
type Item = { task?: boolean; blocks: Block[] };
type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'hr' }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'list'; ordered: boolean; start: number; items: Item[] }
  | { kind: 'table'; align: Align[]; head?: string[]; rows: string[][] };

const FENCE = /^(\s*)(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(\s+#+)?\s*$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;

const indentOf = (line: string) => line.match(/^\s*/)![0].replace(/\t/g, '    ').length;
const dedent = (line: string, n: number) => line.replace(new RegExp(`^ {0,${n}}`), '');
const isTableStart = (lines: string[], i: number) =>
  TABLE_ROW.test(lines[i]) || (lines[i].includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('|'));
const startsBlock = (lines: string[], i: number) =>
  FENCE.test(lines[i]) || HEADING.test(lines[i]) || HR.test(lines[i]) || QUOTE.test(lines[i]) || ITEM.test(lines[i]) || isTableStart(lines, i);

function cells(row: string) {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));
}

function parse(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m: RegExpMatchArray | null;
    if (!line.trim()) {
      i++;
    } else if ((m = line.match(FENCE))) {
      // Bloco de código; sem fechamento (resposta ainda chegando) vai até o fim.
      const pad = m[1].length;
      const close = new RegExp(`^\\s*${m[2][0] === '`' ? '`' : '~'}{${m[2].length},}\\s*$`);
      const body: string[] = [];
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(dedent(lines[i], pad));
      i++;
      out.push({ kind: 'code', text: body.join('\n') });
    } else if ((m = line.match(HEADING))) {
      out.push({ kind: 'h', level: m[1].length, text: m[2] });
      i++;
    } else if (HR.test(line)) {
      out.push({ kind: 'hr' });
      i++;
    } else if (QUOTE.test(line)) {
      const body: string[] = [];
      for (; i < lines.length && (m = lines[i].match(QUOTE)); i++) body.push(m[1]);
      out.push({ kind: 'quote', blocks: parse(body) });
    } else if (isTableStart(lines, i)) {
      const rows: string[][] = [];
      let head: string[] | undefined;
      let align: Align[] = [];
      if (i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('|')) {
        head = cells(lines[i]);
        align = cells(lines[i + 1]).map((c) => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : c.startsWith(':') ? 'left' : undefined));
        i += 2;
      }
      for (; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) if (!TABLE_SEP.test(lines[i])) rows.push(cells(lines[i]));
      out.push({ kind: 'table', align, head, rows });
    } else if ((m = line.match(ITEM))) {
      // Lista: item irmão é um marcador do mesmo tipo sem recuo extra; o que estiver mais recuado pertence ao item.
      const base = indentOf(line);
      const ordered = /\d/.test(m[2]);
      const list: Extract<Block, { kind: 'list' }> = { kind: 'list', ordered, start: ordered ? parseInt(m[2], 10) : 1, items: [] };
      while (i < lines.length && (m = lines[i].match(ITEM)) && indentOf(lines[i]) <= base && /\d/.test(m[2]) === ordered) {
        const content = base + m[2].length + Math.max(1, Math.min(m[3].length, 4));
        let first = m[4];
        let task: boolean | undefined;
        const t = first.match(/^\[([ xX])\]\s+(.*)$/);
        if (t) {
          task = t[1] !== ' ';
          first = t[2];
        }
        const body = [first];
        for (i++; i < lines.length; i++) {
          const l = lines[i];
          if (!l.trim()) {
            const next = lines.slice(i + 1).find((x) => x.trim());
            if (next === undefined || indentOf(next) <= base) break;
            body.push('');
          } else if (indentOf(l) > base) body.push(dedent(l, content));
          else if (body.at(-1) !== '' && !startsBlock(lines, i)) body.push(l.trim()); // continuação preguiçosa do parágrafo
          else break;
        }
        list.items.push({ task, blocks: parse(body) });
        while (i < lines.length && !lines[i].trim() && lines.slice(i).find((x) => x.trim())?.match(ITEM)) i++;
      }
      out.push(list);
    } else {
      const body = [line.trim()];
      for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i++) body.push(lines[i].trim());
      out.push({ kind: 'p', text: body.join('\n') });
    }
  }
  return out;
}

const HEADING_CLASS = ['', 'text-base font-semibold', 'text-[0.95rem] font-semibold', 'font-semibold'];
const cellClass = 'border border-zinc-200 px-2 py-1 align-top [overflow-wrap:anywhere] dark:border-zinc-700';

function render(blocks: Block[], tight = false): ReactNode[] {
  return blocks.map((b, i) => {
    switch (b.kind) {
      case 'h':
        return (
          <p key={i} className={`mt-1 first:mt-0 ${HEADING_CLASS[Math.min(b.level, 3)]}`}>
            {inline(b.text)}
          </p>
        );
      case 'hr':
        return <hr key={i} className="border-zinc-200 dark:border-zinc-700" />;
      case 'code':
        return (
          <pre key={i} className="overflow-x-auto rounded-lg bg-zinc-900 p-3 font-mono text-xs leading-relaxed text-zinc-100 dark:bg-black/50">
            {b.text}
          </pre>
        );
      case 'quote':
        return (
          <blockquote key={i} className="grid gap-1 border-l-2 border-zinc-300 pl-3 text-zinc-600 dark:border-zinc-600 dark:text-zinc-400">
            {render(b.blocks)}
          </blockquote>
        );
      case 'list': {
        const List = b.ordered ? 'ol' : 'ul';
        return (
          <List
            key={i}
            start={b.ordered && b.start !== 1 ? b.start : undefined}
            className={`grid gap-1 pl-5 ${b.ordered ? 'list-decimal' : 'list-disc'} marker:text-zinc-400`}
          >
            {b.items.map((it, j) => (
              <li key={j} className={`[overflow-wrap:anywhere] ${it.task === undefined ? '' : '-ml-5 list-none'}`}>
                <div className="grid gap-1">
                  {it.task === undefined ? (
                    render(it.blocks, true)
                  ) : (
                    <div className="flex items-baseline gap-1.5">
                      <input type="checkbox" checked={it.task} disabled readOnly className="translate-y-px accent-blue-600" />
                      <div className="grid min-w-0 gap-1">{render(it.blocks, true)}</div>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </List>
        );
      }
      case 'table':
        return (
          <div key={i} className="overflow-x-auto">
            <table className="border-collapse text-xs">
              {b.head && (
                <thead className="bg-zinc-900/[0.04] dark:bg-white/5">
                  <tr>
                    {b.head.map((c, j) => (
                      <th key={j} className={`${cellClass} font-semibold`} style={{ textAlign: b.align[j] ?? 'left' }}>
                        {inline(c)}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j}>
                    {(b.head ?? r).map((_, x) => (
                      <td key={x} className={cellClass} style={{ textAlign: b.align[x] }}>
                        {inline(r[x] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      default:
        return tight ? (
          <div key={i} className="whitespace-pre-wrap">
            {inline(b.text)}
          </div>
        ) : (
          <p key={i} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {inline(b.text)}
          </p>
        );
    }
  });
}

// Só a formatação de linha, para textos curtos (rótulos, opções) que não comportam blocos.
export function InlineMarkdown({ text, noLinks = false }: { text: string; noLinks?: boolean }) {
  return <>{inline(text, noLinks)}</>;
}

export function Markdown({ text }: { text: string }) {
  return <div className="grid gap-2">{render(parse(text.replace(/\r\n?/g, '\n').split('\n')))}</div>;
}
