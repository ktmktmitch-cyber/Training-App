import { describe, expect, it } from 'vitest';
import { buildMacroPlan, resolveStructure } from '../src/engine/periodization';
import { defaultGoal } from '../src/lib/defaults';
import type { GoalSettings, Wellness } from '../src/engine/types';

const asOf = '2026-12-28';
const goal = (g: Partial<GoalSettings>): GoalSettings => ({ ...defaultGoal(asOf), eventDate: '2027-04-18', eventName: 'Crit', eventType: 'crit', ...g }) as GoalSettings;

describe('Auto periodization and loading', () => {
  it('is the default for new accounts', () => {
    expect(defaultGoal(asOf).model).toBe('auto');
    expect(defaultGoal(asOf).loadPattern).toBe('auto');
  });
  it('picks traditional + 3:1 for a typical rider', () => {
    const s = resolveStructure(goal({ typicalWeeklyHours: 8 }), { asOf });
    expect(s).toMatchObject({ model: 'linear', loadPattern: '3:1', hrvFlex: false, autoModel: true, autoLoad: true });
  });
  it('picks block at 10+ hours, reverse for a long event on few hours', () => {
    expect(resolveStructure(goal({ typicalWeeklyHours: 12 }), { asOf }).model).toBe('block');
    expect(resolveStructure(goal({ typicalWeeklyHours: 6, eventType: 'gran_fondo', eventDurationHours: 5 }), { asOf }).model).toBe('reverse');
  });
  it('uses 2:1 for masters, 4:1 on low hours', () => {
    expect(resolveStructure(goal({ typicalWeeklyHours: 8 }), { asOf, birthYear: 1975 }).loadPattern).toBe('2:1');
    expect(resolveStructure(goal({ typicalWeeklyHours: 5 }), { asOf }).loadPattern).toBe('4:1');
  });
  it('turns on HRV guidance when HRV is recorded most nights', () => {
    const wellness = Array.from({ length: 28 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, hrv: 60 }) as unknown as Wellness);
    expect(resolveStructure(goal({}), { asOf, wellness }).hrvFlex).toBe(true);
  });
  it('keeps an explicit choice', () => {
    const s = resolveStructure(goal({ model: 'reverse', loadPattern: '2:1', typicalWeeklyHours: 12 }), { asOf });
    expect(s).toMatchObject({ model: 'reverse', loadPattern: '2:1', autoModel: false, autoLoad: false, why: [] });
  });
  it('the macro plan uses what Auto picked', () => {
    const m = buildMacroPlan(goal({ typicalWeeklyHours: 12 }), [], asOf);
    expect(m.structure?.model).toBe('block');
    expect(m.weeks.some((w) => w.phase === 'accumulation')).toBe(true);
  });
});
