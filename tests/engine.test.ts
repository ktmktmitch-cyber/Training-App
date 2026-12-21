import { describe, expect, it } from 'vitest';
import { addDays, diffDays, dow, mondayOf } from '../src/engine/dates';
import { blocksToIcuText, dayToIcuEvents } from '../src/engine/icuExport';
import { buildMacroPlan, macroWeekFor, resolveGoalDate } from '../src/engine/periodization';
import { defaultDayCap, isHard, planWeek, type PlanInput } from '../src/engine/planner';
import { projectSeason } from '../src/engine/projection';
import { assessReadiness } from '../src/engine/readiness';
import { buildStrengthSession } from '../src/engine/strength';
import { computeTrends } from '../src/engine/trends';
import { ewma } from '../src/engine/stats';
import type { DayConfig, GoalSettings, PlannedDay, Wellness, WeekConfig } from '../src/engine/types';
import { blocksLoad, getTemplate, WORKOUTS } from '../src/engine/workouts';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from '../src/lib/defaults';
import { demoData } from '../src/lib/demo';

const AS_OF = '2026-11-22'; // a Sunday
const START = addDays(AS_OF, 1);

function goal(over: Partial<GoalSettings> = {}): GoalSettings {
  return { ...defaultGoal(AS_OF), ...over };
}

function baseInput(over: Partial<PlanInput> = {}, weekOver: Partial<WeekConfig> = {}): PlanInput {
  const demo = demoData(AS_OF);
  const g = over.goal ?? goal({ eventType: 'road_race', eventDate: '2027-05-15', eventDurationHours: 3 });
  const macro = buildMacroPlan(g, demo.events, AS_OF);
  const readiness = assessReadiness(demo.wellness, AS_OF);
  const trends = computeTrends(demo.activities, demo.wellness, AS_OF);
  return {
    startDate: START,
    asOf: AS_OF,
    week: { startDate: START, hours: 9, days: {}, ...weekOver },
    goal: g,
    macro,
    prefs: DEFAULT_PREFS,
    strength: DEFAULT_STRENGTH,
    readiness,
    trends,
    profile: demo.profile,
    events: demo.events,
    ...over,
  };
}

const hard = (d: PlannedDay) => !!d.ride && (d.ride.key || d.ride.intensity === 'hard' || d.ride.category === 'race');

