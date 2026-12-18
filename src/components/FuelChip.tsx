import { fuelTargets } from '../engine/fueling';
import type { PlannedWorkout } from '../engine/types';

/** 🍌 carbs and bottles for a ride that needs fuelling (nothing for short or easy rides, or other sports). */
export function FuelChip({ ride }: { ride: PlannedWorkout | null | undefined }) {
  if (!ride || (ride.sport ?? 'ride') !== 'ride') return null;
  const f = fuelTargets(ride);
  if (!(f.carbsPerHour[0] > 0 && f.carbsPerHour[1] > 0)) return null;
  return (
    <span className="chip" title={ride.fueling}>
      🍌 {f.totalCarbs[0]}–{f.totalCarbs[1]} g carbs · {f.bottles} bottle{f.bottles > 1 ? 's' : ''}
    </span>
  );
}
