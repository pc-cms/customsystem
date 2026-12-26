import {isHrOperator as hrOperatorRole} from "@/lib/hr-access";
import { lazy, Suspense, useEffect } from "react";
import ErrorBoundary from "@/components/ErrorBoundary";
import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { BrowserRouter, Route, Routes, Navigate, Outlet, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme";
import { DensityProvider } from "@/lib/density";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { CasinoProvider, useCasino, getSlugFromHostname } from "@/lib/casino-context";
import { BrandingProvider } from "@/lib/branding";
import { AppLayout } from "@/components/layout/AppLayout";
import { createIDBPersister } from "@/lib/query-persister";
import { usePrefetchCriticalData } from "@/hooks/use-prefetch";
import { useRealtimeSubscriptions } from "@/hooks/use-realtime";
import { useBusinessDayWatcher } from "@/hooks/use-business-day-watcher";
import { useIdleWeekMonthPrefetch } from "@/hooks/use-idle-prefetch";
import { useRequestMetricsCollector } from "@/hooks/use-request-metrics";
import { initSyncEngine } from "@/lib/sync-engine";
import { isJackpotTvPath, JACKPOT_TV_ROUTE, LEGACY_JACKPOT_TV_ROUTE, SHORT_JACKPOT_TV_ROUTE } from "@/lib/jackpot-tv-path";
import { clearSelectedPlayer } from "@/hooks/use-selected-player";
import Login from "@/pages/Login";
// CONTROL ROOM LAB (super_admin preview) — isolated presentation layer.
import { LabPeriodProvider } from "@/ui-lab/ControlRoomShell";
const OAuthConsent = lazy(() => import("@/pages/OAuthConsent"));
const LabHome = lazy(() => import("@/ui-lab/pages/LabHome"));
const LiveGameLab = lazy(() => import("@/ui-lab/pages/LiveGameLab"));
const TotalLab = lazy(() => import("@/ui-lab/pages/TotalLab"));
const MissChipsLab = lazy(() => import("@/ui-lab/pages/MissChipsLab"));
const DashboardLiveLab = lazy(() => import("@/ui-lab/pages/DashboardLiveLab"));
const DashboardReportLab = lazy(() => import("@/ui-lab/pages/DashboardReportLab"));
const WalletsLab = lazy(() => import("@/ui-lab/pages/WalletsLab"));
const DayClosingsLab = lazy(() => import("@/ui-lab/pages/DayClosingsLab"));
const MonthlyReportLab = lazy(() => import("@/ui-lab/pages/MonthlyReportLab"));
const Landing = lazy(() => import("@/pages/Landing"));
const PosLayout = lazy(() => import("@/pages/pos/PosLayout"));
const PosLogin = lazy(() => import("@/pages/pos/PosLogin"));
const PosWaiter = lazy(() => import("@/pages/pos/PosWaiter"));
const PosBar = lazy(() => import("@/pages/pos/PosBar"));
const PosManager = lazy(() => import("@/pages/pos/PosManager"));
const PosManagerMenu = lazy(() => import("@/pages/pos/PosManagerMenu"));
const PosManagerInventory = lazy(() => import("@/pages/pos/PosManagerInventory"));
const PosReports = lazy(() => import("@/pages/pos/PosReports"));
const PosCharges = lazy(() => import("@/pages/pos/PosCharges"));
const PosPurchases = lazy(() => import("@/pages/pos/PosPurchases"));
const PosManagerPricing = lazy(() => import("@/pages/pos/PosManagerPricing"));
const PosManagerStockCounts = lazy(() => import("@/pages/pos/PosManagerStockCounts"));
const PosShiftReconciliation = lazy(() => import("@/pages/pos/PosShiftReconciliation"));
const PosPlayerAnalytics = lazy(() => import("@/pages/pos/PosPlayerAnalytics"));
const PosManagerProblemOrders = lazy(() => import("@/pages/pos/PosManagerProblemOrders"));
const PosManagerLocations = lazy(() => import("@/pages/pos/PosManagerLocations"));
const PosManagerModifiers = lazy(() => import("@/pages/pos/PosManagerModifiers"));
const PosManagerRecipes = lazy(() => import("@/pages/pos/PosManagerRecipes"));
const PosManagerCogs = lazy(() => import("@/pages/pos/PosManagerCogs"));
const PosManagerStaffAccess = lazy(() => import("@/pages/pos/PosManagerStaffAccess"));


// Lazy-loaded pages — each becomes a separate chunk
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const BossDashboard = lazy(() => import("@/pages/BossDashboard"));
const BossPhoneDashboard = lazy(() => import("@/pages/BossPhoneDashboard"));

const PlayerProfile = lazy(() => import("@/pages/PlayerProfile"));
const Cage = lazy(() => import("@/pages/Cage"));
const Tables = lazy(() => import("@/pages/Tables"));
const Expenses = lazy(() => import("@/components/ExpensesRouter"));
const Logs = lazy(() => import("@/pages/Logs"));

const Pit = lazy(() => import("@/pages/Pit"));
const PitFlat = () => null; // referenced below as named imports
const BreaklistPage = lazy(() => import("@/pages/flat/PitFlat").then(m => ({ default: m.BreaklistPage })));
const PitRotaPage = lazy(() => import("@/pages/flat/PitFlat").then(m => ({ default: m.PitRotaPage })));
const PitAttendancePage = lazy(() => import("@/pages/flat/PitFlat").then(m => ({ default: m.PitAttendancePage })));
const DealersPage = lazy(() => import("@/pages/flat/PitFlat").then(m => ({ default: m.DealersPage })));
const StaffEmployeesPage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.StaffEmployeesPage })));
const EmployeePlaylist = lazy(() => import("@/pages/EmployeePlaylist"));
const RotaFloorPage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.RotaFloorPage })));
const RotaSecurityPage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.RotaSecurityPage })));
const RotaManagementPage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.RotaManagementPage })));
const RotaOfficePage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.RotaOfficePage })));
const AttendanceFloorPage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.AttendanceFloorPage })));
const AttendanceSecurityPage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.AttendanceSecurityPage })));
const AttendanceOfficePage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.AttendanceOfficePage })));
const AttendanceManagementPage = lazy(() => import("@/pages/flat/StaffFlat").then(m => ({ default: m.AttendanceManagementPage })));
const Groups = lazy(() => import("@/pages/Groups"));
const Reports = lazy(() => import("@/pages/Reports"));
const Admin = lazy(() => import("@/pages/Admin"));
const TablesFloatPage = lazy(() => import("@/pages/settings/TablesFloatPage"));
const SuperadminLicensePage = lazy(() => import("@/pages/admin/SuperadminLicensePage"));
const Staff = lazy(() => import("@/pages/Staff"));
// Finances/* routes have been removed. Everything financial lives under /office as flat tabs.
// The `@/pages/finances/*` files remain on disk because Office lazy-loads them internally.
const OfficePage = lazy(() => import("@/pages/office/OfficePage"));
const BudgetPage = lazy(() => import("@/pages/budget/BudgetPage"));
const Reception = lazy(() => import("@/pages/Reception"));
const StaffPresencePage = lazy(() => import("@/pages/People").then(m => ({ default: m.StaffPresencePage })));
const StaffCorrectionsPage = lazy(() => import("@/pages/People").then(m => ({ default: m.StaffCorrectionsPage })));
const DisciplinaryCasesPage = lazy(() => import("@/pages/People").then(m => ({ default: m.DisciplinaryCasesPage })));
const Guests = lazy(() => import("@/pages/Guests"));
const Blacklist = lazy(() => import("@/pages/Blacklist"));
const ImportReports = lazy(() => import("@/pages/ImportReports"));

