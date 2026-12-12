import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import { useFinMorningSnapshots, type MorningSnapshot } from "@/hooks/use-fin-morning-snapshots";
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

export default function MorningSnapshotsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { data = [], isLoading } = useFinMorningSnapshots(open);
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Morning snapshots"
      description="Saved automatically every day at 09:00. Grand TZS, month of the snapshot date."
    >
      <div className="max-h-[60vh] overflow-auto">
        <SmartTable<MorningSnapshot>
          data={data}
          columns={columns}
          rowKey={(r) => r.id}
          bare
          scroll={false}
          stickyHeader
          loading={isLoading}
          empty="No snapshots yet"
        />
      </div>
    </ResponsiveDialog>
  );
}
