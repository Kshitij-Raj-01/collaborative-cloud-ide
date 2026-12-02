export type EditorAction = { id: string; label: string; keywords: string; shortcut?: string; enabled: boolean; disabledReason?: string; run: () => void };
const folded = (value: string) => value.normalize('NFC').toLowerCase();
// Filtering/ranking is read-only: finding a command must never execute it.
export function paletteActions(actions: EditorAction[], query: string): EditorAction[] {
  const needle = folded(query.trim());
  return actions.map((action, order) => {
    const label = folded(action.label);
    const rank = !needle ? 0 : label === needle ? 0 : label.startsWith(needle) ? 1 : label.includes(needle) ? 2 : folded(action.keywords).includes(needle) ? 3 : -1;
    return { action, order, rank };
  }).filter(item => item.rank >= 0).sort((a, b) => a.rank - b.rank || a.order - b.order).map(item => item.action);
}