const BankChecks = lazy(() => import("@/pages/BankChecks"));
const MissChips = lazy(() => import("@/pages/MissChips"));
const PokerTipsReport = lazy(() => import("@/pages/reports/PokerTipsReport"));
const FloorTipsReport = lazy(() => import("@/pages/reports/FloorTipsReport"));
const CancelledTransactions = lazy(() => import("@/pages/CancelledTransactions"));
const TableTracker = lazy(() => import("@/pages/TableTracker"));

const PlayerStatistics = lazy(() => import("@/pages/PlayerStatistics"));
const Cashless = lazy(() => import("@/pages/Cashless"));
const Transfers = lazy(() => import("@/pages/Transfers"));

const Incidents = lazy(() => import("@/pages/Incidents"));
const PitBook = lazy(() => import("@/pages/PitBook"));
const CloseShiftPage = lazy(() => import("@/pages/cage/CloseShiftPage"));
const RegisterPlayerPage = lazy(() => import("@/pages/cage/RegisterPlayerPage"));
const EditOpeningChipsPage = lazy(() => import("@/pages/cage/EditOpeningChipsPage"));
const EditReprintShiftPage = lazy(() => import("@/pages/EditReprintShiftPage"));
const CageClosingsPage = lazy(() => import("@/pages/cage/CageClosingsPage"));
const CageViewPage = lazy(() => import("@/pages/cage/CageViewPage"));
// ClosingsPage retired — merged into /reports (tabs: total, live, slots, expenses).
// DailyExpensesPage and SlotsExpenses removed — unified into /expenses.
const CageSlots = lazy(() => import("@/pages/CageSlots"));
const SlotsTipsCdPage = lazy(() => import("@/pages/cage/SlotsTipsCdPage"));
const PrintSlotsShiftPage = lazy(() => import("@/pages/cage-slots/PrintSlotsShiftPage"));
const PrintShiftPage = lazy(() => import("@/pages/cage/PrintShiftPage"));


const ExpensesApprovals = lazy(() => import("@/pages/ExpensesApprovals"));
const CloseTablesPage = lazy(() => import("@/pages/tables/CloseTablesPage"));
const MarketingCampaigns = lazy(() => import("@/pages/marketing/MarketingCampaigns"));
const MarketingCampaignDetail = lazy(() => import("@/pages/marketing/MarketingCampaignDetail"));
const CrmPlayers = lazy(() => import("@/pages/crm/CrmPlayers"));

const UserNewPage = lazy(() => import("@/pages/admin/UserNewPage"));
const UserEditPage = lazy(() => import("@/pages/admin/UserEditPage"));
const SyncQueuePage = lazy(() => import("@/pages/admin/SyncQueuePage"));
const PromoCodesPage = lazy(() => import("@/pages/admin/PromoCodesPage"));
const ShopCatalogPage = lazy(() => import("@/pages/admin/ShopCatalogPage"));
const ShopOrdersPage = lazy(() => import("@/pages/admin/ShopOrdersPage"));
const LotteriesPage = lazy(() => import("@/pages/admin/LotteriesPage"));
const PromoGrantsPage = lazy(() => import("@/pages/admin/PromoGrantsPage"));
const KycReviewsPage = lazy(() => import("@/pages/admin/KycReviewsPage"));
const AmBudgetPage = lazy(() => import("@/pages/admin/AmBudgetPage"));
const AmPerformancePage = lazy(() => import("@/pages/admin/AmPerformancePage"));
const PromoIssuanceReport = lazy(() => import("@/pages/reports/PromoIssuanceReport"));
const PromoRedemptionsReport = lazy(() => import("@/pages/reports/PromoRedemptionsReport"));
const PromoExpiryReport = lazy(() => import("@/pages/reports/PromoExpiryReport"));
const CashbackReport = lazy(() => import("@/pages/reports/CashbackReport"));
const AmBudgetReport = lazy(() => import("@/pages/reports/AmBudgetReport"));
const FmTopupsPage = lazy(() => import("@/pages/admin/FmTopupsPage"));
const MergePlayersPage = lazy(() => import("@/pages/admin/MergePlayersPage"));
const PromoCodesReport = lazy(() => import("@/pages/reports/PromoCodesReport"));
const LotterySalesReport = lazy(() => import("@/pages/reports/LotterySalesReport"));

const BlanksPage = lazy(() => import("@/pages/reports/BlanksPage"));
const GraphicsPage = lazy(() => import("@/pages/reports/GraphicsPage"));
const JackpotStudio = lazy(() => import("@/pages/JackpotStudio"));
const JackpotTV = lazy(() => import("@/pages/JackpotTV"));
const AceAnalytics = lazy(() => import("@/pages/analytics/AceAnalytics"));
const AceControl = lazy(() => import("@/pages/analytics/AceControl"));

