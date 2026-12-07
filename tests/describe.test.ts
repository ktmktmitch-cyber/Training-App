import { describe, expect, it } from 'vitest';
import { describeWorkout, parseDuration, parseTarget } from '../src/engine/describe';
import { totalSeconds } from '../src/engine/workouts';

const FTP = 300;
const work = (d: ReturnType<typeof describeWorkout>) => d.blocks.filter((b) => b.steps.some((s) => (s.low + s.high) / 2 >= 85));
/** every step in order, reps expanded: "240@110" … */
const flat = (d: ReturnType<typeof describeWorkout>) => d.blocks.flatMap((b) => Array.from({ length: b.reps }, () => b.steps.map((s) => `${s.durationSec}@${s.low}`)).flat());
const count = (d: ReturnType<typeof describeWorkout>, step: string) => flat(d).filter((x) => x === step).length;

describe('parseDuration', () => {
  it('reads common duration styles', () => {
    expect(parseDuration('10 min')).toBe(600);
    expect(parseDuration('90s')).toBe(90);
    expect(parseDuration('1h30')).toBe(5400);
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration("2'")).toBe(120);
    expect(parseDuration('1.5 h')).toBe(5400);
    expect(parseDuration('10m')).toBe(600);
    expect(parseDuration('fast')).toBeNull();
  });
});

describe('parseTarget', () => {
  it('reads percent, watts, zones and words', () => {
    expect(parseTarget('at 110%', FTP)).toMatchObject({ low: 110, high: 110 });
    expect(parseTarget('50-75%', FTP)).toMatchObject({ low: 50, high: 75 });
    expect(parseTarget('@ 300-330w', FTP)).toMatchObject({ low: 100, high: 110 });
    expect(parseTarget('zone 2', FTP)).toMatchObject({ low: 62, high: 72 });
    expect(parseTarget('sweet spot', FTP)).toMatchObject({ low: 88, high: 93 });
    expect(parseTarget('vo2', FTP)?.low).toBeGreaterThan(105);
  });
});

describe('describeWorkout', () => {
  it('warm-up, repeats with rest, cool-down', () => {
    const d = describeWorkout('15 min warm up, 5x4min at 110% with 3 min rest, 10 min cool down', FTP);
    // 5 efforts with 3 min between them; the last goes straight into the cool-down
    expect(flat(d)).toEqual(['900@50', ...Array(4).fill(['240@110', '180@50']).flat(), '240@110', '600@45']);
    expect(d.skipped).toEqual([]);
    expect(d.name).toMatch(/5×4 min/);
  });

  it('sweet spot with recovery written separately, adds warm-up and cool-down', () => {
    const d = describeWorkout('3x15 sweet spot, 5 min easy between', FTP);
    expect(count(d, '900@88')).toBe(3);
    expect(work(d)[0].steps[0]).toMatchObject({ durationSec: 900, low: 88, high: 93 });
    expect(d.blocks[0].name).toBe('Warmup');
    expect(d.blocks[d.blocks.length - 1].name).toBe('Cooldown');
  });

  it('puts sprints inside a zone 2 ride and keeps the total', () => {
    const d = describeWorkout('90 min zone 2 with 6x10s sprints', FTP);
    expect(totalSeconds(d.blocks)).toBeGreaterThan(85 * 60);
    expect(totalSeconds(d.blocks)).toBeLessThan(95 * 60);
    const sprint = d.blocks.find((b) => b.reps === 6)!;
    expect(sprint.steps[0]).toMatchObject({ durationSec: 10 });
    expect(sprint.steps[0].low).toBeGreaterThanOrEqual(150);
    // steady before and after the sprints, no extra warm-up block for short sprints
    expect(d.blocks.indexOf(sprint)).toBeGreaterThan(0);
    expect(d.blocks.indexOf(sprint)).toBeLessThan(d.blocks.length - 1);
    expect(d.blocks.some((b) => b.name === 'Warmup')).toBe(false);
  });

  it('sets of 30/30s', () => {
    const d = describeWorkout('3 sets of 10 x 30/30 at 120%', FTP);
    expect(count(d, '30@120')).toBe(30);
    expect(work(d)[0].steps[0]).toMatchObject({ durationSec: 30, low: 120 });
    expect(work(d)[0].steps[1].durationSec).toBe(30);
    expect(d.blocks.some((b) => b.name === 'Between sets')).toBe(true);
  });

  it('2x20 threshold with nothing else assumes recovery and warm-up', () => {
    const d = describeWorkout('2x20 threshold', FTP);
    const ws = work(d);
    expect(count(d, '1200@95')).toBe(2);
    expect(ws[0].steps[0]).toMatchObject({ durationSec: 1200, low: 95, high: 100 });
    expect(d.assumed.join(' ')).toMatch(/easy between/);
    expect(d.assumed.join(' ')).toMatch(/warm-up/);
  });

  it('watts targets', () => {
    const d = describeWorkout('4x8 min @ 300-320w', FTP);
    expect(work(d)[0].steps[0]).toMatchObject({ durationSec: 480, low: 100, high: 107 });
  });

  it('over-unders', () => {
    const d = describeWorkout('3x12min over-unders', FTP);
    const ou = d.blocks.filter((b) => /Over-under/.test(b.name ?? ''));
    expect(ou).toHaveLength(3);
    expect(ou[0].reps).toBe(4);
    expect(ou[0].steps.map((s) => s.label)).toEqual(['Under', 'Over']);
  });

  it('run with strides', () => {
    const d = describeWorkout('easy 45 min run with 6 strides', FTP);
    expect(d.sport).toBe('run');
    expect(d.blocks.filter((b) => b.name === 'Strides').reduce((a, b) => a + b.reps, 0)).toBe(6);
    expect(totalSeconds(d.blocks)).toBeLessThan(50 * 60);
  });

  it('intervals.icu-style lines', () => {
    const d = describeWorkout('- 10m 50-75%\n- 3x5m 105%, 3m 55%\n- 10m 50%', FTP);
    expect(d.blocks[0].steps[0]).toMatchObject({ durationSec: 600, low: 50, high: 75 });
    expect(count(d, '300@105')).toBe(3);
  });

  it('reports what it could not read', () => {
    const d = describeWorkout('20 min tempo, do something fun', FTP);
    expect(d.blocks[0].steps[0]).toMatchObject({ durationSec: 1200, low: 78 });
    expect(d.skipped).toEqual(['do something fun']);
  });
});

