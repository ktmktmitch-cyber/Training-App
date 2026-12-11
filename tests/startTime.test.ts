import { describe, expect, it } from 'vitest';
import { dayToIcuEvents } from '../src/engine/icuExport';
import { demoData } from '../src/lib/demo';
import type { PlannedDay } from '../src/engine/types';

describe('ride start time', () => {
  const ride = { templateId: 'endurance', name: 'Endurance', category: 'endurance', intensity: 'easy', durationMin: 60, tss: 45, ifactor: 0.65, blocks: [], purpose: 'Easy', why: [], fueling: '', key: false };
  const day = { date: '2026-12-19', status: 'available', ride, strength: { phase: 'MS', title: 'Max Strength A', durationMin: 40, focus: '', exercises: [] } } as unknown as PlannedDay;
  const prof = demoData('2026-12-11').profile;
  it('sends the ride at the time you picked; the rest of the day stays all-day', () => {
    const evs = dayToIcuEvents(day, prof, 'power', '17:30');
    expect(evs.find((e) => e.external_id.endsWith('-ride'))?.start_date_local).toBe('2026-12-19T17:30:00');
    expect(evs.find((e) => e.external_id.endsWith('-strength'))?.start_date_local).toBe('2026-12-19T00:00:00');
  });
  it('stays all-day without a time', () => {
    expect(dayToIcuEvents(day, prof, 'power').find((e) => e.external_id.endsWith('-ride'))?.start_date_local).toBe('2026-12-19T00:00:00');
  });
});