const TipsAndBonuses = lazy(() => import("@/pages/TipsAndBonuses"));
const HrWorkspace = lazy(() => import("@/components/hr/HrWorkspace"));
const HrWarnings = lazy(() => import("@/pages/hr/Warnings"));
const HrAdvances = lazy(() => import("@/pages/hr/Advances"));
const StaffMaster = lazy(() => import("@/pages/StaffMaster"));
const AttendanceMonthly = lazy(() => import("@/pages/AttendanceMonthly"));
const Payroll = lazy(() => import("@/pages/Payroll"));
const PayrollPeriodPage = lazy(() => import("@/pages/payroll/PayrollPeriodPage"));
const PayrollDashboardPage = lazy(() => import("@/pages/payroll/PayrollDashboardPage"));
const PayrollSettingsPage = lazy(() => import("@/pages/payroll/PayrollSettingsPage"));
const PayrollBankExportPage = lazy(() => import("@/pages/payroll/PayrollBankExportPage"));
const StaffLoansPage = lazy(() => import("@/pages/payroll/StaffLoansPage"));

const NotFound = lazy(() => import("@/pages/NotFound"));
const ClubLayout = lazy(() => import("@/pages/club/ClubLayout"));
const ClubLanding = lazy(() => import("@/pages/club/ClubLanding"));
const LuckyPage = lazy(() => import("@/pages/lucky/LuckyPage"));
const ClubLogin = lazy(() => import("@/pages/club/ClubLogin"));
const ClubRegister = lazy(() => import("@/pages/club/ClubRegister"));
const ClubWallet = lazy(() => import("@/pages/club/ClubWallet"));
const ClubShop = lazy(() => import("@/pages/club/ClubShop"));
const ClubTickets = lazy(() => import("@/pages/club/ClubTickets"));
const ClubProfile = lazy(() => import("@/pages/club/ClubProfile"));
const ClubVerifyWizard = lazy(() => import("@/pages/club/ClubVerifyWizard"));
const ClubPrivacyPolicy = lazy(() => import("@/pages/club/legal/PrivacyPolicy"));
const ClubDataProtection = lazy(() => import("@/pages/club/legal/DataProtection"));
const ClubResponsibleGaming = lazy(() => import("@/pages/club/legal/ResponsibleGaming"));
const FirstRunWizard = lazy(() => import("@/pages/setup/FirstRunWizard"));
const LicenseStatusPage = lazy(() => import("@/pages/admin/LicenseStatusPage"));
const FleetOverviewPage = lazy(() => import("@/pages/admin/FleetOverviewPage"));
const CloneStatusPage = lazy(() => import("@/pages/admin/CloneStatusPage"));
const FleetActionsPage = lazy(() => import("@/pages/admin/FleetActionsPage"));
const CloudSnapshotsPage = lazy(() => import("@/pages/admin/CloudSnapshotsPage"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // SWR-Focus revalidation model (единая модель свежести для всей системы,
      // включая offline / local_primary):
      //   - staleTime 30s: короткое окно свежести, за пределами — refetch.
      //   - gcTime 24h: держим в кэше для мгновенного первого рендера + offline.
      //   - refetchOnMount 'always': переход на страницу всегда даёт свежие данные,
      //     но паинт мгновенный из кэша (stale-while-revalidate).
      //   - refetchOnWindowFocus true: возврат во вкладку/после сна = обновление.
      //   - refetchOnReconnect 'always': восстановление сети = одна волна refetch.
      //   - networkMode 'offlineFirst': критично для offline — при отсутствии сети
      //     запрос НЕ помечается как ошибочный, отдаётся кэш, повтор при reconnect.
      // Индивидуальные хуки могут переопределять (current-shift и т.п.).
      staleTime: 30_000,
      gcTime: 1000 * 60 * 60 * 24,
      refetchOnMount: "always",
      refetchOnWindowFocus: true,
      refetchOnReconnect: "always",
      retry: 2,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 15000),
      networkMode: "offlineFirst",
    },
    mutations: {
      // Мутации через offline-queue / sync-engine — оставляем offlineFirst,
      // чтобы кассир мог продолжать вводить транзакции без интернета.
      networkMode: "offlineFirst",
    },
  },
});



const persister = createIDBPersister();

// Loading spinner for lazy-loaded pages
const PageLoader = () => (
  <div className="flex items-center justify-center py-20">
    <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
  </div>
);

const FullScreenLoader = ({ label = "Loading CMS..." }: { label?: string }) => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <div className="text-center">
      <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-3" />
      <p className="text-muted-foreground font-mono text-sm">{label}</p>
    </div>
  </div>
);

// Route → access is now driven by the Permission Matrix (single source of truth).
// We resolve each route to a module key via `moduleKeyForRoute` and check the
// user's effective allow-list. Super admin bypasses. Routes with no module
// mapping (auxiliary screens) are not gated here.
import { moduleKeyForRoute as resolveRouteModule } from "@/lib/route-module-map";
import { useMyModulePermissions } from "@/hooks/use-module-permissions";
import { useLicense, hasModule as licenseHasModule } from "@/hooks/use-license";
import { UpgradeCard } from "@/components/license/ModuleGate";

// Legacy /pit?tab=… → flat /breaklist|/rota/live|/attendance/live|/dealers
const LegacyPitRedirect = () => {
  const tab = new URLSearchParams(useLocation().search).get("tab");
  const target =
    tab === "rota" ? "/rota/live" :
    tab === "attendance" ? "/attendance/live" :
    tab === "employee" ? "/dealers" :
    "/breaklist";
  return <Navigate to={target} replace />;
};

// Legacy /staff?tab=… or /floor?tab=… → flat /staff/employees|/rota/*|/attendance/*
const LegacyStaffRedirect = () => {
  const sp = new URLSearchParams(useLocation().search);
  const tab = sp.get("tab");
  const rawGroup = sp.get("group") || "floor";
  const group = ["floor", "security", "office", "management"].includes(rawGroup) ? rawGroup : "floor";
  let target = "/staff/employees";
  if (tab === "attendance") target = `/attendance/${group}`;
  else if (tab === "rota_floor") target = "/rota/floor";
  else if (tab === "rota_security") target = "/rota/security";
  else if (tab === "rota_office") target = "/rota/office";
  else if (tab === "rota_management") target = "/rota/management";
  return <Navigate to={target} replace />;
};

// Sidebar department groups (old bookmarks like /__dept:floor__) → that department's Rota.
const DeptGroupRedirect = () => {
  const m = useLocation().pathname.match(/__dept:(live|floor|security|office|management)__/);
  return <Navigate to={m ? `/rota/${m[1]}` : "/"} replace />;
};

