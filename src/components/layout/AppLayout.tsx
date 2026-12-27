import "./desktop.css";
import { StaffNavigation } from "../hr/StaffNavigation";
import { Suspense, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { AppSidebar } from "./AppSidebar";
// useRealtimeSubscriptions intentionally not imported — mounted in App.tsx only.
import { useIsMobile } from "@/hooks/use-mobile";
import { MobileHeader } from "./AppSidebar";
import { PWAUpdateNotification } from "@/components/PWAUpdateNotification";
import { LocalServerBadge } from "@/components/LocalServerBadge";
import { OfflineBanner } from "@/components/OfflineBanner";
import { UnclosedDayBanner } from "@/components/pit/UnclosedDayBanner";

import { LicenseBanner } from "@/components/box/LicenseBanner";

import { PageSkeleton } from "@/components/ui/skeleton";
import { V2Scope } from "@/v2/V2Scope";

import { cn } from "@/lib/utils";

// Suspense fallback while a lazy route chunk loads. Skeleton (layout-aware)
// feels much faster than a centered spinner because the page structure
// is already painted by the time data arrives.
const PageLoader = () => <PageSkeleton />;

// Routes that need full-bleed width (no max-w container)
const FULL_WIDTH_ROUTES = [
  "/reports",
  "/pit",
  "/staff",
  "/floor",
  "/player-statistics",
  "/incidents",
  "/table-tracker",

  "/logs",
  "/bank-checks",
  "/jackpot-studio",
];

// Office sub-pages promoted to the left sidebar render full-bleed as well —
// dense data surfaces (statement review / rates grid / transfer ledger).
const OFFICE_FULL_WIDTH_TABS = new Set(["import-statement", "rates", "inter-casino"]);

const STORAGE_KEY = "cms.sidebar.collapsed";

export const AppLayout = () => {
  // Realtime is mounted once in ProtectedRoutes (App.tsx). Do NOT mount here too —
  // duplicate channels cause double invalidations and waste connections.
  const isMobile = useIsMobile();
  const [tabsHost, setTabsHost] = useState<HTMLDivElement | null>(null);
  const location = useLocation();
  const standardDesktop = /^\/(office|expenses|budget|cage|cage-slots|bank-checks|cashless|transfers|tips-and-bonuses|reports|reception|blacklist|guests|player-statistics|groups|tables|table-tracker|pitbook|admin|logs|analytics|settings|import-reports|jackpot-studio)(\/|$)/.test(location.pathname) ? "" : undefined;
  const officeTab = location.pathname.startsWith("/office")
    ? new URLSearchParams(location.search).get("tab")
    : null;
  const isFullWidth =
    FULL_WIDTH_ROUTES.some((p) => location.pathname.startsWith(p)) ||
    (officeTab !== null && OFFICE_FULL_WIDTH_TABS.has(officeTab));

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem(STORAGE_KEY) === "1";
  });

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  // Route-chunk warm-up is driven by `usePrefetchCriticalData` (App.tsx)
  // so it can filter chunks by `allowedModules`. Duplicating it here would
  // warm everything for super-admin path before modules load.

  return (
    <div className="flex h-screen overflow-hidden">

      {!isMobile && (
        <div className="no-print">
          <AppSidebar tabsHost={tabsHost} collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />
        </div>
      )}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden relative">
        <LicenseBanner />
        <OfflineBanner />
        <UnclosedDayBanner />

        <PWAUpdateNotification />
        {isMobile && <div className="no-print"><MobileHeader /></div>}

        {!isMobile && <div ref={setTabsHost} className="shrink-0 empty:hidden" />}
        <StaffNavigation mobile={isMobile}>
        <main data-page={location.pathname} data-standard={standardDesktop} className="flex-1 min-h-0 overflow-y-auto">
          {isFullWidth ? (
            <div className="p-3 sm:p-4 animate-fade-in h-full">
              <V2Scope>
                <Suspense fallback={<PageLoader />}>
                  <Outlet />
                </Suspense>
              </V2Scope>
            </div>
          ) : (
            <div className="p-3 sm:p-6 max-w-[1600px] mx-auto animate-fade-in">
              <V2Scope>
                <Suspense fallback={<PageLoader />}>
                  <Outlet />
                </Suspense>
              </V2Scope>
            </div>
          )}
        </main>
        </StaffNavigation>

      </div>
    </div>
  );
};