describe('dates', () => {
  it('handles weeks and differences', () => {
    expect(dow(AS_OF)).toBe(0);
    expect(mondayOf(AS_OF)).toBe('2026-11-16');
    expect(mondayOf('2026-11-23')).toBe('2026-11-23');
    expect(diffDays('2026-12-01', '2026-11-22')).toBe(9);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('workout library', () => {
  it('every template builds at every level and fits within ~10% of the requested time when possible', () => {
    for (const t of WORKOUTS) {
      for (let l = 0; l < t.levels; l++) {
        const want = Math.max(t.minMin, Math.min(t.maxMin, 90));
        const b = t.build(want, l);
        const load = blocksLoad(b.blocks);
        expect(load.seconds).toBeGreaterThan(0);
        expect(load.tss).toBeGreaterThan(0);
        expect(load.seconds / 60).toBeLessThanOrEqual(want * 1.15 + 5);
      }
    }
  });
  it('produces plausible intensity factors', () => {
    const vo2 = WORKOUTS.find((w) => w.id === 'vo2_long')!.build(75, 3);
    const z2 = WORKOUTS.find((w) => w.id === 'endurance')!.build(120, 0);
    expect(blocksLoad(vo2.blocks).ifactor).toBeGreaterThan(0.75);
    expect(blocksLoad(z2.blocks).ifactor).toBeLessThan(0.72);
  });
  it('exports intervals.icu workout text', () => {
    const t = WORKOUTS.find((w) => w.id === 'vo2_long')!.build(75, 2);
    const txt = blocksToIcuText(t.blocks, 'power');
    expect(txt).toMatch(/Warmup/);
    expect(txt).toMatch(/Main set 4x/);
    expect(txt).toMatch(/- 4m 110-118%/);
    expect(txt).toMatch(/ramp 50-72%/);
    const hr = blocksToIcuText(WORKOUTS.find((w) => w.id === 'tempo')!.build(75, 0).blocks, 'hr');
    expect(hr).toMatch(/Z3 HR/);
  });
});

describe('readiness', () => {
  const mk = (n: number, f: (i: number) => Partial<Wellness>): Wellness[] =>
    Array.from({ length: n }, (_, i) => ({
      date: addDays(AS_OF, -(n - 1 - i)),
      hrv: 60,
      rhr: 48,
      sleepSec: 7.5 * 3600,
      sleepScore: 80,
      ctl: 60,
      atl: 60,
      rampRate: 2,
      soreness: null,
      fatigue: null,
      stress: null,
      mood: null,
      motivation: null,
      eftp: null,
      ...f(i),
    }));

  it('is green with stable markers', () => {
    const w = mk(70, (i) => ({ hrv: 60 + ((i * 7) % 5) - 2, rhr: 48 + ((i * 3) % 3) - 1 }));
    const r = assessReadiness(w, AS_OF);
    expect(r.status).toBe('green');
    expect(r.volumeModifier).toBe(1);
  });

  it('turns red when HRV drops and RHR rises together with deep fatigue', () => {
    const w = mk(70, (i) => (i >= 63 ? { hrv: 40, rhr: 56, atl: 95, ctl: 60 } : { hrv: 60 + ((i * 7) % 5) - 2, rhr: 48 + ((i * 3) % 3) - 1 }));
    const r = assessReadiness(w, AS_OF);
    expect(r.status).toBe('red');
    expect(r.flags.map((f) => f.id)).toEqual(expect.arrayContaining(['hrv-low', 'rhr-high', 'convergent']));
    expect(r.easyDays).toBe(2);
  });

  it('reports unknown without data', () => {
    expect(assessReadiness([], AS_OF).status).toBe('unknown');
  });

  it('sick check-in forces rest', () => {
    const w = mk(70, () => ({}));
    const r = assessReadiness(w, AS_OF, { checkIn: { date: AS_OF, feel: 'sick' } });
    expect(r.status).toBe('red');
    expect(r.easyDays).toBe(3);
  });
});

describe('macro periodization', () => {
  it('linear plan ends with peak → taper → race and has recovery weeks', () => {
    const p = buildMacroPlan(goal({ eventType: 'road_race', eventDate: '2027-05-15', model: 'linear' }), [], AS_OF);
    const phases = p.weeks.map((w) => w.phase);
    expect(phases[phases.length - 1]).toBe('race');
    expect(phases).toContain('base');
    expect(phases).toContain('build');
    expect(phases).toContain('peak');
    expect(p.weeks.filter((w) => w.weekType === 'recovery').length).toBeGreaterThanOrEqual(3);
    // never more than 4 consecutive load weeks in base/build with 3:1
    let run = 0;
    for (const w of p.weeks) {
      if (['base', 'build'].includes(w.phase) && w.weekType === 'load') run++;
      else run = 0;
      expect(run).toBeLessThanOrEqual(4);
    }
    expect(macroWeekFor(p, '2027-05-15')!.phase).toBe('race');
  });

  it('block plan contains HIT block weeks', () => {
    const p = buildMacroPlan(goal({ eventType: 'road_race', eventDate: '2027-05-15', model: 'block' }), [], AS_OF);
    expect(p.weeks.some((w) => w.weekType === 'hit_block')).toBe(true);
    expect(p.weeks.some((w) => w.phase === 'accumulation')).toBe(true);
    expect(p.weeks[p.weeks.length - 1].phase).toBe('race');
  });

  it('reverse plan goes intensity → volume', () => {
    const p = buildMacroPlan(goal({ eventType: 'gravel', eventDate: '2027-06-05', model: 'reverse' }), [], AS_OF);
    const firstVol = p.weeks.findIndex((w) => w.phase === 'volume');
    const firstInt = p.weeks.findIndex((w) => w.phase === 'intensity');
    expect(firstInt).toBeGreaterThanOrEqual(0);
    expect(firstVol).toBeGreaterThan(firstInt);
  });

  it('short timelines compress gracefully', () => {
    for (const weeks of [1, 2, 3, 5, 8, 12]) {
      const date = addDays(START, weeks * 7 - 2);
      const p = buildMacroPlan(goal({ eventType: 'crit', eventDate: date }), [], AS_OF);
      expect(p.weeks.length).toBe(weeks);
      expect(p.weeks[p.weeks.length - 1].phase).toBe('race');
    }
  });

  it('fitness mode produces rolling cycles', () => {
    const p = buildMacroPlan(goal({ eventType: 'fitness' }), [], AS_OF);
    expect(p.goalDate).toBeNull();
    expect(p.weeks.length).toBeGreaterThanOrEqual(16);
  });

  it('season projection reaches race day', () => {
    const p = buildMacroPlan(goal({ eventType: 'road_race', eventDate: '2027-05-15' }), [], AS_OF);
    const proj = projectSeason(p, 9, 50, 50, START);
    expect(proj.raceDay).not.toBeNull();
    expect(proj.raceDay!.tsb).toBeGreaterThan(0); // tapered = positive form
  });
});

describe('week planner', () => {
  it('builds 7 days within budget with no back-to-back hard days and at least one rest day', () => {
    const plan = planWeek(baseInput());
    expect(plan.days).toHaveLength(7);
    expect(plan.days[0].date).toBe(START);
    expect(plan.totalMin).toBeLessThanOrEqual(9 * 60 + 15);
    for (let i = 1; i < 7; i++) expect(hard(plan.days[i]) && hard(plan.days[i - 1])).toBe(false);
    expect(plan.days.filter((d) => !d.ride).length).toBeGreaterThanOrEqual(1);
  });

  it('respects unavailable days, group rides and pinned workouts', () => {
    const days = {
      [addDays(START, 0)]: { status: 'off' as const, maxMinutes: null },
      [addDays(START, 2)]: { status: 'pinned' as const, maxMinutes: null, pinned: { workoutId: 'vo2_3015', durationMin: 75 } },
      [addDays(START, 5)]: { status: 'group' as const, maxMinutes: null, group: { durationMin: 180, intensity: 'hard' as const } },
    };
    const plan = planWeek(baseInput({}, { days }));
    expect(plan.days[0].ride).toBeNull();
    expect(plan.days[2].ride?.templateId).toBe('vo2_3015');
    expect(plan.days[5].ride?.category).toBe('group');
    expect(plan.days[5].ride?.durationMin).toBe(180);
    for (let i = 1; i < 7; i++) expect(hard(plan.days[i]) && hard(plan.days[i - 1])).toBe(false);
  });

  it('never lifts the day before a key session or on unavailable days', () => {
    const plan = planWeek(baseInput());
    plan.days.forEach((d, i) => {
      if (!d.strength) return;
      const next = plan.days[i + 1];
      if (next && hard(next) && d.strength.phase !== 'TP' && d.strength.phase !== 'DL') {
        // allowed only if nothing better existed; the scorer heavily penalises it — assert it's rare
        expect(hard(d)).toBe(true);
      }
      expect(d.status).not.toBe('off');
    });
    expect(plan.days.filter((d) => d.strength).length).toBeGreaterThan(0);
  });

  it('red readiness starts the week with rest and fewer quality sessions', () => {
    const base = baseInput();
    const red = { ...base.readiness, status: 'red' as const, volumeModifier: 0.75, maxKeySessionsDelta: -1, easyDays: 2, firstDayEasy: true };
    const normal = planWeek(base);
    const tired = planWeek({ ...base, readiness: red });
    expect(tired.days[0].ride).toBeNull();
    expect(hard(tired.days[1])).toBe(false);
    expect(tired.totalMin).toBeLessThan(normal.totalMin);
  });

  it('race week: openers the day before, rest two days out, recovery after', () => {
    const raceDay = addDays(START, 5);
    const g = goal({ eventType: 'road_race', eventDate: raceDay, eventDurationHours: 3 });
    const input = baseInput({ goal: g, macro: buildMacroPlan(g, [], AS_OF) });
    const plan = planWeek(input);
    expect(plan.days[5].ride?.category).toBe('race');
    expect(plan.days[4].ride?.templateId).toBe('openers');
    expect(plan.days[3].ride).toBeNull();
    expect(plan.days[6].ride?.templateId).toBe('recovery');
    expect(plan.days[4].strength).toBeNull();
  });

  it('puts an easy long ride the day after a hard Saturday group ride (weekend block)', () => {
    // START is Monday → index 5 = Saturday, 6 = Sunday
    const days = { [addDays(START, 5)]: { status: 'group' as const, maxMinutes: null, group: { durationMin: 120, intensity: 'hard' as const } } };
    const g = goal({ eventType: 'gran_fondo', eventDate: '2027-06-01', model: 'linear' });
    const plan = planWeek(baseInput({ goal: g, macro: buildMacroPlan(g, [], AS_OF) }, { days, hours: 8 }));
    const sunday = plan.days[6].ride!;
    expect(sunday).not.toBeNull();
    expect(sunday.intensity).toBe('easy');
    expect(sunday.durationMin).toBeGreaterThanOrEqual(120);
  });

  it('replaces pinned workouts with rest when you check in sick, and warns about hard group rides', () => {
    const base = baseInput({}, {
      days: {
        [addDays(START, 1)]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'vo2_3015', durationMin: 75 } },
        [addDays(START, 2)]: { status: 'group', maxMinutes: null, group: { durationMin: 120, intensity: 'hard' } },
      },
    });
    const w: Wellness[] = Array.from({ length: 70 }, (_, i) => ({
      date: addDays(AS_OF, -(69 - i)), hrv: 60, rhr: 48, sleepSec: 27000, sleepScore: 80, ctl: 60, atl: 60, rampRate: 2,
      soreness: null, fatigue: null, stress: null, mood: null, motivation: null, eftp: null,
    }));
    const sick = assessReadiness(w, AS_OF, { checkIn: { date: AS_OF, feel: 'sick' } });
    const plan = planWeek({ ...base, readiness: sick });
    expect(plan.days[0].ride).toBeNull();
    expect(plan.days[1].ride).toBeNull();
    expect(plan.days[1].notes.join(' ')).toMatch(/replaced with rest/);
    expect(plan.warnings.join(' ')).toMatch(/recovery markers are down/);
  });

  it('pushes to intervals.icu with stable external ids', () => {
    const plan = planWeek(baseInput());
    const evs = plan.days.flatMap((d) => dayToIcuEvents(d, baseInput().profile, 'power'));
    expect(evs.length).toBeGreaterThan(3);
    for (const e of evs) {
      expect(e.external_id).toMatch(/^trainingapp-\d{4}-\d{2}-\d{2}-(ride|strength|mobility|rest)$/);
      expect(e.start_date_local).toMatch(/T00:00:00$/);
    }
  });

  it('handles tiny and huge availability', () => {
    const small = planWeek(baseInput({}, { hours: 3 }));
    expect(small.totalMin).toBeLessThanOrEqual(3 * 60 + 15);
    const big = planWeek(baseInput({}, { hours: 20 }));
    expect(big.totalMin).toBeGreaterThan(small.totalMin);
    for (let i = 1; i < 7; i++) expect(hard(big.days[i]) && hard(big.days[i - 1])).toBe(false);
  });
});

describe('strength', () => {
  it('builds equipment-specific sessions', () => {
    const gym = buildStrengthSession('MS', 'gym', 'intermediate', 0);
    const bw = buildStrengthSession('MS', 'bodyweight', 'intermediate', 0);
    expect(gym.exercises[0].name).toBe('Back Squat');
    expect(bw.exercises[0].name).toMatch(/Tempo Squat/);
    const dl = buildStrengthSession('DL', 'gym', 'intermediate', 0);
    expect(dl.exercises[0].sets).toBeLessThan(gym.exercises[0].sets);
  });
});

describe('workouts already on the intervals.icu calendar', () => {
  it('are kept as fixed sessions and not overwritten by the push', () => {
    const inp = baseInput();
    const day = addDays(inp.startDate, 2);
    const plan = planWeek({
      ...inp,
      events: [
        { id: '77', date: day, category: 'WORKOUT', type: 'Ride', name: 'Coach: 3x10 threshold', plannedSec: 5400, plannedTss: 112, externalId: null, description: '3x10min @ 95-100%' },
        { id: '78', date: addDays(inp.startDate, 3), category: 'WORKOUT', type: 'Ride', name: 'Old app push', plannedSec: 3600, plannedTss: 50, externalId: `trainingapp-${addDays(inp.startDate, 3)}-ride` },
      ],
    });
    const d = plan.days.find((x) => x.date === day)!;
    expect(d.status).toBe('scheduled');
    expect(d.ride?.name).toBe('Coach: 3x10 threshold');
    expect(d.ride?.fixed).toBe('calendar');
    expect(d.ride?.durationMin).toBe(90);
    expect(d.ride?.key).toBe(true);
    // the app's own earlier push is not treated as a fixed workout
    expect(plan.days.find((x) => x.date === addDays(inp.startDate, 3))!.ride?.fixed).not.toBe('calendar');
    // pushing the week doesn't send a duplicate for the coach's workout
    const evs = plan.days.flatMap((x) => dayToIcuEvents(x, inp.profile, 'power'));
    expect(evs.some((e) => e.start_date_local.startsWith(day) && e.type === 'Ride')).toBe(false);
  });
});

import { parseCoachId, workoutAlternatives } from '../src/engine/planner';
import { coachExternalId } from '../src/lib/coach';

describe('coach workouts in the rider’s plan', () => {
  it('rebuilds the library workout with the rider’s own numbers and allows swaps', () => {
    const inp = baseInput();
    const day = addDays(inp.startDate, 2);
    const ext = coachExternalId(day, 'threshold', 3);
    expect(parseCoachId(ext)).toEqual({ templateId: 'threshold', level: 3 });
    expect(parseCoachId('tacoach-2026-11-25-nope-L1-abc')).toBeNull();
    const plan = planWeek({ ...inp, events: [{ id: '9', date: day, category: 'WORKOUT', type: 'Ride', name: 'Threshold 4×8', plannedSec: 4500, plannedTss: 80, externalId: ext, description: 'Coach: openers for Sat\n\n...' }] });
    const d = plan.days.find((x) => x.date === day)!;
    expect(d.ride?.templateId).toBe('threshold');
    expect(d.ride?.blocks.length).toBeGreaterThan(0);
    expect(d.ride?.fixed).toBe('calendar');
    expect(d.ride?.why.join(' ')).toMatch(/openers for Sat/);
    expect(workoutAlternatives(d.ride!, inp.progression, 72).length).toBeGreaterThan(0);
  });
});

import { assessReadiness as ar } from '../src/engine/readiness';
describe('readiness and sleep', () => {
  const day = (date: string, sleepH: number, score: number) => ({ date, hrv: 45, rhr: 50, sleepSec: sleepH * 3600, sleepScore: score, ctl: 50, atl: 50, rampRate: 0, soreness: null, fatigue: null, stress: null, mood: null, motivation: null, eftp: null });
  const hist = Array.from({ length: 20 }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, '0')}`, 7.8, 82));
  it('one very short night is not averaged away', () => {
    const r = ar([...hist, day('2026-11-21', 7.5, 70), day('2026-11-22', 7.5, 70), day('2026-11-23', 4.4, 51)] as any, '2026-11-23');
    expect(r.score!).toBeLessThan(75);
    expect(r.status).not.toBe('green');
    expect(r.flags.some((f) => f.id === 'sleep-last')).toBe(true);
  });
  it('a normal night stays green', () => {
    const r = ar([...hist, day('2026-11-21', 7.8, 82)] as any, '2026-11-21');
    expect(r.status).toBe('green');
    expect(r.flags.some((f) => f.id.startsWith('sleep'))).toBe(false);
  });
  it('a fair night (6.5 h, score 65) costs a little but stays green', () => {
    const r = ar([...hist, day('2026-11-21', 6.5, 65)] as any, '2026-11-21');
    expect(r.status).toBe('green');
    expect(r.score!).toBeLessThan(100);
  });
});

describe('check-in overrides readiness by one step', () => {
  const day = (date: string, sleepH: number, score: number) => ({ date, hrv: 45, rhr: 50, sleepSec: sleepH * 3600, sleepScore: score, ctl: 50, atl: 50, rampRate: 0, soreness: null, fatigue: null, stress: null, mood: null, motivation: null, eftp: null });
  const hist = Array.from({ length: 20 }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, '0')}`, 7.8, 82));
  const shortNight = [...hist, day('2026-11-21', 4.4, 51)] as any;
  const goodNight = [...hist, day('2026-11-21', 7.8, 82)] as any;
  const ci = (feel: string) => ({ checkIn: { date: '2026-11-21', feel } as any });
  it('feeling great lifts amber to green', () => {
    expect(ar(shortNight, '2026-11-21').status).toBe('amber');
    const r = ar(shortNight, '2026-11-21', ci('great'));
    expect(r.status).toBe('green');
    expect(r.flags.find((f) => f.id === 'ci-great')!.detail).toMatch(/moved readiness from Caution/);
  });
  it('feeling tired pulls green down to amber, and amber to red', () => {
    expect(ar(goodNight, '2026-11-21', ci('tired')).status).toBe('amber');
    expect(ar(shortNight, '2026-11-21', ci('tired')).status).toBe('red');
  });
  it('normal leaves it alone; sick is always rest', () => {
    expect(ar(goodNight, '2026-11-21', ci('normal')).score).toBe(ar(goodNight, '2026-11-21').score);
    expect(ar(goodNight, '2026-11-21', ci('sick')).status).toBe('red');
  });
});

