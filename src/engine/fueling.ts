// On-bike fueling guidance following current sports-nutrition consensus:
// carbohydrate intake scaled to duration/intensity (30-60 g/h → 60-90 g/h → up to
// 90-120 g/h with glucose:fructose blends for trained guts), fluids with sodium,
// and carbohydrate + protein after hard/long sessions.
import type { PlannedWorkout } from './types';

export interface FuelTargets {
  /** carbs per hour while riding [low, high] g (0,0 = none needed) */
  carbsPerHour: [number, number];
  /** total carbs for the ride [low, high] g, from 20 min in */
  totalCarbs: [number, number];
  /** 750 ml bottles */
  bottles: number;
}

/** Numbers for the ride: the same tiers as the fueling text below. */
export function fuelTargets(w: Pick<PlannedWorkout, 'durationMin' | 'intensity' | 'category'>): FuelTargets {
  const d = w.durationMin;
  const hard = w.intensity === 'hard' || w.category === 'race' || w.category === 'group';
  const moderate = w.intensity === 'moderate';
  const cph: [number, number] =
    w.category === 'recovery' || (d <= 60 && !hard && !moderate) ? [0, 0] : d < 75 ? (hard || moderate ? [0, 30] : [0, 0]) : d <= 150 ? (hard ? [60, 90] : moderate ? [45, 75] : [30, 60]) : hard ? [80, 120] : [60, 90];
  const fedH = Math.max(0, d - 20) / 60;
  const r5 = (x: number) => Math.round(x / 5) * 5;
  return { carbsPerHour: cph, totalCarbs: [r5(cph[0] * fedH), r5(cph[1] * fedH)], bottles: Math.max(1, Math.round(d / 60)) };
}

/** "60-90 g carbs/h · 120-180 g total · 2 bottles" */
export function fuelSummary(t: FuelTargets): string {
  const carbs = t.carbsPerHour[1] === 0 ? 'No carbs needed' : t.carbsPerHour[0] === 0 ? `Up to ${t.carbsPerHour[1]} g carbs/h (optional)` : `${t.carbsPerHour[0]}-${t.carbsPerHour[1]} g carbs/h · ${t.totalCarbs[0]}-${t.totalCarbs[1]} g total`;
  return `${carbs} · ${t.bottles} bottle${t.bottles > 1 ? 's' : ''} (750 ml)`;
}

export function fuelingFor(w: PlannedWorkout, weightKg: number | null): string {
  return `${fuelSummary(fuelTargets(w))}. ${fuelingNotes(w, weightKg)}`;
}

function fuelingNotes(w: PlannedWorkout, weightKg: number | null): string {
  const d = w.durationMin;
  const hard = w.intensity === 'hard' || w.category === 'race' || w.category === 'group';
  const moderate = w.intensity === 'moderate';
  const recovery = weightKg ? ` Afterwards: ~${Math.round(weightKg * 1)} g carbs + ${Math.round(weightKg * 0.3)} g protein within 1-2 h.` : ' Afterwards: carbs + 20-40 g protein within 1-2 h.';

  if (w.category === 'recovery' || (d <= 60 && !hard && !moderate)) return 'Water is enough; normal meals around it.';
  if (d < 75) {
    return hard || moderate
      ? `Carb-rich meal 2-3 h before. During: water, optionally 20-30 g carbs.${hard ? recovery : ''}`
      : 'Water; a small carb snack is optional.';
  }
  if (d <= 150) {
    const g = hard ? '60-90' : moderate ? '45-75' : '30-60';
    return `Aim for ${g} g carbs/h from the first 20-30 min, 500-750 ml fluid/h with electrolytes.${hard || moderate ? recovery : ''}`;
  }
  return `${hard ? '80-120' : '60-90'} g carbs/h (glucose + fructose mixes allow >60 g/h — practise this to train your gut), 500-1000 ml fluid/h with 300-600 mg sodium/h in the heat.${recovery}`;
}
