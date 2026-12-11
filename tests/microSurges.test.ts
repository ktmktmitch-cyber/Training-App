import { describe, expect, it } from 'vitest';
import { detectFromSummary, detectWorkout, type Seg } from '../src/engine/detect';
import type { Activity } from '../src/engine/types';

const FTP = 289;
const ride = { isRide: true, ftp: FTP, movingSec: 3840, intensity: 0.83, vi: 1.1, type: 'Ride', normalizedPower: 244 } as unknown as Activity;
const block = (n: number, base: number, kick: number): Seg[] => Array.from({ length: n }, (_, i) => [{ secs: 50, watts: base + (i % 3) * 6 }, { secs: 10, watts: kick - (i % 4) * 25 }]).flat();

describe('micro-surge rides', () => {
  it('names laps of 50 s sweet spot + 10 s kicks as sweet spot with surges, not sprints', () => {
    const laps: Seg[] = [{ secs: 720, watts: 181 }, { secs: 180, watts: 213 }, ...block(13, 245, 410), { secs: 300, watts: 145 }, ...block(13, 240, 400), { secs: 300, watts: 150 }, ...block(13, 232, 390), { secs: 170, watts: 150 }];
    const d = detectWorkout(ride, FTP, laps, null);
    expect(d.name).toMatch(/^3×13 min Sweet spot \+ surges$/);
    expect(d.name).not.toMatch(/sprint/);
  });
  it('recognises them from the interval summary too', () => {
    const d = detectFromSummary({ ...ride, efforts: [{ reps: 36, secs: 50, watts: 243 }, { reps: 36, secs: 10, watts: 385 }] } as Activity, FTP);
    expect(d.name).toBe('36 min Sweet spot + surges');
  });
});
