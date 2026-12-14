import { describe, expect, it } from 'vitest';
import { buildChatContext, CHAT_INSTRUCTIONS } from '../src/lib/chatContext';
import { defaultGoal } from '../src/lib/defaults';
import type { Readiness, WeekPlan } from '../src/engine/types';

const readiness = {
  status: 'green', score: 82, flags: [{ id: 'x', level: 'warn', title: 'Short sleep', detail: '6 h last night.' }],
  hrv: { today: 55, avg7: 38, baseline: 36, low: 31, high: 41, cv7: 5, trend: 'up', status: 'high' },
  rhr: { today: 50, avg7: 52, baseline: 54, sd: 2 }, tsb: -17, ctl: 53, atl: 70, rampRate: 4.2, sleepAvg3h: 7.1,
  volumeModifier: 1, maxKeySessionsDelta: 0, firstDayEasy: false, easyDays: 0, summary: 'Train as planned.',
} as unknown as Readiness;
const plan = {
  days: [
    { date: '2026-12-14', dow: 1, ride: { name: 'Sweet Spot 3×15', durationMin: 75, tss: 70, key: true, why: ['Quality session 1 of 2.'] }, strength: null, notes: [] },
    { date: '2026-12-15', dow: 2, ride: null, strength: null, notes: [] },
  ],
  summary: ['Base week.'], warnings: [], macroWeek: null,
} as unknown as WeekPlan;

describe('chat context', () => {
  const text = buildChatContext({
    asOf: '2026-12-14', name: 'Sam', coach: true, goal: { ...defaultGoal('2026-12-14'), eventName: 'Little 500', eventDate: '2027-04-24' },
    profile: null, ftp: 280, readiness, status: null, plan, nextPlan: null, events: [], performance: null, power: null, lastRest: null,
    activities: [{ id: '1', date: '2026-12-12', name: 'Long ride', type: 'Ride', isRide: true, isStrength: false, movingSec: 10800, tss: 168, intensity: 0.7, normalizedPower: 220, avgHr: 140, powerZoneSecs: null, hrZoneSecs: null, source: 'intervals' }],
  });
  it('carries the numbers the rider will ask about', () => {
    expect(text).toContain('Little 500 on Apr 24');
    expect(text).toContain('Fitness (CTL) 53, fatigue (ATL) 70, form (TSB) -17');
    expect(text).toContain('last night 55 ms');
    expect(text).toContain('Dec 14: Sweet Spot 3×15 (1h15, ~70 TSS, quality session)');
    expect(text).toContain('Dec 15: Rest day');
    expect(text).toContain('Dec 12: Long ride [Ride] — 3h, 168 TSS, IF 0.70, NP 220 W');
    expect(text).toContain('Readiness note (warn): Short sleep');
  });
  it('keeps the instructions free of anything that changes, so they cache', () => {
    expect(CHAT_INSTRUCTIONS).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});
