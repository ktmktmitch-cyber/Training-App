import { describe, expect, it, vi } from 'vitest';

const pushed: string[][] = [];
vi.mock('../src/lib/intervals', () => ({
  fetchEvents: vi.fn(async (_c: unknown, from: string) =>
    from === '2099-12-31'
      ? [{ externalId: 'trainingapp-settings' }, { externalId: 'someone-else' }]
      : [{ externalId: 'trainingapp-2026-12-30-ride' }, { externalId: 'trainingapp-2026-12-30-strength' }, { externalId: 'tacoach-2026-12-31-x' }, { externalId: 'trainingapp-team-i1' }, { externalId: null }],
  ),
  pushEvents: vi.fn(async (_c: unknown, _e: unknown[], ids: string[]) => {
    pushed.push(ids);
    return 0;
  }),
}));

import { removeIcuData } from '../src/pages/PrivacyPage';

describe('Remove my app data', () => {
  it('deletes only what the app itself put in intervals.icu', async () => {
    const n = await removeIcuData({ base: 'x', apiKey: 'k', athleteId: 'i1' });
    expect(n).toBe(3);
    expect(pushed[0].sort()).toEqual(['trainingapp-2026-12-30-ride', 'trainingapp-2026-12-30-strength', 'trainingapp-settings']);
  });
});
