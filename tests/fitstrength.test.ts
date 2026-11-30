import { describe, expect, it } from 'vitest';
import { Encoder, Profile } from '@garmin/fitsdk';
import { liftsFromFit } from '../src/lib/fitStrength';

function strengthFit(): Uint8Array {
  const e = new Encoder();
  const t0 = new Date('2026-11-28T17:00:00Z');
  e.onMesg(Profile.MesgNum.FILE_ID, { type: 'activity', manufacturer: 'garmin', product: 0, timeCreated: t0, serialNumber: 1 } as any);
  const set = (min: number, cat: string, sub: number, reps: number | null, kg: number | null, type = 'active') =>
    e.onMesg(Profile.MesgNum.SET, { timestamp: new Date(t0.getTime() + min * 60000), startTime: new Date(t0.getTime() + min * 60000), duration: 40, repetitions: reps ?? undefined, weight: kg ?? undefined, setType: type, category: [cat], categorySubtype: [sub] } as any);
  set(0, 'squat', 2, 8, 60); // warm-up-ish
  set(2, 'squat', 2, 5, 100);
  set(3, 'squat', 2, null, null, 'rest');
  set(5, 'squat', 2, 5, 100);
  set(8, 'deadlift', 0, 5, 140);
  set(11, 'deadlift', 0, 5, 140);
  return e.close();
}

describe('Garmin strength sets from the FIT file', () => {
  it('reads exercises, reps and weights (rest sets ignored)', async () => {
    const l = (await liftsFromFit(strengthFit()))!;
    expect(l.exercises.map((x) => x.title)).toEqual([expect.stringMatching(/Squat/), 'Barbell Deadlift']);
    expect(l.exercises[0].sets).toBe(3);
    expect(l.exercises[1].top).toEqual({ kg: 140, reps: 5 });
    expect(l.volumeKg).toBe(60 * 8 + 100 * 5 * 2 + 140 * 5 * 2);
  });
  it('returns null for a file without sets', async () => {
    const e = new Encoder();
    e.onMesg(Profile.MesgNum.FILE_ID, { type: 'activity', manufacturer: 'garmin', product: 0, timeCreated: new Date(), serialNumber: 1 } as any);
    expect(await liftsFromFit(e.close())).toBeNull();
  });
});

import { mobilityDescription, strengthDescription } from '../src/engine/icuExport';
import { buildStrengthSession } from '../src/engine/strength';
describe('watch-friendly descriptions', () => {
  it('strength: numbered exercise list comes first', () => {
    const d = strengthDescription(buildStrengthSession('MS', 'barbell', 'intermediate', 0));
    const lines = d.split('\n');
    expect(lines[0]).toMatch(/^1\. Back Squat — 4×4-6 · RPE 8/);
    expect(lines[1]).toMatch(/^2\. /);
  });
  it('mobility: stretches and holds first, how-tos after', () => {
    const d = mobilityDescription({ title: 'After your ride', note: 'n', moves: [{ name: 'Pigeon stretch', dose: '45 s / side', how: 'Front shin across the mat.' }] });
    expect(d.split('\n')[0]).toBe('1. Pigeon stretch — 45 s/side');
    expect(d).toContain('• Pigeon stretch: Front shin across the mat.');
  });
});