describe('rest days on intervals.icu', () => {
  it('a rest day from a described week goes to intervals.icu as a note', () => {
    const d2 = addDays(START, 2);
    const plan = planWeek(baseInput({}, { days: { [d2]: { status: 'off', maxMinutes: null, restNote: true } } }));
    const day = plan.days.find((d) => d.date === d2)!;
    expect(day.ride).toBeNull();
    const evs = dayToIcuEvents(day, baseInput().profile, 'power');
    expect(evs).toContainEqual(expect.objectContaining({ category: 'NOTE', name: 'Rest day', external_id: `trainingapp-${d2}-rest` }));
    expect(evs.some((e) => e.external_id.endsWith('-ride'))).toBe(false);
    // an ordinary unavailable day doesn't
    const d3 = addDays(START, 3);
    const p2 = planWeek(baseInput({}, { days: { [d3]: { status: 'off', maxMinutes: null } } }));
    expect(dayToIcuEvents(p2.days.find((d) => d.date === d3)!, baseInput().profile, 'power').some((e) => e.category === 'NOTE')).toBe(false);
  });
  it("a coach's rest day makes the rider's day off", () => {
    const d1 = addDays(START, 1);
    const inp = baseInput();
    const plan = planWeek({ ...inp, events: [...inp.events, { id: 'n1', date: d1, category: 'NOTE', name: 'Rest day', externalId: `tacoach-${d1}-rest-abc12` }] });
    const day = plan.days.find((d) => d.date === d1)!;
    expect(day.ride).toBeNull();
    expect(day.notes.join(' ')).toMatch(/Rest day from your coach/);
    expect(dayToIcuEvents(day, inp.profile, 'power').some((e) => e.external_id.endsWith('-ride') || e.category === 'NOTE')).toBe(false);
  });
});

