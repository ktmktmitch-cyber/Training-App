import { describe, expect, it } from 'vitest';
import { analyzeAthlete } from '../src/lib/analysis';
import { demoData } from '../src/lib/demo';

describe('Progress analysis for any athlete', () => {
  it('runs the full analysis from an athlete’s data', () => {
    const d = demoData('2026-12-11');
    const v = analyzeAthlete({ asOf: '2026-12-11', activities: d.activities, wellness: d.wellness, profile: d.profile, powerCurves: d.powerCurves ?? [], events: d.events });
    expect(v.status.label).toBeTruthy();
    expect(v.trends.weekly.length).toBeGreaterThan(0);
    expect(v.performance.bestEfforts.length).toBeGreaterThan(0);
    expect(v.upcoming).toHaveLength(7);
  });
});