describe('describeWorkout extras', () => {
  it('swims in metres become time', () => {
    const d = describeWorkout('swim 400 easy, 8x50 hard with 15s rest', 300);
    expect(d.sport).toBe('swim');
    expect(d.skipped).toEqual([]);
    const reps = d.blocks.find((b) => b.reps > 1 && b.steps[0].durationSec === 55)!;
    expect(reps.steps[1].durationSec).toBe(15);
    expect(flat(d).filter((x) => x.startsWith('55@')).length).toBe(8);
    expect(d.assumed.join(' ')).toMatch(/per 100 m/);
  });
  it('ramps', () => {
    const d = describeWorkout('20 min ramp from 60 to 90%', 300);
    expect(d.blocks[0].steps[0]).toMatchObject({ low: 60, high: 90, ramp: true });
  });
  it('recovery on its own line sets the repeat recovery', () => {
    const d = describeWorkout('3x15 sweet spot, 5 min easy between', 300);
    expect(d.blocks.find((b) => b.reps > 1)!.steps[1].durationSec).toBe(300);
    expect(d.assumed.join(' ')).not.toMatch(/between efforts/);
  });
});

describe('pasted text without line breaks', () => {
  const pasted = '6x4 \t  10 mins warm up 3x\t   4 mins z4-5 (100%) \t   2 mins rest 6 mins recovery 3x\t   4 mins z4-5 (100%) \t   2 mins rest \t   10 mins cool down';
  const lines = `6x4\n10 mins warm up\n3x 4 mins z4-5 (100%)\n2 mins rest\n6 mins recovery\n3x 4 mins z4-5 (100%)\n2 mins rest\n10 mins cool down`;
  for (const [label, text] of [['run-on (tabs)', pasted], ['line by line', lines]]) {
    it(`two sets of 3x4 with a 6 min recovery — ${label}`, () => {
      const d = describeWorkout(text, 290);
      expect(d.name).toBe('6×4');
      expect(d.skipped).toEqual([]);
      const shape = d.blocks.map((b) => `${b.reps}x${b.steps.map((s) => `${s.durationSec}@${s.low}`).join('/')}`);
      // each set's last 4 min goes straight into the easy block after it (no extra 2 min rest)
      expect(shape).toEqual(['1x600@50', '2x240@100/120@50', '1x240@100', '1x360@45', '2x240@100/120@50', '1x240@100', '1x600@45']);
      expect(totalSeconds(d.blocks)).toBe(58 * 60);
    });
  }
  it('splits a run-on line at each new item but keeps "with 3 min rest" together', () => {
    const d = describeWorkout('15 min warm up 5x4min at 110% with 3 min rest 10 min cool down', 300);
    expect(d.blocks.map((b) => b.reps)).toEqual([1, 4, 1, 1]);
    expect(d.blocks[1].steps[1].durationSec).toBe(180);
    expect(count(d, '240@110')).toBe(5);
    expect(d.assumed).toEqual([]);
  });
  it('zone ranges', () => {
    const d = describeWorkout('10 min easy 20 min z4-5 10 min easy', 300);
    expect(d.blocks[1].steps[0]).toMatchObject({ durationSec: 1200, low: 100, high: 110 });
  });
});