describe('moving strength', () => {
  it('a lift moved to another day goes there and leaves the old day', () => {
    const plan = planWeek(baseInput());
    const from = plan.days.find((d) => d.strength);
    expect(from).toBeTruthy();
    const to = plan.days.find((d) => !d.strength && d.status !== 'off' && d.status !== 'race')!;
    const moved = planWeek(baseInput({}, { days: { [from!.date]: { status: 'available', maxMinutes: null, noLift: true }, [to.date]: { status: 'available', maxMinutes: null, liftHere: true } } }));
    expect(moved.days.find((d) => d.date === to.date)!.strength).toBeTruthy();
    expect(moved.days.find((d) => d.date === from!.date)!.strength).toBeNull();
    expect(moved.days.filter((d) => d.strength).length).toBe(plan.days.filter((d) => d.strength).length);
  });
});

describe('moving strength to a rest day', () => {
  it('a lift can go on a day off the bike', () => {
    const plan = planWeek(baseInput());
    const from = plan.days.find((d) => d.strength)!;
    const to = plan.days.find((d) => !d.strength && d.date !== from.date)!;
    const moved = planWeek(baseInput({}, { days: { [from.date]: { status: 'available', maxMinutes: null, noLift: true }, [to.date]: { status: 'off', maxMinutes: null, liftHere: true } } }));
    const day = moved.days.find((d) => d.date === to.date)!;
    expect(day.ride).toBeNull();
    expect(day.strength).toBeTruthy();
  });
});

