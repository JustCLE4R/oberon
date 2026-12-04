import { describe, expect, it } from 'vitest';
import { orderAutocompleteChoices } from '../../src/core/autocomplete-order.js';

describe('orderAutocompleteChoices', () => {
  it('orders down -> degraded -> up -> unknown, then alphabetically, and filters by query', () => {
    const items = [
      { id: 'portfolio', label: 'Portfolio', state: 'up' as const },
      { id: 'atlas', label: 'Atlas', state: 'unknown' as const },
      { id: 'rhea', label: 'Rhea', state: 'down' as const },
      { id: 'charon', label: 'Charon', state: 'degraded' as const },
      { id: 'alpha', label: 'Alpha', state: 'down' as const },
    ];

    const all = orderAutocompleteChoices(items, '');
    expect(all.map((c) => c.value)).toEqual(['alpha', 'rhea', 'charon', 'portfolio', 'atlas']);
    expect(all[0]?.name).toMatch(/^🔴 /);
    expect(all[2]?.name).toMatch(/^🟡 /);
    expect(all[3]?.name).toMatch(/^🟢 /);

    const filtered = orderAutocompleteChoices(items, 'rh');
    expect(filtered.map((c) => c.value)).toEqual(['rhea']);
  });
});
