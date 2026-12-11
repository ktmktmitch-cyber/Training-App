import { describe, expect, it } from 'vitest';
import { computeCompliance } from '../src/engine/compliance';
import type { Activity } from '../src/engine/types';

const D = '2026-12-10';
const ride: Activity = { id: 'a1', date: D, type: 'Ride', name: 'Endurance', movingSec: 3840, tss: 83 } as Activity;

describe('past days show the workout you picked', () => {
  it('uses the app’s record over a stale copy of its own calendar workout', () => {
    const ev = { id: 'e1', date: D, category: 'WORKOUT' as const, type: 'Ride', name: 'Endurance', plannedSec: 6300, plannedTss: 70, externalId: `trainingapp-${D}-ride` };
    const snap = { date: D, name: 'Sweet Spot with Surges 3×13', templateId: 'ss_bursts', durationMin: 74, tss: 80, key: true };
    const [c] = computeCompliance([D], '2026-12-11', [ev], [ride], { [D]: snap });
    expect(c.planned?.name).toBe('Sweet Spot with Surges 3×13');
    expect(c.planned?.key).toBe(true);
  });
  it('keeps a coach’s calendar workout as the plan', () => {
    const ev = { id: 'e2', date: D, category: 'WORKOUT' as const, type: 'Ride', name: '6×4 min Z5', plannedSec: 4200, plannedTss: 90, externalId: `tacoach-${D}-ride` };
    const snap = { date: D, name: 'Sweet Spot with Surges 3×13', templateId: 'ss_bursts', durationMin: 74, tss: 80, key: true };
    const [c] = computeCompliance([D], '2026-12-11', [ev], [ride], { [D]: snap });
    expect(c.planned?.name).toBe('6×4 min Z5');
  });
});
