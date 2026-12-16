import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { useMyModulePermissions } from "@/hooks/use-module-permissions";
import { StudioEditor } from "@/features/jackpot-studio/Editor";

export default function JackpotStudio() {
  const { roles, casinoId, primaryCasinoId, session, user } = useAuth();
  const { activeCasino } = useCasino();
  const permissions = useMyModulePermissions();
  const allowed = roles.includes("super_admin") ||
    (roles.includes("finance_manager") && !permissions.isError && permissions.data?.has("finance_review"));
  if (!user || !session || !casinoId || casinoId !== primaryCasinoId || casinoId !== activeCasino?.id || !allowed)
    return <p role="alert">Jackpot Studio is available to authorized staff in their own casino.</p>;
  return <StudioEditor key={casinoId + user.id} site={casinoId} casino={activeCasino.name} />;
}
