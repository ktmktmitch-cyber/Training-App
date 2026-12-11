import { describe, expect, it } from 'vitest';
import { dayToIcuEvents } from '../src/engine/icuExport';
import { timeFromText } from '../src/engine/teamEvents';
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

describe('strength start time and team ride times', () => {
  const ride = { templateId: 'endurance', name: 'Endurance', category: 'endurance', intensity: 'easy', durationMin: 60, tss: 45, ifactor: 0.65, blocks: [], purpose: 'Easy', why: [], fueling: '', key: false };
  const day = { date: '2026-12-19', status: 'available', ride, strength: { phase: 'MS', title: 'Max Strength A', durationMin: 40, focus: '', exercises: [] } } as unknown as PlannedDay;
  const prof = demoData('2026-12-11').profile;
  it('sends the lift at its own time', () => {
    const evs = dayToIcuEvents(day, prof, 'power', '17:30', '07:15');
    expect(evs.find((e) => e.external_id.endsWith('-strength'))?.start_date_local).toBe('2026-12-19T07:15:00');
    expect(evs.find((e) => e.external_id.endsWith('-ride'))?.start_date_local).toBe('2026-12-19T17:30:00');
  });
  it('reads a team event’s time back from a midnight note', () => {
    expect(timeFromText('Team ride · starts 9:30 AM')).toBe('09:30');
    expect(timeFromText('Team meeting · starts 7:05 PM')).toBe('19:05');
    expect(timeFromText('Team ride · starts 12:00 PM')).toBe('12:00');
    expect(timeFromText('Team ride · starts 12:15 AM')).toBe('00:15');
    expect(timeFromText('no time here')).toBeNull();
  });
});