describe('text pasted from a phone notes app (U+2028 line separators)', () => {
  // the exact text from the sent event, with its invisible line separators
  const surge = "3x12\t\n15 mins warm up \n3x\t4:30 z2-3\u2028\t:30 z6\u20285 mins reco\u20283x\t4:30 z2-3\u2028\t:30 z6\u20285 mins reco\u20283x\t4:30 z2-3\u2028\t:30 z6\u202810 mins cool down";
  it('the :30 Z6 line belongs to the 3x 4:30 line before it', () => {
    const d = describeWorkout(surge, 290);
    expect(flat(d)).toEqual(['900@50', ...Array(3).fill(['270@70', '30@122']).flat(), '300@50', ...Array(3).fill(['270@70', '30@122']).flat(), '300@50', ...Array(3).fill(['270@70', '30@122']).flat(), '600@45']);
    expect(d.assumed).toEqual([]);
  });
  it('a rest line after a repeat is its recovery (6x4 written line by line with separators)', () => {
    const d = describeWorkout('6x4\u202810 mins warm up\u20283x 4 mins z4-5 (100%)\u20282 mins rest\u20286 mins recovery\u20283x 4 mins z4-5 (100%)\u20282 mins rest\u202810 mins cool down', 290);
    expect(flat(d)).toEqual(['600@50', '240@100', '120@50', '240@100', '120@50', '240@100', '360@45', '240@100', '120@50', '240@100', '120@50', '240@100', '600@45']);
  });
});

describe('names keep the real length', () => {
  it('3x 4:30 z2-3 + :30 z6 is not called "3×5 min"', () => {
    const d = describeWorkout(['15 mins warm up 3x 4:30 z2-3', ':30 z6', '5 mins reco', '3x 4:30 z2-3', ':30 z6', '10 mins cool down'].join('\n'), 290);
    expect(d.name).toBe('3×(4:30 Z2-3 + 30s Z6)');
    expect(flat(d).slice(0, 7)).toEqual(['900@50', '270@70', '30@122', '270@70', '30@122', '270@70', '30@122']);
  });
});

describe('bracketed (nested) repeats', () => {
  it('3x (3x (4:30 z2-3 then 30s z6) 5 min reco)', () => {
    const d = describeWorkout('15 minute warmup 3x (3x (4:30 z2-3 then 30s z6) 5 min reco) 10 min cool down', 290);
    const set = [...Array(3).fill(['270@70', '30@122']).flat(), '300@50'];
    expect(flat(d)).toEqual(['900@50', ...set, ...set, ...set, '600@45']);
    expect(d.name).toBe('3×(4:30 Z2-3 + 30s Z6)');
  });
  it('2x (4x 30/30 at 120%, 5 min easy) keeps the easy block between the sets', () => {
    const d = describeWorkout('10 min warm up, 2x (4x 30/30 at 120%, 5 min easy), 10 min cool down', 290);
    expect(count(d, '30@120')).toBe(8);
    expect(flat(d).filter((x) => x.startsWith('300@')).length).toBe(2);
  });
  it('a simple bracket: 3x (5 min tempo + 1 min z5)', () => {
    const d = describeWorkout('3x (5 min tempo + 1 min z5), 10 min cool down', 290);
    expect(flat(d).slice(0, 6)).toEqual(['300@78', '60@108', '300@78', '60@108', '300@78', '60@108']);
  });
});