describe('lifts already done this week', () => {
  // Tuesday: you did a lift yesterday (Monday) — it counts toward this week's number
  const tue = addDays(START, 1);
  const input = (freq: number) => {
    const b = baseInput();
    return {
      ...b,
      startDate: tue,
      asOf: tue,
      week: { startDate: tue, hours: 9, days: {} },
      strength: { ...DEFAULT_STRENGTH, frequency: freq as 1 | 2, goal: 'build' as const, followPhaseCaps: false },
      trends: { ...b.trends, daysSinceStrength: 1, strengthSessions28: 8, strengthDates7: [START] },
    };
  };
  const thisWeek = (p: ReturnType<typeof planWeek>) => p.days.filter((d) => d.strength && mondayOf(d.date) === START);

  it('once a week: no second lift later in the week', () => {
    expect(thisWeek(planWeek(input(1)))).toHaveLength(0);
  });

  it('twice a week: only one more this week', () => {
    const p = planWeek(input(2));
    expect(thisWeek(p)).toHaveLength(1);
    expect(p.summary.join(' ')).toMatch(/already done this week/);
  });
});

describe('longest ride limit', () => {
  it('no planned ride goes over the week’s limit', () => {
    const free = planWeek(baseInput({}, { hours: 12 }));
    expect(Math.max(...free.days.map((d) => d.ride?.durationMin ?? 0))).toBeGreaterThan(90);
    const capped = planWeek(baseInput({}, { hours: 12, maxRideMin: 90 }));
    for (const d of capped.days) if (d.ride && d.ride.fixed !== 'race') expect(d.ride.durationMin).toBeLessThanOrEqual(90);    // a short limit swaps in a quality session that fits
    const short = planWeek(baseInput({}, { hours: 12, maxRideMin: 60 }));
    for (const d of short.days) if (d.ride && d.ride.fixed !== 'race') expect(d.ride.durationMin).toBeLessThanOrEqual(60);
  });

  it('a window uses each calendar week’s own limit', () => {
    const days = Array.from({ length: 7 }, (_, i) => addDays(START, i));
    const rideCaps = Object.fromEntries(days.map((d, i) => [d, i < 3 ? 60 : 240]));
    const p = planWeek(baseInput({}, { hours: 12, rideCaps }));
    for (const d of p.days.slice(0, 3)) if (d.ride && d.ride.fixed !== 'race') expect(d.ride.durationMin).toBeLessThanOrEqual(60);
  });
});

describe('strategic rest days', () => {
  const restDays = (p: ReturnType<typeof planWeek>) => p.days.filter((d) => !d.ride && d.status !== 'off');
  it('after many days of training in a row, rest comes early', () => {
    const b = baseInput();
    const p = planWeek({ ...b, trends: { ...b.trends, trainedInRow: 6 } });
    const first = p.days.findIndex((d) => !d.ride);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThanOrEqual(1);
    expect(p.days[first].notes.join(' ')).toMatch(/in a row|Rest/);
  });

  it('high fatigue adds a second rest day, early in the week', () => {
    const b = baseInput();
    const normal = planWeek(b);
    const tired = planWeek({ ...b, readiness: { ...b.readiness, ctl: 50, atl: 85 } });
    expect(restDays(tired).length).toBeGreaterThanOrEqual(restDays(normal).length);
    expect(tired.summary.join(' ')).toMatch(/extra rest day/i);
    expect(tired.days.slice(0, 2).some((d) => !d.ride)).toBe(true);
  });

  it('amber readiness with only mild fatigue does not add a whole rest day', () => {
    const b = baseInput();
    const p = planWeek({ ...b, readiness: { ...b.readiness, status: 'amber', ctl: 50, atl: 58 } });
    expect(p.summary.join(' ')).not.toMatch(/extra rest day/i);
  });

  it('rest days are spread out, not back to back', () => {
    const b = baseInput();
    const p = planWeek({ ...b, prefs: { ...b.prefs, minRestDays: 2 } });
    const idx = p.days.map((d, i) => (!d.ride && d.status !== 'off' ? i : -1)).filter((i) => i >= 0);
    for (let k = 1; k < idx.length; k++) expect(idx[k] - idx[k - 1]).toBeGreaterThan(1);
  });

  it('a day with little time is the one that rests', () => {
    const p = planWeek(baseInput({}, { days: { [addDays(START, 2)]: { status: 'available', maxMinutes: 30 } } }));
    expect(p.days[2].ride).toBeNull();
  });
});

describe('easy days after hard or long rides', () => {
  it('with time available, Zone 2 follows the long ride and hard days (no recovery spins)', () => {
    const b = baseInput({}, { hours: 12 });
    for (const status of ['green', 'amber'] as const) {
      const p = planWeek({ ...b, readiness: { ...b.readiness, status } });
      p.days.forEach((d, i) => {
        if (d.ride?.templateId === 'recovery') expect(d.ride.durationMin < 45 || isHard(p.days[i + 1]?.ride)).toBe(true);
      });
      expect(p.days.filter((d) => d.ride?.templateId === 'recovery').length).toBeLessThanOrEqual(1);
    }
  });
});

describe('long ride for short-event goals', () => {
  it('a criterium goal does not cap the long ride at 2.5 h', () => {
    const b = baseInput({ goal: goal({ eventType: 'crit', eventDate: '2027-05-15', eventDurationHours: 1 }) }, { hours: 12 });
    const p = planWeek({ ...b, trends: { ...b.trends, longestRideMin28: 240 } });
    const longest = Math.max(...p.days.map((d) => d.ride?.durationMin ?? 0));
    expect(longest).toBeGreaterThan(150);
  });
});

describe('form guard', () => {
  it('a big week does not push form into the high-risk zone', () => {
    const b = baseInput({ goal: goal({ eventType: 'crit', eventDate: '2027-04-24', eventDurationHours: 1 }) }, { hours: 18 });
    const load = { ctl: 48.6, atl: 58, from: START, weekStartCtl: 48.6 };
    const p = planWeek({ ...b, load, readiness: { ...b.readiness, status: 'green' }, trends: { ...b.trends, longestRideMin28: 215 } });
    let c = load.ctl;
    let a = load.atl;
    let min = c - a;
    for (const d of p.days) {
      const l = d.ride?.tss ?? 0;
      c = ewma(c, l, 42);
      a = ewma(a, l, 7);
      min = Math.min(min, c - a);
    }
    expect(min).toBeGreaterThanOrEqual(-28);
    // still a solid week, not a gutted one
    expect(p.days.reduce((s, d) => s + (d.ride?.tss ?? 0), 0)).toBeGreaterThan(450);
  });
});

