import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TimeSettingsPanel } from "@/components/admin/TimeSettingsPanel";
import { ClosingReportSettingsPanel } from "@/components/admin/ClosingReportSettingsPanel";
import ChipColorSettings from "@/components/admin/ChipColorSettings";
import { ChipConservationModeCard } from "@/components/admin/ChipConservationModeCard";
import { SETTINGS, SETTING_GROUPS } from "@/lib/casino-settings-spec";
import { useCasinoInfo } from "@/hooks/use-table-lifecycle";
import { useSettingsExport } from "@/hooks/use-casino-setting";

export function InactiveSettings() {
  const { data, isLoading, isError } = useCasinoInfo();
  const values = useSettingsExport();
  const casino = data as Record<string, unknown> | undefined;
  if (isLoading || isError || !casino) return <p>{isLoading ? "Loading…" : "Casino settings unavailable"}</p>;
  const sections: { name: string; items: [string, unknown][] }[] = [
    { name: "Operations", items: [
      ["Tables open", casino.tables_open], ["Cage float", casino.cage_float],
      ["Shift matrix", casino.shift_matrix], ["Cage close deadline", casino.cage_close_deadline_min],
      ["Manager override window", casino.manager_override_window_min], ["Tagline", casino.tagline],
    ] },
    ...SETTING_GROUPS.filter(g => g.key !== "time").map(g => ({
      name: g.label, items: SETTINGS.filter(s => s.group === g.key).map(s => [s.label, values[s.key]] as [string, unknown]),
    })),
    { name: "Tools", items: [["Settings import / export", "Inactive"]] },
    { name: "Infrastructure", items: ["Servers & peers", "Fleet", "Installer snapshots", "Local updates and rollback", "License files"].map(k => [k,"On-prem only"] as [string, unknown]) },
  ];
  return <div className="max-w-4xl text-sm">
    <p className="mb-3 text-muted-foreground">Read only · Operational use unconfirmed. Defaults may appear for unset values.</p>
    {sections.map(({name,items}) => <details key={name} className="border-b">
      <summary className="cursor-pointer py-2 font-medium">{name} ({items.length})</summary>
      <dl>{items.map(([key,v]) => <div key={key} className="grid grid-cols-[2fr_3fr] gap-3 px-3 py-2">
        <dt>{key}</dt><dd className="break-words min-w-0">{typeof v === "object" ? JSON.stringify(v ?? "—") : String(v ?? "—")}</dd>
      </div>)}</dl>
    </details>)}
  </div>;
}

export const CasinoSettingsPage = () => (
  <Tabs defaultValue="hours" className="space-y-3">
    <TabsList className="h-auto max-w-full flex-wrap justify-start">
      <TabsTrigger value="hours">Working hours</TabsTrigger>
      <TabsTrigger value="colors">Chip colors</TabsTrigger>
      <TabsTrigger value="mode">Chip mode</TabsTrigger>
      <TabsTrigger value="reports">Reports</TabsTrigger>
    </TabsList>
    <TabsContent value="hours"><TimeSettingsPanel /></TabsContent>
    <TabsContent value="colors"><ChipColorSettings /></TabsContent>
    <TabsContent value="mode"><ChipConservationModeCard /></TabsContent>
    <TabsContent value="reports"><ClosingReportSettingsPanel /></TabsContent>
  </Tabs>
);
export default CasinoSettingsPage;
