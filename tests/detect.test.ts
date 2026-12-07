import { describe, expect, it } from 'vitest';
import { detectFromSummary, detectWorkout, fmtEffort, lapsLookStructured, segmentStream, type Seg } from '../src/engine/detect';
import { parseIntervalSummary } from '../src/lib/intervals';
import type { Activity } from '../src/engine/types';

// shapes of real intervals.icu activities (FTP 290)
const act = (o: Partial<Activity>): Activity => ({ id: 'x', date: '2026-12-02', name: 'Ride', type: 'Ride', isRide: true, isStrength: false, movingSec: 3600, distanceM: null, tss: 60, intensity: 0.7, normalizedPower: 200, avgHr: null, powerZoneSecs: null, hrZoneSecs: null, source: 'intervals', ftp: 290, ...o }) as Activity;

describe('what was actually done', () => {
  it('formats effort lengths the way a coach writes them', () => {
    expect(fmtEffort(1183)).toBe('20 min');
    expect(fmtEffort(242)).toBe('4 min');
    expect(fmtEffort(22)).toBe('20 s');
    expect(fmtEffort(2.75 * 3600)).toBe('2h45');
  });
  it('tempo 2×20 from the interval summary (warm-up, recoveries and cool-down left out)', () => {
    const a = act({ movingSec: 4493, intensity: 0.73, efforts: parseIntervalSummary(['1x 12m1s 169w', '1x 3m59s 199w', '2x 19m43s 233w', '1x 5m 175w', '1x 5m 139w', '1x 15m48s 177w', '1x 10m 183w', '1x 3m43s 137w']) });
    const d = detectFromSummary(a, null);
    expect(d.name).toBe('2×20 min Tempo');
    expect(d.sets[0]).toMatchObject({ reps: 2, watts: 233, pct: 80 });
  });
  it('an endurance ride with a couple of short efforts stays an endurance ride', () => {
    const a = act({ movingSec: 9971, intensity: 0.74, efforts: parseIntervalSummary(['1x 3m6s 225w', '1x 22s 735w', '1x 81s 343w']) });
    expect(detectFromSummary(a, null).name).toBe('2h46 Endurance + 2 efforts');
    const b = act({ movingSec: 5321, intensity: 0.62, efforts: parseIntervalSummary(['1x 5m1s 163w', '1x 1h20m 180w', '1x 3m40s 142w']) });
    expect(detectFromSummary(b, null).name).toBe('1h29 Endurance');
  });
  it('real laps are used when they are structured; auto-laps are not', () => {
    const laps: Seg[] = [
      { secs: 721, watts: 169 }, { secs: 180, watts: 199 }, { secs: 1200, watts: 234, variability: 0.02 }, { secs: 300, watts: 175 },
      { secs: 1165, watts: 232, variability: 0.022 }, { secs: 300, watts: 139 }, { secs: 900, watts: 177 }, { secs: 600, watts: 183 }, { secs: 223, watts: 137 },
    ];
    expect(lapsLookStructured(laps, 290)).toBe(true);
    const d = detectWorkout(act({ movingSec: 4493 }), null, laps, null);
    expect(d.source).toBe('laps');
    expect(d.name).toBe('2×20 min Tempo');
    const auto: Seg[] = Array.from({ length: 10 }, (_, i) => ({ secs: 600 + (i % 2) * 20, watts: 190 + (i % 3) * 5 }));
    expect(lapsLookStructured(auto, 290)).toBe(false);
  });
  it('detects 5×4 min VO2max from the power stream when there are no laps', () => {
    const w: number[] = [];
    const push = (secs: number, watts: number) => { for (let i = 0; i < secs; i++) w.push(watts + ((i * 7) % 11) - 5); };
    push(900, 170);
    for (let r = 0; r < 5; r++) { push(240, 330); push(180, 140); }
    push(600, 150);
    const segs = segmentStream(w, 290);
    const d = detectWorkout(act({ movingSec: w.length, intensity: 0.8 }), null, [{ secs: w.length, watts: 200 }], w);
    expect(d.source).toBe('stream');
    expect(d.name).toBe('5×4 min VO2max');
    expect(segs.length).toBeGreaterThan(5);
  });
  it('a race / hard group ride is called that, not a list of intervals', () => {
    const efforts = parseIntervalSummary(['1x 2m10s 340w', '1x 45s 450w', '1x 6m 300w', '1x 1m20s 380w', '1x 3m 330w', '1x 30s 520w']);
    expect(detectFromSummary(act({ movingSec: 5400, intensity: 0.9, vi: 1.25, efforts }), null).kind).toBe('variable');
  });
  it('no power: duration and sport', () => {
    expect(detectFromSummary(act({ type: 'Run', isRide: false, movingSec: 2700, normalizedPower: null }), null).name).toBe('45 min Run');
  });
});

describe('fallbacks and manual load', () => {
  it('team-data rides with only totals get a plain name', async () => {
    const { detectFromSummary } = await import('../src/engine/detect');
    const d = detectFromSummary({ id: 't0', date: '2026-12-01', name: 'Ride', type: 'Ride', isRide: true, isStrength: false, movingSec: 5400, distanceM: null, tss: 80, intensity: null, normalizedPower: 220, avgHr: null, powerZoneSecs: null, hrZoneSecs: null, source: 'intervals' } as never, 290);
    expect(d.kind).toBe('other');
    expect(d.name).toBe('1h30 Ride');
  });
  it('estimates load from the text when it matches the duration, else from RPE', async () => {
    const { estimateLoad } = await import('../src/components/LogWorkout');
    const fromRpe = estimateLoad(60, 5, '', 290);
    expect(fromRpe.tss).toBe(53);
    const fromText = estimateLoad(70, 5, '15 min warm up, 3x10 min z4 with 5 min rest, 10 min cool down', 290);
    expect(fromText.how).toMatch(/from/);
    expect(fromText.tss).toBeGreaterThan(fromRpe.tss);
    // text far off the duration → RPE
    expect(estimateLoad(180, 5, '3x10 min z4', 290).how).toMatch(/RPE/);
  });
});
