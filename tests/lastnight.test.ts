import { describe, expect, it } from 'vitest';
import { lastNightVsWeek } from '../src/components/ReadinessCard';

const r = (hrvToday: number | null, hrv7: number | null, rhrToday: number | null, rhr7: number | null) =>
  ({ hrv: { today: hrvToday, avg7: hrv7 }, rhr: { today: rhrToday, avg7: rhr7 } }) as never;

describe('last night vs the 7-day average', () => {
  it('higher HRV and lower resting HR are better', () => {
    const x = lastNightVsWeek(r(66, 60, 46, 49));
    expect(x.hrv?.verdict).toBe('better');
    expect(x.rhr?.verdict).toBe('better');
  });
  it('lower HRV and higher resting HR are worse', () => {
    const x = lastNightVsWeek(r(52, 60, 53, 49));
    expect(x.hrv?.verdict).toBe('worse');
    expect(x.rhr?.verdict).toBe('worse');
  });
  it('small differences are about the same; missing data shows nothing', () => {
    const x = lastNightVsWeek(r(61, 60, 50, 49));
    expect(x.hrv?.verdict).toBe('same');
    expect(x.rhr?.verdict).toBe('same');
    expect(lastNightVsWeek(r(null, 60, null, 49))).toEqual({ hrv: null, rhr: null });
  });
});