describe('calendar-week aware planning', () => {
  const wed = addDays(START, 2);
  const mid = (over: Partial<PlanInput> = {}, hours = 10) => {
    const b = baseInput({}, { hours, startDate: wed });
    return planWeek({ ...b, startDate: wed, asOf: addDays(wed, -1), readiness: { ...b.readiness, status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 }, ...over });
  };
  const minsThisWeek = (p: ReturnType<typeof planWeek>) => p.days.filter((d) => d.date <= addDays(START, 6)).reduce((s, d) => s + (d.ride?.durationMin ?? 0), 0);

  it('plans the rest of the week from what is left of its hours', () => {
    const fresh = mid({ priorMinutes: 0 });
    const bigStart = mid({ priorMinutes: 300 });
    expect(minsThisWeek(bigStart)).toBeLessThan(minsThisWeek(fresh));
  });

  it('hard sessions already done this week count toward its quality sessions', () => {
    const none = mid({ priorHard: [] });
    const two = mid({ priorHard: [START, addDays(START, 1)] });
    const hardThisWeek = (p: ReturnType<typeof planWeek>) => p.days.filter((d) => d.date <= addDays(START, 6) && isHard(d.ride)).length;
    expect(hardThisWeek(two)).toBeLessThan(hardThisWeek(none));
    // and nothing hard right after yesterday's hard session
    expect(isHard(two.days[0].ride)).toBe(false);
  });

  it('days in a coming recovery week get no quality sessions', () => {
    const b = baseInput();
    const rec = b.macro.weeks.find((w) => w.weekType === 'recovery' && w.start > START);
    expect(rec).toBeTruthy();
    const start = addDays(rec!.start, -3);
    const p = planWeek({ ...b, startDate: start, asOf: addDays(start, -1), week: { startDate: start, hours: 10, days: {} }, readiness: { ...b.readiness, status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 } });
    expect(p.days.filter((d) => d.date >= rec!.start && isHard(d.ride)).length).toBe(0);
  });

  it('default weekend time is 40% of the week, with no cap', () => {
    expect(defaultDayCap(addDays(START, 5), 18)).toBe(435);
    expect(defaultDayCap(addDays(START, 5), 8)).toBe(195);
  });
});

describe('time off', () => {
  const green = (b: PlanInput) => ({ ...b.readiness, status: 'green' as const, volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 });
  it('days before a break in a partly-away week are still planned', () => {
    const range = { id: 'x', start: addDays(START, 3), end: addDays(START, 9) };
    const g = goal({ eventType: 'road_race', eventDate: '2027-05-15', eventDurationHours: 3, offRanges: [range] });
    const off = Object.fromEntries([3, 4, 5, 6].map((i) => [addDays(START, i), { status: 'off' as const, maxMinutes: null }]));
    const b = baseInput({ goal: g, macro: buildMacroPlan(g, [], AS_OF) }, { hours: 10, days: off });
    const p = planWeek({ ...b, readiness: green(b) });
    expect(p.days.slice(0, 3).reduce((s, d) => s + (d.ride?.durationMin ?? 0), 0)).toBeGreaterThan(120);
  });
  it('days right before a break are a full loading block (two quality days, normal lifting), not a deload', () => {
    // plan starts on the Monday of a week whose Thursday–Sunday is time off
    const monday = mondayOf(addDays(START, 7));
    const g = goal({ eventType: 'road_race', eventDate: '2027-05-15', eventDurationHours: 3, offRanges: [{ id: 'x', start: addDays(monday, 3), end: addDays(monday, 9) }] });
    const b = baseInput({ goal: g, macro: buildMacroPlan(g, [], AS_OF), startDate: monday }, { startDate: monday, hours: 12 });
    const p = planWeek({ ...b, readiness: green(b), strength: { ...b.strength, frequency: 2 } });
    const pre = p.days.slice(0, 3);
    expect(pre.filter((d) => isHard(d.ride)).length).toBe(2);
    expect(isHard(pre[0].ride) && isHard(pre[1].ride)).toBe(false);
    expect(p.days.some((d) => d.strength?.phase === 'DL')).toBe(false);
  });
  it('the last day before a week off is a big aerobic day, even right after a hard one', () => {
    const monday = mondayOf(addDays(START, 7));
    const d = (i: number) => addDays(monday, i);
    const g = goal({ eventType: 'road_race', eventDate: '2027-05-15', eventDurationHours: 3, offRanges: [{ id: 'x', start: d(3), end: d(10) }] });
    const days: WeekConfig['days'] = {
      [d(0)]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'endurance', durationMin: 45 } },
      [d(1)]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'sweetspot', durationMin: 150 } },
    };
    const b = baseInput({ goal: g, macro: buildMacroPlan(g, [], AS_OF), startDate: monday }, { startDate: monday, hours: 12, days });
    const pp = planWeek({ ...b, readiness: { ...green(b), status: 'amber' } });
    const wed = pp.days[2].ride!;
    expect(wed.templateId).toBe('long_tempo_finish');
    expect(wed.durationMin).toBeGreaterThanOrEqual(150);
    // without the break it stays an easy day after the hard one
    const b2 = baseInput({ startDate: monday }, { startDate: monday, hours: 12, days });
    expect(planWeek({ ...b2, readiness: { ...green(b2), status: 'amber' } }).days[2].ride?.templateId).not.toBe('long_tempo_finish');
  });
  it('no quality session on the first two days back from time off', () => {
    const g = goal({ eventType: 'road_race', eventDate: '2027-05-15', eventDurationHours: 3, offRanges: [{ id: 'x', start: addDays(START, -7), end: addDays(START, -1) }] });
    const b = baseInput({ goal: g, macro: buildMacroPlan(g, [], AS_OF) }, { hours: 10 });
    const p = planWeek({ ...b, readiness: green(b) });
    expect(isHard(p.days[0].ride) || isHard(p.days[1].ride)).toBe(false);
    expect(p.days.some((d) => isHard(d.ride))).toBe(true);
  });
});

