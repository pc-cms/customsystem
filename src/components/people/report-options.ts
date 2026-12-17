import { useCasino } from "@/lib/casino-context";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { peopleRpc } from "./people-api";

export type ReportOptions = {
  shared?: boolean;
  manager: boolean;
  hr: boolean;
  catalog?: string;
  codes: { code: string; label: string; explanation: string }[];
};

// Check again before a legacy upload. A form may have been open at cutover.
export async function checkJournalUpload(site: string) {
  const mode = await peopleRpc<ReportOptions|null>("cms_report_board", {p_casino:site});
  if (mode?.shared) throw new Error("Use CCTV Reports > New report for private photos.");
}

// Arusha ships the client. The board RPC still controls site and actor access.
export function useReportBuild(site: string) {
  const { activeCasino } = useCasino();
  return import.meta.env.VITE_CCTV_REPORT_INBOX === "true" ||
    (!!site && activeCasino?.id === site && activeCasino.code === "ARU");
}

export function useReportOptions(site: string) {
  const available = useReportBuild(site);
  const {user, roles} = useAuth();
  return useQuery({
    meta: { persist: false },
    queryKey: ["report-options",site,user?.id,roles],
    queryFn: () => peopleRpc<ReportOptions|null>("cms_report_board",{p_casino:site}),
    enabled: available && !!site && !!user, retry:false, staleTime:30000,
  });
}
