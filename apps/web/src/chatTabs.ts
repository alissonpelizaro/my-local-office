// Abas de conversa de cada funcionário: só regras, sem React nem store.
import type { ChatTarget } from './types';

// `id` é estável enquanto a aba vive: uma conversa nova vira thread ao enviar sem remontar a tela (nem perder o foco).
// `seen` é o fim do último turno já visto; um fim mais recente marca a aba como não lida.
export type ChatTab = { id: number; target: ChatTarget; title: string; seen: string };
export type Chats = { active: number; tabs: ChatTab[] };

export const chatKey = (t: ChatTarget) => (t.kind === 'thread' ? `thread:${t.id}` : t.kind === 'native' ? `native:${t.sessionId}` : 'new');
export const activeTab = (c: Chats | undefined) => c?.tabs.find((t) => t.id === c.active);

const withTab = (c: Chats | undefined, target: ChatTarget, title: string): Chats => {
  const tabs = c?.tabs ?? [];
  const id = Math.max(0, ...tabs.map((t) => t.id)) + 1;
  return { active: id, tabs: [...tabs, { id, target, title, seen: '' }] };
};

// Conversa já aberta: vai para a aba dela em vez de repetir.
export function openTab(c: Chats | undefined, target: ChatTarget, title = ''): Chats {
  const open = c?.tabs.find((t) => chatKey(t.target) === chatKey(target));
  return c && open ? { ...c, active: open.id } : withTab(c, target, title);
}

// Fechar a ativa passa para a vizinha da direita (ou a última); fechar a única deixa uma conversa nova.
export function closeTab(c: Chats, id: number): Chats {
  const i = c.tabs.findIndex((t) => t.id === id);
  if (i < 0) return c;
  const tabs = c.tabs.filter((t) => t.id !== id);
  // Id novo: reaproveitar o da fechada manteria a tela dela montada.
  if (!tabs.length) return { active: id + 1, tabs: [{ id: id + 1, target: { kind: 'new' }, title: '', seen: '' }] };
  return { active: c.active === id ? tabs[Math.min(i, tabs.length - 1)].id : c.active, tabs };
}

// O primeiro envio criou a conversa: a aba de origem passa a apontar para ela, mesmo que você já esteja em outra.
export function startTab(c: Chats | undefined, from: ChatTarget, target: ChatTarget, title: string): Chats {
  const origin = c?.tabs.find((t) => chatKey(t.target) === chatKey(from));
  if (!c || !origin) return openTab(c, target, title);
  return { ...c, tabs: c.tabs.map((t) => (t === origin ? { ...t, target, title } : t)) };
}

export const patchTab = (c: Chats, id: number, patch: Partial<Pick<ChatTab, 'title' | 'seen'>>): Chats => ({ ...c, tabs: c.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) });

const isTarget = (t: any): t is ChatTarget =>
  t?.kind === 'new' || (t?.kind === 'thread' && Number.isInteger(t.id)) || (t?.kind === 'native' && typeof t.sessionId === 'string' && typeof t.title === 'string');

// O que veio do localStorage pode ser de outra versão ou estar corrompido: aproveita só o que é válido.
export function parseChats(json: string | null): Record<number, Chats> {
  try {
    const out: Record<number, Chats> = {};
    for (const [employee, c] of Object.entries<any>(JSON.parse(json ?? '{}'))) {
      const tabs: ChatTab[] = (Array.isArray(c?.tabs) ? c.tabs : [])
        .filter((t: any) => Number.isInteger(t?.id) && isTarget(t.target))
        .map((t: any) => ({ id: t.id, target: t.target, title: String(t.title ?? ''), seen: String(t.seen ?? '') }));
      if (tabs.length) out[Number(employee)] = { active: tabs.some((t) => t.id === c.active) ? c.active : tabs[0].id, tabs };
    }
    return out;
  } catch {
    return {};
  }
}
