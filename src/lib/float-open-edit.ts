/**
 * Temporary window during which a casino's table float may be saved while its
 * tables are open (casinos.float_open_edit_until). The database enforces the
 * same rule; this helper only decides whether the inputs are editable.
 */
export const isFloatOpenEditActive = (
  until: string | null | undefined,
  now: Date = new Date(),
): boolean => {
  if (!until) return false;
  const t = new Date(until).getTime();
  return Number.isFinite(t) && t > now.getTime();
};
