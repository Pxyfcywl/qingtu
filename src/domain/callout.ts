export type CalloutKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export const CALLOUT_ORDER: CalloutKind[] = ['note', 'tip', 'important', 'warning', 'caution'];

export const CALLOUT_META: Record<CalloutKind, { label: string; tag: string }> = {
  note: { label: '笔记', tag: 'NOTE' },
  tip: { label: '技巧', tag: 'TIP' },
  important: { label: '重点', tag: 'IMPORTANT' },
  warning: { label: '注意', tag: 'WARNING' },
  caution: { label: '警告', tag: 'CAUTION' },
};

export function normalizeCalloutKind(raw: string): CalloutKind | null {
  const upper = raw.trim().toUpperCase();
  if (upper === 'NOTE' || upper === 'INFO' || upper === 'ABSTRACT' || upper === 'SUMMARY') return 'note';
  if (upper === 'TIP' || upper === 'HINT' || upper === 'SUCCESS' || upper === 'CHECK') return 'tip';
  if (upper === 'IMPORTANT' || upper === 'QUESTION' || upper === 'HELP' || upper === 'FAQ') return 'important';
  if (upper === 'WARNING' || upper === 'ATTENTION') return 'warning';
  if (upper === 'CAUTION' || upper === 'DANGER' || upper === 'ERROR' || upper === 'BUG' || upper === 'FAILURE') return 'caution';
  return null;
}
