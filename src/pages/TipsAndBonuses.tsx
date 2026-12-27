import { useIsMobile } from "@/hooks/use-mobile";
/**
 * TipsAndBonuses — single sidebar entry that hosts 5 tabs:
 *   Weekly Bonus · Monthly Tips · Tips (IN/OUT ledger) · Live Lottery · Slot Lottery
 *
 * "Live Lottery" keeps the legacy ?tab=lottery value so old deep links still work.
 *
 * Each tab keeps its own period navigator (week / 16→15 / month). Visible to
 * manager / shift_manager / surveillance / finance_manager / super_admin.
 * Cashier still records tips from the cage header — unchanged.
 *
 * Tab state lives in ?tab= so deep links and legacy redirects work.
 */
import { lazy, Suspense } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Coins, Dices, Gift, HandCoins, Ticket } from "lucide-react";
import { useSearchParams } from "react-router-dom";

const WeeklyBonus = lazy(() => import("@/pages/WeeklyBonus"));
const MonthlyTips = lazy(() => import("@/pages/MonthlyTips"));
const TipsLedgerTab = lazy(() => import("@/pages/office/TipsBonusTab"));
const LotteryTab = lazy(() => import("@/pages/tips/LotteryTab"));
const SlotLotteryTab = lazy(() => import("@/pages/tips/SlotLotteryTab"));

const TAB_VALUES = ["weekly", "monthly", "tips", "lottery", "slot-lottery"] as const;
type TabValue = typeof TAB_VALUES[number];

const Loader = () => (
  <div className="flex items-center justify-center py-12">
    <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
  </div>
);

export default function TipsAndBonuses() {
  const mobile = useIsMobile();
  const [params, setParams] = useSearchParams();
  const raw = (params.get("tab") || "weekly") as TabValue;
  const tab = (TAB_VALUES as readonly string[]).includes(raw) ? raw : "weekly";

  const setTab = (v: string) => {
    const p = new URLSearchParams(params);
    p.set("tab", v);
    setParams(p, { replace: true });
  };

  const promo = tab === "lottery" || tab === "slot-lottery";
  const renderTabMenu = () => (
    <TabsList className={mobile ? "grid w-full grid-cols-2 gap-1 h-auto sm:grid-cols-3" : "flex w-fit gap-1"}>
      {(mobile || !promo) && <>
      <TabsTrigger value="weekly" className="gap-1.5"><Gift className="w-3.5 h-3.5" />Weekly Bonus</TabsTrigger>
      <TabsTrigger value="monthly" className="gap-1.5"><Coins className="w-3.5 h-3.5" />Monthly Tips</TabsTrigger>
      <TabsTrigger value="tips" className="gap-1.5"><HandCoins className="w-3.5 h-3.5" />{mobile ? "Tips" : "Transactions"}</TabsTrigger>
      </>}
      {(mobile || promo) && <>
      <TabsTrigger value="lottery" className="gap-1.5"><Dices className="w-3.5 h-3.5" />Live Lottery</TabsTrigger>
      <TabsTrigger value="slot-lottery" className="gap-1.5"><Ticket className="w-3.5 h-3.5" />Slot Lottery</TabsTrigger>
      </>}
    </TabsList>
  );

  return (
    <Tabs value={tab} onValueChange={setTab} className="w-full">
      <Suspense fallback={<Loader />}>
        <TabsContent value="weekly" className="mt-0"><WeeklyBonus belowHeader={renderTabMenu()} /></TabsContent>
        <TabsContent value="monthly" className="mt-0"><MonthlyTips belowHeader={renderTabMenu()} /></TabsContent>
        <TabsContent value="tips" className="mt-0"><TipsLedgerTab belowHeader={renderTabMenu()} /></TabsContent>
        <TabsContent value="lottery" className="mt-0"><LotteryTab belowHeader={renderTabMenu()} /></TabsContent>
        <TabsContent value="slot-lottery" className="mt-0"><SlotLotteryTab belowHeader={renderTabMenu()} /></TabsContent>
      </Suspense>
    </Tabs>
  );
}
