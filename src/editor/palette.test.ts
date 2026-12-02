import { expect, it, vi } from 'vitest';
import { paletteActions, type EditorAction } from './palette';
const action = (id: string, label: string, keywords = '', enabled = true): EditorAction => ({ id, label, keywords, enabled, run: vi.fn() });
it('ranks exact labels, prefixes, contained labels then keyword matches without executing', () => {
  const actions = [action('keywords', 'History', 'undo redo'), action('contains', 'Local undo'), action('prefix', 'Undo changes'), action('exact', 'Undo')]; expect(paletteActions(actions, 'UNDO').map(item => item.id)).toEqual(['exact', 'prefix', 'contains', 'keywords']); for (const item of actions) expect(item.run).not.toHaveBeenCalled();
});
it('preserves registry order for ties and blank queries without mutating inputs', () => { const actions = [action('a', 'Go to line'), action('b', 'Go to file')]; expect(paletteActions(actions, '  ').map(item => item.id)).toEqual(['a', 'b']); expect(paletteActions(actions, 'go').map(item => item.id)).toEqual(['a', 'b']); expect(actions.map(item => item.id)).toEqual(['a', 'b']); });
it('matches literal normalized text and retains disabled actions for explanation', () => { const actions = [action('disabled', 'Café [draft]', '', false), action('other', 'Other')]; expect(paletteActions(actions, 'cafe\u0301 [draft]')[0]).toBe(actions[0]); expect(paletteActions(actions, '.*')).toEqual([]); expect(paletteActions([], '')).toEqual([]); });
