type FloatSnapshot = {
  starting_float?: { grand_tzs?: number | string | null } | null;
  basic_float?: { opening_tzs?: number | string | null } | null;
};

/** Presentation only: the month's base is not the accumulated adjusted float. */
export function reportBasicFloat(snapshot: FloatSnapshot | null | undefined): number {
  return Number(snapshot?.starting_float?.grand_tzs ?? snapshot?.basic_float?.opening_tzs ?? 0);
}