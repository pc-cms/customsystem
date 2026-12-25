/** Staff administration roles approved by the owner. Casino scope is enforced by each RPC. */
export const HR_OPERATOR_ROLES = [
  "manager", "shift_manager", "finance_manager", "general_manager", "boss", "super_admin", "hr",
] as const;
export const isHrOperator = (roles: readonly string[]) =>
  roles.some(role => (HR_OPERATOR_ROLES as readonly string[]).includes(role));