describe('zone ranges', () => {
  it('neighbouring zones mean the border between them; wider ranges span them', () => {
    expect(parseTarget('z2-3', 290)).toMatchObject({ low: 70, high: 80 });
    expect(parseTarget('z1-2', 290)).toMatchObject({ low: 50, high: 60 });
    expect(parseTarget('z3-4', 290)).toMatchObject({ low: 85, high: 95 });
    expect(parseTarget('zone 4-5', 290)).toMatchObject({ low: 100, high: 110 });
    expect(parseTarget('z6-7', 290)).toMatchObject({ low: 140, high: 160 });
    expect(parseTarget('z2-4', 290)).toMatchObject({ low: 62, high: 103 });
  });
});

import { describeWeek as dw2 } from '../src/engine/describeWeek';
describe('week text with short day names and fallbacks', () => {
  const txt = `M- off
T- nice day, ride 3 hrs outside if you can. if you can’t: 
4x6 mins z4, 4 mins rest
W- 1 hr
Th- 6x4 mins 100%
Fr- 1 hr
Sat- 3 hrs outside
Sun- 3x10 mins z3-4 (5 mins rest)`;
  const wk = dw2(txt, 280);
  it('reads all seven days from M- / T- / W- / Th- / Fr- / Sat- / Sun-', () => {
    expect(wk.days.map((d) => d.dow)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(wk.days[0].rest).toBe(true);
    expect(wk.days[2].workout?.name).toBe('1h Endurance');
  });
  it('“if you can’t:” becomes the fallback, not part of the ride', () => {
    expect(wk.days[1].workout?.name).toBe('3h Endurance');
    expect(wk.days[1].workout?.blocks).toHaveLength(1);
    expect(wk.days[1].alt?.workout?.name).toBe('4×6 min Z4');
  });
  it('interval days get a 10 min warm-up and cool-down', () => {
    for (const d of [wk.days[3], wk.days[6], { workout: wk.days[1].alt!.workout }]) {
      const b = d.workout!.blocks;
      expect(b[0].name).toBe('Warmup');
      expect(b[0].steps.reduce((a, s) => a + s.durationSec, 0)).toBeGreaterThanOrEqual(600);
      expect(b[b.length - 1].name).toBe('Cooldown');
      expect(b[b.length - 1].steps.reduce((a, s) => a + s.durationSec, 0)).toBeGreaterThanOrEqual(600);
    }
  });
  it('a lone T or S is read from the order', () => {
    expect(dw2(`M: rest\nT: 1h\nW: 2x20 tempo\nT: 1h\nF: off\nS: 3h\nS: 2h`, 280).days.map((d) => d.dow)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('backup workouts', () => {
  it('reads the "if you can’t" backup from a workout’s notes', async () => {
    const { backupFromNotes } = await import('../src/engine/custom');
    expect(backupFromNotes('nice day, ride 3 hrs outside\nIf you can’t: 4×6 min Threshold (4x6 mins z4, 4 mins rest)')).toEqual({ name: '4×6 min Threshold', text: '4x6 mins z4, 4 mins rest' });
    expect(backupFromNotes('Coach: enjoy\nIf you can\'t: 1 hr easy')).toEqual({ name: '1 hr easy', text: '1 hr easy' });
    expect(backupFromNotes('3 hrs outside')).toBeNull();
  });
  it('keeps the main workout while its backup is scheduled', async () => {
    const { staleOneOffs } = await import('../src/engine/custom');
    const old = Date.now() - 10 * 86400_000;
    const list = [
      { id: 'custom-main', name: 'Main', sport: 'ride' as const, blocks: [], updatedAt: old, oneOff: true },
      { id: 'custom-bk', name: 'Backup', sport: 'ride' as const, blocks: [], updatedAt: old, oneOff: true, backupOf: { id: 'custom-main', name: 'Main', durationMin: 180 } },
    ];
    expect(staleOneOffs(list, { '2026-12-08': { workoutId: 'custom-bk' } }, '2026-12-07')).toEqual([]);
  });
});