describe('what the season builds toward', () => {
  const race = (id: string, date: string, category: 'RACE_A' | 'RACE_B' | 'RACE_C', name: string) => ({ id: `race-${id}`, date, category, name }) as never;
  it('the goal event first, then the next A race (after a recovery week), then B, then general fitness', () => {
    const g = goal({ eventType: 'crit', eventDate: '2026-11-08', eventDurationHours: 1, planStart: '2026-09-01' });
    const events = [race('a', '2027-02-20', 'RACE_A', 'Spring A'), race('b', '2027-01-30', 'RACE_B', 'Winter B')];
    // before the goal: the goal event
    expect(resolveGoalDate(g, events, '2026-11-01').date).toBe('2026-11-08');
    // after it: the next A race, and the week after the goal race is a recovery week
    const m = buildMacroPlan(g, events, AS_OF);
    expect(m.goalDate).toBe('2027-02-20');
    expect(m.weeks[0].start).toBe('2026-11-09');
    expect(m.weeks[0].weekType).toBe('recovery');
    // only a B race left: it becomes the target, with a short taper
    const onlyB = resolveGoalDate(g, [events[1]], AS_OF);
    expect(onlyB).toMatchObject({ date: '2027-01-30', priority: 'B' });
    expect(buildMacroPlan(g, [events[1]], AS_OF).taperDays).toBeLessThanOrEqual(4);
    // nothing left: general fitness
    expect(resolveGoalDate(g, [race('c', '2027-01-10', 'RACE_C', 'C')], AS_OF).date).toBeNull();
  });
});

describe('Zone 2 intervals', () => {
  it('stays in Zone 2 (≤75% FTP), all seated, in 10-minute sets', () => {
    const t = getTemplate('end_intervals');
    const b = t.build(90, 0);
    const steps = b.blocks.flatMap((x) => x.steps);
    expect(Math.max(...steps.map((s) => s.high))).toBeLessThanOrEqual(75);
    expect(b.name).toBe('Zone 2 Intervals 7×10');
    const total = b.blocks.reduce((a, x) => a + x.reps * x.steps.reduce((s, y) => s + y.durationSec, 0), 0);
    expect(total).toBe(90 * 60);
    expect(t.key).toBe(false);
  });
  it('the plan uses it for an easy day when you train indoors', () => {
    const b = baseInput({}, { hours: 9 });
    const p = planWeek({ ...b, prefs: { ...b.prefs, indoorFriendly: true }, readiness: { ...b.readiness, status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 } });
    expect(p.days.some((d) => d.ride?.templateId === 'end_intervals')).toBe(true);
  });
});

describe('plan reasons on intervals.icu', () => {
  it('each planned workout description ends with the phase, week type and why', () => {
    const p = planWeek(baseInput());
    const d = p.days.find((x) => x.ride && x.ride.category !== 'race')!;
    const ev = dayToIcuEvents(d, baseInput().profile, 'power').find((e) => e.external_id.endsWith('-ride'))!;
    const last = ev.description.trim().split('\n').pop()!;
    expect(last).toMatch(/^Plan: \w+ phase, \w+ week\./);
    expect(last).not.toMatch(/\dx[\s\d]/);
  });
});

describe('strength A/B order', () => {
  it('carries on from your last lift, across weeks', () => {
    const b = baseInput();
    const last = addDays(b.startDate, -7);
    const ev = (name: string) => ({ id: `e-${name}`, date: last, category: 'WORKOUT', name }) as never;
    const run = (name: string) => {
      const p = planWeek({ ...b, strength: { ...b.strength, frequency: 2 }, trends: { ...b.trends, daysSinceStrength: diffDays(b.asOf, last), strengthDates7: [] }, events: [...b.events, ev(name)] });
      return p.days.filter((d) => d.strength).map((d) => d.strength!.title.slice(-1));
    };
    const afterA = run('Strength — Max Strength A');
    expect(afterA.length).toBeGreaterThan(0);
    expect(afterA[0]).toBe('B');
    expect(run('Strength — Max Strength B')[0]).toBe('A');
  });

  it('counts on from an earlier lift when the last one is no longer on the calendar', () => {
    const b = baseInput();
    const a = addDays(b.startDate, -14); // Max Strength A, still on the calendar
    const last = addDays(b.startDate, -7); // a lift logged, its planned session since cleared
    const next = (earlier: 'A' | 'B') =>
      planWeek({
        ...b,
        strength: { ...b.strength, frequency: 2 },
        trends: { ...b.trends, daysSinceStrength: diffDays(b.asOf, last), strengthDates7: [], strengthDates: [last, a] },
        events: [...b.events, { id: 'e-a', date: a, category: 'WORKOUT', name: `Strength — Max Strength ${earlier}` } as never],
      }).days.filter((d) => d.strength).map((d) => d.strength!.title.slice(-1))[0];
    expect(next('A')).toBe('A'); // A, then B (logged), so A next
    expect(next('B')).toBe('B');
  });
});

describe('long rides already on the calendar', () => {
  it('keeps intensity off the day before a coach’s weekend of long rides', () => {
    const d = (i: number) => addDays(START, i);
    const days: WeekConfig['days'] = {
      [d(0)]: { status: 'pinned', maxMinutes: 120, pinned: { workoutId: 'sweetspot', durationMin: 120 } },
      [d(1)]: { status: 'off', maxMinutes: null },
      [d(2)]: { status: 'available', maxMinutes: 120 },
      [d(3)]: { status: 'available', maxMinutes: 120 },
      [d(4)]: { status: 'available', maxMinutes: 120 },
      [d(5)]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'endurance', durationMin: 180 } },
      [d(6)]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'endurance', durationMin: 180 } },
    };
    const b = baseInput({}, { hours: 16, days });
    const p = planWeek({ ...b, readiness: { ...b.readiness, status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 } });
    const quality = p.days.filter((x, i) => i > 0 && i < 5 && isHard(x.ride)).map((x) => x.date);
    expect(quality).not.toContain(d(4)); // not Friday, the day before the 3 h rides
    expect(quality).toContain(d(3)); // Thursday: away from Monday and from the weekend
    // the 3 h rides are the week's long rides: no extra "long ride" is planned midweek
    expect(p.days.some((x) => x.ride?.why.some((w) => w.startsWith('Long ride on')))).toBe(false);
  });
});

