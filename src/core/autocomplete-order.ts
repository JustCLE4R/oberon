export type HealthState = 'down' | 'degraded' | 'up' | 'unknown';

export interface AutocompleteItem {
  id: string;
  label: string;
  state: HealthState;
}

export interface AutocompleteChoice {
  name: string;
  value: string;
}

const STATE_PRIORITY: Record<HealthState, number> = {
  down: 0,
  degraded: 1,
  up: 2,
  unknown: 3,
};

const STATE_PREFIX: Record<HealthState, string> = {
  down: '🔴 ',
  degraded: '🟡 ',
  up: '🟢 ',
  unknown: '⚪ ',
};

export function orderAutocompleteChoices(
  items: AutocompleteItem[],
  query: string,
  limit: number = 25,
): AutocompleteChoice[] {
  const normalizedQuery = query.trim().toLowerCase();

  const filtered = normalizedQuery
    ? items.filter(
        (item) =>
          item.id.toLowerCase().includes(normalizedQuery) ||
          item.label.toLowerCase().includes(normalizedQuery),
      )
    : [...items];

  filtered.sort((a, b) => {
    const prioDiff = STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state];
    if (prioDiff !== 0) return prioDiff;
    return a.label.localeCompare(b.label, 'en', { sensitivity: 'base' });
  });

  return filtered.slice(0, limit).map((item) => {
    const rawName = `${STATE_PREFIX[item.state]}${item.label}`;
    return {
      name: rawName.length > 100 ? rawName.slice(0, 97) + '...' : rawName,
      value: item.id,
    };
  });
}