const RoleGuard = ({ path, children }: { path: string; children: React.ReactNode }) => {
  const { roles, casinoId } = useAuth();
  const { activeCasino } = useCasino();
  const { data: allowedModules, isLoading, isError, error } = useMyModulePermissions();
  const license = useLicense();
  const isSuper = roles.includes("super_admin");

  const moduleKey = resolveRouteModule(path);
  const hrPath=/^\/(payroll(?:\/|$)|hr\/(advances|warnings)|staff\/(master|employees)|people\/(staff|cases)|attendance\/monthly)/.test(path);
  if(activeCasino?.code==="ARU" && !isSuper && hrPath &&
    (isError || roles.includes("surveillance") && !hrOperatorRole(roles))) return <Navigate to="/hr" replace/>;

  // License gate: applies to everyone including super_admin, EXCEPT for the
  // license management page itself and admin (so super_admin can always fix
  // an expired/missing license). Auxiliary routes without a module key are
  // ungated at the license layer too.
  if (moduleKey && !path.startsWith("/admin") && !licenseHasModule(license, moduleKey)) {
    return <UpgradeCard module={moduleKey} />;
  }

  if (isSuper) return <>{children}</>;

  // No mapping → not gated by matrix (auxiliary route)
  if (!moduleKey) return <>{children}</>;

  // Permission Matrix is a UI gate only; RLS remains the security boundary.
  // If the RPC/table is temporarily unavailable on an on-prem node, never leave
  // operators stuck on "Loading CMS..." forever — allow the screen to render and
  // let backend policies decide what data/actions are actually available.
  if (isError) {
    console.error("Module permissions failed", error);
    return <>{children}</>;
  }

  // Still loading → render nothing yet (avoid flicker / wrong redirect)
  if (isLoading || allowedModules === undefined) return <FullScreenLoader />;

  const financeCorrections = path === "/people/staff/corrections"
    && roles.includes("finance_manager") && allowedModules.has("staff_master");
  const arushaHrIncidents = path === "/incidents" && activeCasino?.code === "ARU" &&
    activeCasino.id === casinoId && roles.includes("hr") &&
    licenseHasModule(license, "disciplinary_cases") && allowedModules.has("disciplinary_cases");
  if (!allowedModules.has(moduleKey) && !financeCorrections && !arushaHrIncidents) {
    const fallback = roles.includes("boss") ? "/boss-dashboard" : roles.includes("cashier") ? "/cage" : roles.includes("cashier_slots") ? "/cage-slots" : "/";
    const target = path === "/" ? fallback : "/";
    // Prevent infinite redirect loop when the fallback itself is not allowed
    // (e.g. user lacks Dashboard module → "/" → "/" → replaceState storm).
    if (target === path) {
      return (
        <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center gap-2">
          <h2 className="text-lg font-bold">No access</h2>
          <p className="text-sm text-muted-foreground max-w-md">
            Your account does not have permission to view any module on this casino.
            Please contact a manager.
          </p>
        </div>
      );
    }
    return <Navigate to={target} replace />;
  }
  return <>{children}</>;
};

const getDefaultRoute = (roles: string[]) => {
  // POS-only users go straight to the POS app
  const isPosOnly = (roles.includes("pos_waiter") || roles.includes("pos_bartender") || roles.includes("pos_manager"))
    && !roles.some(r => ["manager","pit","cashier","reception","finance_manager","surveillance","super_admin","hr","shift_manager","cashier_slots"].includes(r));
  if (isPosOnly) {
    if (roles.includes("pos_bartender") && !roles.includes("pos_waiter")) return "/pos/bar";
    if (roles.includes("pos_manager") && !roles.includes("pos_waiter")) return "/pos/manager";
    return "/pos/waiter";
  }
  if (roles.includes("super_admin")) return "/admin";
  // Security-only users on premier will be handled by CCTV mode, but default route still needed
  if (roles.includes("surveillance") && !roles.some(r => ["manager", "pit", "cashier", "reception", "finance_manager", "super_admin", "hr"].includes(r))) {
    return "/";
  }
  if (roles.includes("hr") && !roles.some(r => ["manager", "pit", "cashier", "reception", "finance_manager", "surveillance", "super_admin"].includes(r))) {
    return "/staff/master";
  }
  if (roles.includes("reception") && !roles.some(r => ["manager", "pit", "cashier", "finance_manager", "surveillance", "super_admin", "hr"].includes(r))) {
    return "/reception";
  }
  if (roles.includes("cashier") && !roles.some(r => ["manager", "pit", "reception", "finance_manager", "surveillance", "super_admin", "hr", "cashier_slots"].includes(r))) {
    return "/cage";
  }
  if (roles.includes("cashier_slots") && !roles.some(r => ["manager", "pit", "reception", "finance_manager", "surveillance", "super_admin", "hr", "cashier"].includes(r))) {
    return "/cage-slots";
  }
  return "/";
};

/**
 * CONTROL ROOM LAB guard — super_admin only. Everyone else is redirected home.
 * The lab is a read-only presentation preview; it renders no mutation controls.
 */
const LabGuard = () => {
  const { roles, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!roles.includes("super_admin")) return <Navigate to="/" replace />;
  return (
    <LabPeriodProvider>
      <Suspense fallback={<FullScreenLoader />}>
        <Outlet />
      </Suspense>
    </LabPeriodProvider>
  );
};