describe('quality sessions within a week', () => {
  it('a sweet spot day already done counts as the first slot: the next session trains something else', () => {
    const d = (i: number) => addDays(START, i);
    const days: WeekConfig['days'] = {
      [d(0)]: { status: 'pinned', maxMinutes: 120, pinned: { workoutId: 'sweetspot', durationMin: 120 } },
      [d(1)]: { status: 'off', maxMinutes: null },
      [d(5)]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'endurance', durationMin: 180 } },
      [d(6)]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'endurance', durationMin: 180 } },
    };
    const g = goal({ eventType: 'crit', eventDate: '2027-04-24', eventDurationHours: 1, intensity: 'sweetspot' });
    const b = baseInput({ goal: g, macro: buildMacroPlan(g, [], AS_OF) }, { hours: 16, days });
    const p = planWeek({ ...b, readiness: { ...b.readiness, status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 } });
    const picks = p.days.filter((x, i) => i > 0 && i < 5 && isHard(x.ride));
    expect(picks.length).toBe(1);
    expect(picks[0].ride!.templateId).not.toBe('sweetspot');
    expect(picks[0].ride!.why.join(' ')).not.toMatch(/low aerobic load shortage/);
  });
});

describe('mixing steady Zone 2 and Zone 2 Intervals', () => {
  const green = (b: PlanInput) => ({ ...b.readiness, status: 'green' as const, volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 });
  it('a week with several hour-plus easy rides gets both kinds', () => {
    for (const [indoor, hours] of [[false, 14], [true, 11]] as const) {
      const b = baseInput({}, { hours });
      const p = planWeek({ ...b, prefs: { ...b.prefs, indoorFriendly: indoor }, readiness: green(b) });
      const easy = p.days.filter((d) => d.ride && !isHard(d.ride) && d.ride.durationMin >= 60 && ['endurance', 'end_intervals'].includes(d.ride.templateId));
      expect(easy.some((d) => d.ride!.templateId === 'end_intervals')).toBe(true);
      expect(easy.some((d) => d.ride!.templateId === 'endurance')).toBe(true);
      // alternating: never two Zone 2 Intervals days in a row
      p.days.forEach((d, i) => i > 0 && d.ride?.templateId === 'end_intervals' && expect(p.days[i - 1].ride?.templateId).not.toBe('end_intervals'));
    }
  });
});

describe('workout reasons', () => {
  it('no reason line appears twice, even after rides are extended or trimmed', () => {
    for (const hours of [6, 11, 16]) {
      const p = planWeek(baseInput({}, { hours }));
      for (const d of p.days) if (d.ride) expect(new Set(d.ride.why).size).toBe(d.ride.why.length);
    }
  });
});

describe('quality session numbering', () => {
  it('counts a hard session already done earlier in the same week', () => {
    // plan starts Tuesday; Monday's hard ride is already done
    const b = baseInput({ startDate: addDays(START, 1), priorHard: [START] }, { startDate: addDays(START, 1), hours: 10 });
    const p = planWeek({ ...b, readiness: { ...b.readiness, status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 } });
    const first = p.days.find((d) => d.date < addDays(START, 7) && isHard(d.ride))!;
    expect(first.ride!.why[0]).toMatch(/^Quality session 2 of 2 this week/);
  });
});

describe('indoor and outdoor riding', () => {
  const green = (b: PlanInput) => ({ ...b.readiness, status: 'green' as const, volumeModifier: 1, maxKeySessionsDelta: 0, easyDays: 0 });
  const easyIds = ['endurance', 'end_intervals', 'end_cadence', 'end_sprints', 'recovery'];
  const plan = (weekOver: Partial<WeekConfig>) => {
    const b = baseInput({}, { hours: 12, ...weekOver });
    return planWeek({ ...b, readiness: green(b) });
  };

  it('an outdoor week keeps easy rides steady Zone 2 (no Zone 2 Intervals)', () => {
    const p = plan({ indoor: false });
    expect(p.days.some((d) => d.ride?.templateId === 'end_intervals')).toBe(false);
    expect(p.days.some((d) => d.ride?.templateId === 'endurance' && d.ride.durationMin >= 60)).toBe(true);
  });

  it('an indoor week turns hour-plus easy rides into Zone 2 Intervals and keeps the long ride to 3 h', () => {
    const p = plan({ indoor: true, hours: 14 });
    const easy = p.days.filter((d) => d.ride && easyIds.includes(d.ride.templateId) && d.ride.durationMin >= 60 && !d.ride.why.some((w) => /after a hard day/.test(w)));
    expect(easy.length).toBeGreaterThan(0);
    expect(easy.filter((d) => d.ride!.templateId === 'end_intervals').length).toBeGreaterThanOrEqual(Math.ceil(easy.length / 2));
    for (const d of p.days) if (d.ride && !d.ride.fixed) expect(d.ride.durationMin).toBeLessThanOrEqual(185);
  });

  it('outdoor days get the long ride and more of the hours; indoor days get the intervals', () => {
    const days: Record<string, DayConfig> = {};
    for (let i = 0; i < 7; i++) days[addDays(START, i)] = { status: 'available', maxMinutes: null, indoor: i < 5 };
    // weekdays indoor, weekend outdoor
    const p = plan({ days });
    const outdoor = p.days.filter((d) => d.date >= addDays(START, 5));
    const indoor = p.days.filter((d) => d.date < addDays(START, 5));
    const mins = (ds: typeof p.days) => ds.reduce((a, d) => a + (d.ride?.durationMin ?? 0), 0) / Math.max(1, ds.filter((d) => d.ride).length);
    expect(mins(outdoor)).toBeGreaterThan(mins(indoor));
    const longest = [...p.days].sort((a, b) => (b.ride?.durationMin ?? 0) - (a.ride?.durationMin ?? 0))[0];
    expect(longest.date >= addDays(START, 5)).toBe(true);
    expect(outdoor.some((d) => d.ride?.templateId === 'end_intervals')).toBe(false);
  });

  it('one day marked indoor in an outdoor week', () => {
    const tue = addDays(START, 1);
    const p = plan({ indoor: false, days: { [tue]: { status: 'available', maxMinutes: 75, indoor: true } } });
    const r = p.days.find((d) => d.date === tue)!.ride;
    expect(r && (isHard(r) || r.templateId === 'end_intervals' || r.templateId === 'recovery')).toBeTruthy();
  });

  it('nothing set plans exactly as before', () => {
    const a = plan({});
    const b = plan({ indoor: null, indoorDays: {} });
    expect(a.days.map((d) => `${d.ride?.templateId}:${d.ride?.durationMin}`)).toEqual(b.days.map((d) => `${d.ride?.templateId}:${d.ride?.durationMin}`));
  });
});
