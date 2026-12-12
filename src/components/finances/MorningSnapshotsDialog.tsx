import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResponsiveDialog, ResponsiveDialogFooter } from "@/components/ui/responsive-dialog";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import {
  useFinMorningSnapshots,
  useFinMorningSnapshotWallets,
  useRestoreMorningSnapshot,
  type MorningSnapshot,
  type MorningSnapshotWallet,
} from "@/hooks/use-fin-morning-snapshots";
import { fmtDateTime } from "@/lib/format-date";
import { formatNumberSpaces } from "@/lib/currency";
import { cn } from "@/lib/utils";

const money = (v: number) => formatNumberSpaces(Math.round(v));

const columns: ColumnDef<MorningSnapshot>[] = [
  {
    key: "taken_at",
    header: "Taken at",
    type: "time",
    accessor: (r) => fmtDateTime(r.taken_at),
    sortValue: (r) => r.taken_at,
  },
  { key: "expected", header: "Expected", type: "money", accessor: (r) => money(r.expected_tzs), sortValue: (r) => r.expected_tzs },
  { key: "actual", header: "Actual", type: "money", accessor: (r) => money(r.actual_tzs), sortValue: (r) => r.actual_tzs },
  {
    key: "variance",
    header: "Variance",
    type: "money",
    accessor: (r) => (
      <span className={cn(r.variance_tzs < 0 ? "cms-amount-negative" : "cms-amount-positive")}>
        {r.variance_tzs > 0 ? "+" : ""}
        {money(r.variance_tzs)}
      </span>
    ),
    sortValue: (r) => r.variance_tzs,
  },
];

const notes = (d: Record<string, number>) => {
  const parts = Object.entries(d)
    .map(([k, q]) => [Number(k), Number(q)] as const)
    .filter(([k, q]) => k > 0 && q > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([k, q]) => `${formatNumberSpaces(k)} × ${formatNumberSpaces(q)}`);
  return parts.length ? parts.join(" · ") : "·";
};

const walletColumns: ColumnDef<MorningSnapshotWallet>[] = [
  { key: "name", header: "Wallet", accessor: (r) => r.name, sortValue: (r) => r.name },
  { key: "currency", header: "Cur", accessor: (r) => r.currency, sortValue: (r) => r.currency },
  {
    key: "balance",
    header: "Balance",
    type: "money",
    accessor: (r) => (r.actual_native == null ? "·" : money(r.actual_native)),
    sortValue: (r) => r.actual_native ?? 0,
  },
  {
    key: "tzs",
    header: "TZS",
    type: "money",
    accessor: (r) => (r.actual_tzs == null ? "·" : money(r.actual_tzs)),
    sortValue: (r) => r.actual_tzs ?? 0,
  },
  { key: "notes", header: "Notes (denomination × qty)", accessor: (r) => <span className="font-mono text-xs">{notes(r.denominations)}</span> },
];

/** Calendar date in Africa/Dar_es_Salaam, YYYY-MM-DD. */
const todayEAT = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Dar_es_Salaam" });

export default function MorningSnapshotsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { data = [], isLoading } = useFinMorningSnapshots(open);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const selected = data.find((r) => r.id === selectedId) || null;
  const { data: wallets, isLoading: walletsLoading } = useFinMorningSnapshotWallets(open ? selected?.id ?? null : null);
  const restore = useRestoreMorningSnapshot();
  const canRollBack = !!selected && !!wallets && selected.snapshot_date === todayEAT();
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Morning snapshots"
      description="Saved automatically every day at 09:00. Grand TZS, month of the snapshot date. Select a row to see every wallet."
      size="4xl"
    >
      <div className="max-h-[30vh] overflow-auto">
        <SmartTable<MorningSnapshot>
          data={data}
          columns={columns}
          rowKey={(r) => r.id}
          onRowClick={(r) => setSelectedId(r.id)}
          rowClassName={(r) => (r.id === selectedId ? "bg-muted" : undefined)}
          bare
          scroll={false}
          stickyHeader
          loading={isLoading}
          empty="No snapshots yet"
        />
      </div>

      {selected && (
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-medium">Wallets at {fmtDateTime(selected.taken_at)}</div>
            {canRollBack && (
              <Button variant="outline" size="sm" disabled={restore.isPending} onClick={() => setConfirmOpen(true)}>
                <RotateCcw className="w-4 h-4" /> Roll back to this snapshot
              </Button>
            )}
          </div>
          {wallets === null ? (
            <div className="text-sm text-muted-foreground py-4 text-center">
              This snapshot has no wallet records.
            </div>
          ) : (
            <div className="max-h-[35vh] overflow-auto">
              <SmartTable<MorningSnapshotWallet>
                data={wallets ?? []}
                columns={walletColumns}
                rowKey={(r) => r.wallet_id}
                bare
                scroll={false}
                stickyHeader
                loading={walletsLoading}
                empty="No wallets"
              />
            </div>
          )}
        </div>
      )}

      <ResponsiveDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Roll back wallet balances?"
        description={
          selected
            ? `Every wallet changed since ${fmtDateTime(selected.taken_at)} gets a new count equal to its snapshot balance. Operations entered today stay in the history.`
            : undefined
        }
        size="sm"
      >
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={() => setConfirmOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={restore.isPending}
            onClick={() => selected && restore.mutate(selected.id, { onSuccess: () => setConfirmOpen(false) })}
          >
            <RotateCcw className="w-4 h-4" /> Roll back
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialog>
    </ResponsiveDialog>
  );
}