const ProtectedRoutes = () => {
  const { user, loading } = useAuth();



  // Expose queryClient to auth-context (which lives outside QueryClientProvider
  // in the tree) so signOut / user-change can wipe cache without prop drilling.
  useEffect(() => {
    (window as any).__reactQueryClient = queryClient;
  }, []);

  // Prefetch critical data in background
  usePrefetchCriticalData();

  // One module-aware realtime channel per casino. Keeping a single global
  // subscription layer avoids duplicate events and duplicate query refreshes.
  useRealtimeSubscriptions();

  // Flush locally aggregated request metrics in small background batches.
  useRequestMetricsCollector();

  // Detect business-day rollover (07:00 EAT) and invalidate stale "today" caches.
  useBusinessDayWatcher();

  // Неделя/месяц прогреваются в фоне, в простое браузера — экраны за сегодня
  // при этом не ждут ничего лишнего.
  useIdleWeekMonthPrefetch();

  // Initialize offline sync engine on mount
  useEffect(() => { initSyncEngine(); }, []);


  // M8: Staggered refetch after reconnect. The critical operational queries
  // are invalidated one at a time (250ms apart) so a flaky link doesn't get
  // hit by 30+ parallel requests the instant it comes back up.
  useEffect(() => {
    const KEYS = [
      "shifts", "transactions", "cage-transfers", "cash-counts",
      "visits", "active-players", "gaming-tables", "chip-snapshots",
      "chip-snapshots-full", "table-tracker", "dashboard-table-results",
      "shift-table-adjustments", "effective-business-date",
    ];
    const onReconnect = async () => {
      for (const k of KEYS) {
        queryClient.invalidateQueries({ queryKey: [k] });
        await new Promise((r) => setTimeout(r, 250));
      }
    };
    window.addEventListener("cms:reconnected", onReconnect);
    return () => window.removeEventListener("cms:reconnected", onReconnect);
  }, []);

  // Refresh actively-mounted queries when the tab becomes visible or the
  // network comes back. This guarantees Pit-Boss / Manager screens are fresh
  // after wake-from-sleep, tab-switch, or a hard reload without requiring
  // the user to navigate or press refresh.
  useEffect(() => {
    const refreshActive = () => {
      queryClient.invalidateQueries({ refetchType: "active" });
    };
    const onVis = () => { if (document.visibilityState === "visible") refreshActive(); };
    window.addEventListener("online", refreshActive);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("online", refreshActive);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  if (loading) {
    return <FullScreenLoader />;
  }
  if (!user) return <Navigate to="/login" replace />;


  return (
    <ErrorBoundary>
      <Routes>
        {/* CONTROL ROOM LAB — isolated design preview, super_admin only, read-only.
            Rendered outside AppLayout so it never inherits production chrome. */}
        <Route path="/ui-lab" element={<LabGuard />}>
          <Route index element={<LabHome />} />
          <Route path="statistics/live-game" element={<LiveGameLab />} />
          <Route path="statistics/total" element={<TotalLab />} />
          <Route path="statistics/miss-chips" element={<MissChipsLab />} />
          <Route path="dashboard/live" element={<DashboardLiveLab />} />
          <Route path="dashboard/report" element={<DashboardReportLab />} />
          <Route path="office/wallets" element={<WalletsLab />} />
          <Route path="office/day-closings" element={<DayClosingsLab />} />
          <Route path="office/monthly-report" element={<MonthlyReportLab />} />
        </Route>

        <Route element={<AppLayout />}>

          <Route path="/" element={<RoleGuard path="/"><Dashboard /></RoleGuard>} />
          <Route path="/boss-dashboard" element={<RoleGuard path="/boss-dashboard"><ErrorBoundary><BossDashboard /></ErrorBoundary></RoleGuard>} />
          <Route path="/boss-phone" element={<RoleGuard path="/boss-phone"><ErrorBoundary><BossPhoneDashboard /></ErrorBoundary></RoleGuard>} />

          <Route path="/players" element={<Navigate to="/player-statistics" replace />} />
          <Route path="/players/:id" element={<RoleGuard path="/players/:id"><PlayerProfile /></RoleGuard>} />
          
          <Route path="/cage" element={<RoleGuard path="/cage"><ErrorBoundary><Cage /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage/view" element={<RoleGuard path="/cage/view"><ErrorBoundary><CageViewPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage/close-shift" element={<RoleGuard path="/cage"><ErrorBoundary><CloseShiftPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage/closings" element={<Navigate to="/reports?tab=live" replace />} />
          <Route path="/closings" element={<Navigate to="/reports?tab=total" replace />} />
          <Route path="/cage/shift/:id/edit-opening" element={<RoleGuard path="/cage"><ErrorBoundary><EditOpeningChipsPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage/shift/:id/edit-reprint" element={<RoleGuard path="/reports"><ErrorBoundary><EditReprintShiftPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage/print/:shiftId" element={<RoleGuard path="/cage"><ErrorBoundary><PrintShiftPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage-slots" element={<RoleGuard path="/cage-slots"><ErrorBoundary><CageSlots /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage-slots/cashless" element={<Navigate to="/cashless" replace />} />
          <Route path="/cage-slots/transfers" element={<Navigate to="/transfers" replace />} />
          <Route path="/cage-slots/tips" element={<RoleGuard path="/cage-slots"><ErrorBoundary><SlotsTipsCdPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/cage-slots/expenses" element={<Navigate to="/expenses" replace />} />
          <Route path="/cage-slots/report/:id" element={<Navigate to="/reports?tab=slots" replace />} />
          <Route path="/cage-slots/print/:shiftId" element={<RoleGuard path="/cage-slots"><ErrorBoundary><PrintSlotsShiftPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/players/register" element={<RoleGuard path="/reception"><ErrorBoundary><RegisterPlayerPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/expenses/approvals" element={<RoleGuard path="/expenses/approvals"><ErrorBoundary><ExpensesApprovals /></ErrorBoundary></RoleGuard>} />
          <Route path="/reception" element={<RoleGuard path="/reception"><Reception /></RoleGuard>} />
          <Route path="/guests" element={<RoleGuard path="/guests"><Guests /></RoleGuard>} />
          
          <Route path="/blacklist" element={<RoleGuard path="/blacklist"><Blacklist /></RoleGuard>} />
          <Route path="/tables" element={<RoleGuard path="/tables"><Tables /></RoleGuard>} />
          <Route path="/tables/close" element={<RoleGuard path="/tables"><ErrorBoundary><CloseTablesPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/active-players" element={<Navigate to="/player-statistics" replace />} />
          <Route path="/player-statistics" element={<RoleGuard path="/player-statistics"><PlayerStatistics /></RoleGuard>} />
          <Route path="/player-tracker" element={<Navigate to="/player-statistics" replace />} />
          <Route path="/table-tracker" element={<RoleGuard path="/table-tracker"><TableTracker /></RoleGuard>} />
          <Route path="/tables/analytics" element={<Navigate to="/table-tracker" replace />} />
          <Route path="/expenses" element={<RoleGuard path="/expenses"><Expenses /></RoleGuard>} />
          <Route path="/expenses/daily" element={<Navigate to="/expenses" replace />} />
          <Route path="/cashless" element={<RoleGuard path="/cashless"><Cashless /></RoleGuard>} />
          <Route path="/transfers" element={<RoleGuard path="/transfers"><Transfers /></RoleGuard>} />
          {/* Phase 2 flat URLs — Pit (Live Game) */}
          <Route path="/breaklist" element={<RoleGuard path="/breaklist"><ErrorBoundary><BreaklistPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/rota/live" element={<RoleGuard path="/rota/live"><ErrorBoundary><PitRotaPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/attendance/live" element={<RoleGuard path="/attendance/live"><ErrorBoundary><PitAttendancePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/dealers" element={<RoleGuard path="/dealers"><ErrorBoundary><DealersPage /></ErrorBoundary></RoleGuard>} />

          {/* Phase 2 flat URLs — Floor Staff */}
          <Route path="/staff/employees" element={<RoleGuard path="/staff/employees"><ErrorBoundary><StaffEmployeesPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/staff/playlist" element={<RoleGuard path="/staff/playlist"><ErrorBoundary><EmployeePlaylist /></ErrorBoundary></RoleGuard>} />
          <Route path="/rota/floor" element={<RoleGuard path="/rota/floor"><ErrorBoundary><RotaFloorPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/rota/security" element={<RoleGuard path="/rota/security"><ErrorBoundary><RotaSecurityPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/rota/management" element={<RoleGuard path="/rota/management"><ErrorBoundary><RotaManagementPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/rota/office" element={<RoleGuard path="/rota/office"><ErrorBoundary><RotaOfficePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/attendance/floor" element={<RoleGuard path="/attendance/floor"><ErrorBoundary><AttendanceFloorPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/attendance/security" element={<RoleGuard path="/attendance/security"><ErrorBoundary><AttendanceSecurityPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/attendance/office" element={<RoleGuard path="/attendance/office"><ErrorBoundary><AttendanceOfficePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/attendance/management" element={<RoleGuard path="/attendance/management"><ErrorBoundary><AttendanceManagementPage /></ErrorBoundary></RoleGuard>} />

          {/* Legacy → flat-URL redirects (keep bookmarks alive) */}
          <Route path="/pit" element={<LegacyPitRedirect />} />
          <Route path="/staff" element={<LegacyStaffRedirect />} />
          <Route path="/floor" element={<LegacyStaffRedirect />} />
          {["live", "floor", "security", "office", "management"].map((k) => (
            <Route key={k} path={`/__dept:${k}__`} element={<DeptGroupRedirect />} />
          ))}
          <Route path="/staff-master" element={<Navigate to="/staff/master" replace />} />
          <Route path="/groups" element={<RoleGuard path="/groups"><Groups /></RoleGuard>} />
          {/* All finance surfaces live under /office as flat tabs. /finances/* routes are removed. */}
          <Route path="/office" element={<RoleGuard path="/office"><ErrorBoundary><OfficePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/budget" element={<RoleGuard path="/office"><ErrorBoundary><BudgetPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/reports" element={<RoleGuard path="/reports"><Reports /></RoleGuard>} />
          <Route path="/stats" element={<Navigate to="/player-statistics" replace />} />
          <Route path="/logs" element={<RoleGuard path="/logs"><Logs /></RoleGuard>} />
          <Route path="/settings/tables-float" element={<RoleGuard path="/settings/tables-float"><ErrorBoundary><TablesFloatPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin" element={<RoleGuard path="/admin"><Admin /></RoleGuard>} />
          <Route path="/superadmin/license" element={<RoleGuard path="/admin"><ErrorBoundary><SuperadminLicensePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/license" element={<Navigate to="/superadmin/license" replace />} />
          <Route path="/admin/users/new" element={<RoleGuard path="/admin"><ErrorBoundary><UserNewPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/users/:id/edit" element={<RoleGuard path="/admin"><ErrorBoundary><UserEditPage /></ErrorBoundary></RoleGuard>} />
          
          <Route path="/admin/sync-queue" element={<RoleGuard path="/admin"><ErrorBoundary><SyncQueuePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/promo-codes" element={<RoleGuard path="/admin/promo-codes"><ErrorBoundary><PromoCodesPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/shop" element={<RoleGuard path="/admin/shop"><ErrorBoundary><ShopCatalogPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/shop/orders" element={<RoleGuard path="/admin/shop/orders"><ErrorBoundary><ShopOrdersPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/lotteries" element={<RoleGuard path="/admin/lotteries"><ErrorBoundary><LotteriesPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/promo-grants" element={<RoleGuard path="/admin/promo-grants"><ErrorBoundary><PromoGrantsPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/kyc" element={<RoleGuard path="/admin/kyc"><ErrorBoundary><KycReviewsPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/am-budget" element={<RoleGuard path="/admin/am-budget"><ErrorBoundary><AmBudgetPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/am-performance" element={<RoleGuard path="/admin/am-performance"><ErrorBoundary><AmPerformancePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/merge-players" element={<ErrorBoundary><MergePlayersPage /></ErrorBoundary>} />
          <Route path="/reports/promo-issuance" element={<ErrorBoundary><PromoIssuanceReport /></ErrorBoundary>} />
          <Route path="/reports/promo-redemptions" element={<ErrorBoundary><PromoRedemptionsReport /></ErrorBoundary>} />
          <Route path="/reports/promo-expiry" element={<ErrorBoundary><PromoExpiryReport /></ErrorBoundary>} />
          <Route path="/reports/cashback" element={<ErrorBoundary><CashbackReport /></ErrorBoundary>} />
          <Route path="/reports/am-budget" element={<RoleGuard path="/admin"><ErrorBoundary><AmBudgetReport /></ErrorBoundary></RoleGuard>} />
          <Route path="/admin/fm-topups" element={<RoleGuard path="/admin"><ErrorBoundary><FmTopupsPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/reports/promo-codes" element={<ErrorBoundary><PromoCodesReport /></ErrorBoundary>} />
          <Route path="/reports/lottery-sales" element={<ErrorBoundary><LotterySalesReport /></ErrorBoundary>} />

          <Route path="/reports/blanks" element={<RoleGuard path="/reports/blanks"><ErrorBoundary><BlanksPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/reports/graphics" element={<RoleGuard path="/reports/graphics"><ErrorBoundary><GraphicsPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/jackpot-studio" element={<RoleGuard path="/jackpot-studio"><ErrorBoundary><JackpotStudio /></ErrorBoundary></RoleGuard>} />
          <Route path="/analytics/ace" element={<RoleGuard path="/analytics/ace"><ErrorBoundary><AceAnalytics /></ErrorBoundary></RoleGuard>} />
          <Route path="/analytics/ace-control" element={<RoleGuard path="/analytics/ace-control"><ErrorBoundary><AceControl /></ErrorBoundary></RoleGuard>} />


          <Route path="/import-reports" element={<RoleGuard path="/import-reports"><ImportReports /></RoleGuard>} />
          <Route path="/table-results" element={<Navigate to="/reports?tab=table-results" replace />} />
          <Route path="/bank-checks" element={<RoleGuard path="/bank-checks"><BankChecks /></RoleGuard>} />
          <Route path="/miss-chips" element={<RoleGuard path="/miss-chips"><MissChips /></RoleGuard>} />
          <Route path="/cancelled-transactions" element={<RoleGuard path="/cancelled-transactions"><CancelledTransactions /></RoleGuard>} />
          <Route path="/weekly-bonus" element={<Navigate to="/tips-and-bonuses?tab=weekly" replace />} />
          <Route path="/monthly-tips" element={<Navigate to="/tips-and-bonuses?tab=monthly" replace />} />
          <Route path="/tips-and-bonuses" element={<RoleGuard path="/tips-and-bonuses"><ErrorBoundary><TipsAndBonuses /></ErrorBoundary></RoleGuard>} />
          <Route path="/hr" element={<ErrorBoundary><HrWorkspace /></ErrorBoundary>} />
          <Route path="/hr/warnings" element={<RoleGuard path="/hr/warnings"><ErrorBoundary><HrWarnings /></ErrorBoundary></RoleGuard>} />
          <Route path="/hr/advances" element={<RoleGuard path="/hr/advances"><ErrorBoundary><HrAdvances /></ErrorBoundary></RoleGuard>} />

          <Route path="/reports/miss-chips" element={<Navigate to="/miss-chips" replace />} />
          {/* Legacy report URLs land on the Tips ledger (tabs poker/floor removed 2026-09-01). */}
          <Route path="/reports/poker-tips" element={<Navigate to="/tips-and-bonuses?tab=tips" replace />} />
          <Route path="/reports/floor-tips" element={<Navigate to="/tips-and-bonuses?tab=tips" replace />} />
          <Route path="/incidents" element={<RoleGuard path="/incidents"><ErrorBoundary><Incidents /></ErrorBoundary></RoleGuard>} />
          <Route path="/people/staff" element={<RoleGuard path="/people/staff"><ErrorBoundary><StaffPresencePage /></ErrorBoundary></RoleGuard>} />
          <Route path="/people/staff/corrections" element={<RoleGuard path="/people/staff/corrections"><ErrorBoundary><StaffCorrectionsPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/people/cases" element={<RoleGuard path="/people/cases"><ErrorBoundary><DisciplinaryCasesPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/pitbook" element={<RoleGuard path="/pitbook"><ErrorBoundary><PitBook /></ErrorBoundary></RoleGuard>} />
          <Route path="/staff/master" element={<RoleGuard path="/staff/master"><ErrorBoundary><StaffMaster /></ErrorBoundary></RoleGuard>} />
          <Route path="/attendance/monthly" element={<RoleGuard path="/attendance/monthly"><ErrorBoundary><AttendanceMonthly /></ErrorBoundary></RoleGuard>} />
          <Route path="/payroll" element={<RoleGuard path="/payroll"><ErrorBoundary><Payroll /></ErrorBoundary></RoleGuard>} />
          <Route path="/payroll/dashboard" element={<RoleGuard path="/payroll/dashboard"><ErrorBoundary><PayrollDashboardPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/payroll/settings" element={<RoleGuard path="/payroll/settings"><ErrorBoundary><PayrollSettingsPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/payroll/bank-export" element={<RoleGuard path="/payroll/bank-export"><ErrorBoundary><PayrollBankExportPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/payroll/loans" element={<RoleGuard path="/payroll/loans"><ErrorBoundary><StaffLoansPage /></ErrorBoundary></RoleGuard>} />

          <Route path="/payroll/:id" element={<RoleGuard path="/payroll/:id"><ErrorBoundary><PayrollPeriodPage /></ErrorBoundary></RoleGuard>} />
          <Route path="/marketing" element={<Navigate to="/marketing/campaigns" replace />} />
          <Route path="/marketing/campaigns" element={<RoleGuard path="/marketing/campaigns"><ErrorBoundary><MarketingCampaigns /></ErrorBoundary></RoleGuard>} />
          <Route path="/marketing/campaigns/:id" element={<RoleGuard path="/marketing/campaigns/:id"><ErrorBoundary><MarketingCampaignDetail /></ErrorBoundary></RoleGuard>} />
          <Route path="/crm" element={<Navigate to="/crm/players" replace />} />
          <Route path="/crm/players" element={<RoleGuard path="/crm/players"><ErrorBoundary><CrmPlayers /></ErrorBoundary></RoleGuard>} />
        </Route>
        <Route path="*" element={<Suspense fallback={<PageLoader />}><NotFound /></Suspense>} />
      </Routes>
    </ErrorBoundary>
  );
};

const PlayerPreviewRouteReset = () => {
  const location = useLocation();

  useEffect(() => {
    clearSelectedPlayer();
  }, [location.pathname]);

  return null;
};

const safeNextPath = (): string | null => {
  const n = new URLSearchParams(window.location.search).get("next");
  return n && n.startsWith("/") && !n.startsWith("//") ? n : null;
};

const AppRoutes = () => {
  const { user, loading, roles } = useAuth();
  const location = useLocation();
  const detectedSlug = getSlugFromHostname();

  // Root domain → landing page (no auth required)
  if (detectedSlug === "__landing__") {
    return (
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/lucky" element={<LuckyPage />} />
          <Route path="*" element={<Landing />} />
        </Routes>
      </Suspense>
    );
  }

  // club.casinosystem.app → Premier Club PWA only (no staff app)
  if (detectedSlug === "__club__") {
    return (
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route element={<ClubLayout />}>
            <Route path="/" element={<ClubLanding />} />
            <Route path="/club" element={<Navigate to="/" replace />} />
            <Route path="/club/login" element={<ClubLogin />} />
            <Route path="/club/register" element={<ClubRegister />} />
            <Route path="/club/wallet" element={<ClubWallet />} />
            <Route path="/club/shop" element={<ClubShop />} />
            <Route path="/club/tickets" element={<ClubTickets />} />
            <Route path="/club/profile" element={<ClubProfile />} />
            <Route path="/club/verify" element={<ClubVerifyWizard />} />
            <Route path="/club/privacy" element={<ClubPrivacyPolicy />} />
            <Route path="/club/data-protection" element={<ClubDataProtection />} />
            <Route path="/club/responsible-gaming" element={<ClubResponsibleGaming />} />
          </Route>
          <Route path="/lucky" element={<LuckyPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />

        </Routes>
      </Suspense>
    );
  }

  if (isJackpotTvPath(location.pathname)) {
    const player = <ErrorBoundary><JackpotTV /></ErrorBoundary>;
    return (
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path={JACKPOT_TV_ROUTE} element={player} />
          <Route path={LEGACY_JACKPOT_TV_ROUTE} element={player} />
          <Route path={SHORT_JACKPOT_TV_ROUTE} element={player} />
          <Route path="*" element={<main className="fixed inset-0 grid place-items-center bg-black text-white/60">Screen unavailable</main>} />
        </Routes>
      </Suspense>
    );
  }

  if (loading) return <FullScreenLoader label="Restoring session..." />;
  const defaultRoute = user ? getDefaultRoute(roles) : "/";
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/lucky" element={<LuckyPage />} />
        <Route path="/pos/login" element={<PosLogin />} />
        <Route element={<ClubLayout />}>
          <Route path="/club" element={<Navigate to="/club/login" replace />} />
          <Route path="/club/login" element={<ClubLogin />} />
          <Route path="/club/register" element={<ClubRegister />} />
          <Route path="/club/wallet" element={<ClubWallet />} />
          <Route path="/club/shop" element={<ClubShop />} />
          <Route path="/club/tickets" element={<ClubTickets />} />
          <Route path="/club/profile" element={<ClubProfile />} />
          <Route path="/club/verify" element={<ClubVerifyWizard />} />
          <Route path="/club/privacy" element={<ClubPrivacyPolicy />} />
          <Route path="/club/data-protection" element={<ClubDataProtection />} />
          <Route path="/club/responsible-gaming" element={<ClubResponsibleGaming />} />
        </Route>
        <Route path="/pos" element={<PosLayout />}>
          <Route index element={<Navigate to="/pos/waiter" replace />} />
          <Route path="waiter" element={<PosWaiter />} />
          <Route path="bar" element={<PosBar />} />
          <Route path="manager" element={<PosManager />} />
          <Route path="manager/menu" element={<PosManagerMenu />} />
          <Route path="manager/inventory" element={<PosManagerInventory />} />
          <Route path="manager/pricing" element={<PosManagerPricing />} />
          <Route path="manager/stock-counts" element={<PosManagerStockCounts />} />
          <Route path="manager/shift-reconciliation" element={<PosShiftReconciliation />} />
          <Route path="manager/player-analytics" element={<PosPlayerAnalytics />} />
          <Route path="manager/problem-orders" element={<PosManagerProblemOrders />} />
          <Route path="manager/locations" element={<PosManagerLocations />} />
          <Route path="manager/modifiers" element={<PosManagerModifiers />} />
          <Route path="manager/recipes" element={<PosManagerRecipes />} />
          <Route path="manager/cogs" element={<PosManagerCogs />} />
          <Route path="manager/staff-access" element={<PosManagerStaffAccess />} />

          <Route path="reports" element={<PosReports />} />
          <Route path="charges" element={<PosCharges />} />
          <Route path="purchases" element={<PosPurchases />} />
        </Route>
        <Route path="/setup" element={<FirstRunWizard />} />
        <Route path="/admin/license" element={<LicenseStatusPage />} />
        <Route path="/admin/fleet" element={<FleetOverviewPage />} />
        <Route path="/admin/fleet/clones" element={<CloneStatusPage />} />
        <Route path="/admin/fleet/actions" element={<FleetActionsPage />} />
        <Route path="/admin/cloud-snapshots" element={<CloudSnapshotsPage />} />
        <Route path="/.lovable/oauth/consent" element={<OAuthConsent />} />
        <Route path="/login" element={user ? <Navigate to={safeNextPath() ?? defaultRoute} replace /> : <Login />} />
        <Route path="/*" element={<ProtectedRoutes />} />

      </Routes>
    </Suspense>
  );
};

const App = () => (
  <ThemeProvider>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: 1000 * 60 * 60 * 24, // 24h
        buster: "v11-private-payroll-bank-cache",
        dehydrateOptions: {
          // Skip queries whose data is a Map/Set — JSON dehydration loses them.
          // Also skip high-churn live tables: persisting these to IndexedDB on
          // every Realtime/write event made installed PWAs slower than Chrome
          // tabs on some PCs, and restored stale Chip Counts between accounts.
          shouldDehydrateQuery: (q) => {
            const key = q.queryKey[0];
            if (typeof key === "string" && [
              "employees", "payroll_entries", "payroll_bank_export", "pay-check", "pay-check-actual", "payroll-plan-review",
              "hr-profile", "hr-overview", "hr-month", "hr-enabled", "hr-numbers", "hr-cctv",
              "chip-snapshots", "chip-snapshots-full", "table-tracker",
              "breaklist", "casino-visits-live", "casino_visits",
              "client_sessions", "transactions", "effective-business-date",
              "dashboard-table-results", "shift-table-adjustments", "boss-monthly-report",
              // Lottery reports mix recorded days with a live estimate: never restore them from disk.
              "lottery-week-report", "lottery-rules",
            ].includes(key)) return false;
            const d = q.state.data;
            if (d instanceof Map || d instanceof Set) return false;
            return q.state.status === "success";
          },
        },
      }}
    >
      <TooltipProvider>
        <AuthProvider>
          <DensityProvider>
            <CasinoProvider>
              <BrandingProvider>
                <Toaster />
                <Sonner />
                <BrowserRouter>
                  <PlayerPreviewRouteReset />
                  <AppRoutes />
                </BrowserRouter>
              </BrandingProvider>
            </CasinoProvider>
          </DensityProvider>
        </AuthProvider>
      </TooltipProvider>
    </PersistQueryClientProvider>
  </ThemeProvider>
);

export default App;
