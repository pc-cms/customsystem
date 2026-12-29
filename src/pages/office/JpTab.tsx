import { getBusinessDate } from "@/lib/business-day";
import { useIsMobile } from "@/hooks/use-mobile";
/**
 * Office → JP
 * Jackpot ledger: contributions (IN, positive) and payouts (OUT, negative).
 * Stored in fin_other_incomes with source = "jp" — the same rows the
 * Day Closings "JP (IN)" column writes. Excluded from Other Incomes.
 */
import { useMemo, useState } from "react";
import { Trophy, Plus, Pencil, Trash2 } from "lucide-react";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { OfficeHeaderActions, useOfficePeriod } from "@/components/office/office-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { FormGrid, FormField } from "@/components/ui/form-grid";
import { useFinCarry } from "@/hooks/use-fin-carry";
import { carryFooterRow } from "@/components/office/carry-footer-row";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import { useSessionState } from "@/hooks/use-session-state";
import { DateRangePresets, type DatePreset, presetRange } from "@/components/ui/date-range-presets";
import { useDayClosingList, useFinWallets } from "@/hooks/use-fin";
import {
  useOtherIncomes,
  useAddOtherIncome,
  useUpdateJpEntry,
  useDeleteJpEntry,
  type OtherIncomeRow,
} from "@/hooks/use-other-incomes";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly } from "@/lib/format-date";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { defaultPostingDate, isOutsideWindow } from "@/lib/office-posting-date";
import { toast } from "sonner";

const JP_ONLY = ["jp"] as const;

export default function JpTab() {
  const desktop = !useIsMobile();
  const { roles } = useAuth();
  const { period } = useOfficePeriod();
  const workday = getBusinessDate();
  const managerOnly = roles.includes("manager") && !roles.includes("finance_manager") && !roles.includes("super_admin");
  const canWrite = roles.includes("super_admin") || roles.includes("finance_manager") ||
    (managerOnly && period.from <= workday && workday <= period.to);
  const range = { from: period.from, to: period.to };
  const { whole: jpWhole, start: jpStart } = useFinCarry("jp", range.from, range.to);

  const { data: rows = [], isLoading } = useOtherIncomes(range.from, range.to, {
    only: [...JP_ONLY] as any,
  });
  const { data: wallets = [] } = useFinWallets();
  const previous = new Date(Date.parse(workday + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  const { data: closing = [] } = useDayClosingList({ from: previous, to: previous });
  const [expected, setExpected] = useState<number | null>(null);
  const previousOpen = closing.some((c) => c.business_date === previous && !c.locked_at);
  const priorContributions = rows.filter((r) => r.business_date === previous && r.source === "jp" &&
    Number(r.amount) > 0 && !r.reverses_id && !r.reversed_by_id);
  const addIncome = useAddOtherIncome();
  const updateIncome = useUpdateJpEntry();
  const deleteIncome = useDeleteJpEntry();

  /** A row is "live" only if it is not a storno and has not been cancelled. */
  const isCancelled = (r: OtherIncomeRow) => !!r.reversed_by_id;
  const isStorno = (r: OtherIncomeRow) => !!r.reverses_id;
  /** Automatic ACE reconciliation delta — not a real jackpot payout. */
  const isCorrection = (r: OtherIncomeRow) => String(r.note || "").includes("ACE correction");

  const allRows = rows as OtherIncomeRow[];

  const totals = useMemo(() => {
    let inSum = 0;
    let outSum = 0;
    let corrSum = 0;
    (rows as OtherIncomeRow[]).forEach((r) => {
      if (r.reverses_id || r.reversed_by_id) return; // cancelled pair nets to zero
      const v = Number(r.amount || 0) * Number(r.fx_rate || 1);
      if (isCorrection(r)) corrSum += v;
      else if (v >= 0) inSum += v;
      else outSum += v;
    });
    return { inSum, outSum, corrSum, net: inSum + outSum + corrSum };
  }, [rows]);


  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [mode, setMode] = useState<"in" | "out">("in");
  const [form, setForm] = useState({
    business_date: managerOnly ? workday : defaultPostingDate(range),
    wallet_id: "",
    currency: "TZS",
    amount: "",
    note: "",
  });

  const activeWallet = (wallets as any[]).find((w) => w.id === form.wallet_id);
  const defaultWalletId = useMemo(() => {
    const tzs = (wallets as any[]).filter((x) => (x.currency || "TZS") === "TZS");
    return (tzs.find((x) => x.kind === "cash") || tzs[0])?.id || "";
  }, [wallets]);

  const openAdd = (m: "in" | "out") => {
    setExpected(null);
    setEditId(null);
    setMode(m);
    setForm({
      business_date: managerOnly ? workday : defaultPostingDate(range),
      wallet_id: defaultWalletId,
      currency: "TZS",
      amount: "",
      note: m === "out" ? "JP payout" : "JP",
    });
    setDialogOpen(true);
  };

  const openEdit = (r: OtherIncomeRow) => {
    setExpected(managerOnly && r.business_date === previous ? Number(r.amount) : null);
    setEditId(r.id);
    setMode(Number(r.amount) < 0 ? "out" : "in");
    setForm({
      business_date: r.business_date,
      wallet_id: r.wallet_id,
      currency: r.currency,
      amount: String(Math.abs(Number(r.amount))),
      note: r.note || "",
    });
    setDialogOpen(true);
  };

  const submit = async () => {
    if (managerOnly && (workday !== getBusinessDate() || (expected === null ? form.business_date !== workday : !previousOpen || form.business_date !== previous))) {
      return toast.error("Business day changed. Reopen the form.");
    }
    if (!form.wallet_id) return toast.error("Select wallet");
    const raw = Math.abs(Number(form.amount));
    if (!raw) return toast.error("Amount must not be 0");
    const payload = {
      business_date: form.business_date,
      wallet_id: form.wallet_id,
      fin_category_id: null,
      source: "jp" as const,
      currency: activeWallet?.currency || form.currency,
      amount: mode === "out" ? -raw : raw,
      note: form.note,
    };
    if (expected !== null && (Number(form.amount) <= 0 || mode !== "in")) return toast.error("Enter a positive contribution");
    if (editId) await updateIncome.mutateAsync({ id: editId, ...payload, expected });
    else await addIncome.mutateAsync(payload);
    setDialogOpen(false);
  };

  const columns: ColumnDef<OtherIncomeRow>[] = [
    {
      key: "date",
      header: "Date",
      type: "date",
      accessor: (r) => <span className="font-mono text-xs">{fmtDateOnly(r.business_date)}</span>,
      style: { width: 110 },
    },
    {
      key: "type",
      header: "Type",
      accessor: (r) => (
        <div
          className="flex flex-col leading-tight"
          title={
            isCorrection(r)
              ? "Automatic ACE reconciliation: brings the day's JP total to the figure reported by the collector."
              : undefined
          }
        >
          <span
            className={cn(
              "text-xs uppercase tracking-wider",
              isCorrection(r) && !isStorno(r) && !isCancelled(r) && "text-muted-foreground",
            )}
          >
            {isStorno(r) ? "Storno" : isCorrection(r) ? "Correction" : Number(r.amount) < 0 ? "Payout" : "Contribution"}
          </span>
          {(isStorno(r) || isCancelled(r)) && (
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
              {isCancelled(r) ? "cancelled" : "not counted"}
            </span>
          )}
        </div>
      ),
      style: { width: 130 },
    },
    {
      key: "origin",
      header: "Entered in",
      accessor: (r) => {
        const note = String(r.note || "");
        const fromAce = note.includes("ACE") || note.includes("Close Day") || note.includes("Day Closings");
        return (
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {fromAce ? "ACE" : "Manual"}
          </span>
        );
      },
      style: { width: 120 },
    },
    {

      key: "wallet",
      header: "Wallet",
      accessor: (r) => (
        <span>
          {r.fin_wallets?.name || "—"}{" "}
          <span className="text-[10px] text-muted-foreground">{r.currency}</span>
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      type: "money",
      accessor: (r) => {
        const v = Number(r.amount);
        const dead = isStorno(r) || isCancelled(r);
        return (
          <span
            className={cn(
              "font-mono tabular-nums",
              dead
                ? "line-through text-muted-foreground"
                : v < 0
                  ? "cms-amount-negative"
                  : "cms-amount-positive",
            )}
          >
            {v < 0 ? "−" : ""}
            {formatNumberSpaces(Math.abs(v))}
          </span>
        );
      },
      style: { width: 140 },
    },
    {
      key: "note",
      header: "Note",
      accessor: (r) => (
        <span className="text-xs text-muted-foreground truncate max-w-[300px] inline-block">
          {r.note || ""}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      type: "actions",
      accessor: (r) => {
        if (managerOnly && r.business_date !== workday) {
          if (!previousOpen || priorContributions.length !== 1 || priorContributions[0].id !== r.id) return null;
          return <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(r)}
            aria-label="Adjust contribution" title="Adjust contribution before Day Closing"><Pencil className="w-3.5 h-3.5" /></Button>;
        }
        if (!canWrite) return null;
        return (
          <div className="flex items-center gap-0.5">
            {!isStorno(r) && !isCancelled(r) && (
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(r)} aria-label="Edit">
                <Pencil className="w-3.5 h-3.5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive"
              onClick={() => {
                if (confirm("Delete this JP entry permanently? This will also remove its linked wallet transaction."))
                  deleteIncome.mutate(r.id);
              }}
              disabled={deleteIncome.isPending}
              aria-label="Delete entry"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        );
      },
      style: { width: 90 },
    },
  ];

  return (
    <PageShell>
      {canWrite && (
        <OfficeHeaderActions>
          <Button onClick={() => openAdd("in")} size="sm">
            <Plus className="w-4 h-4" /> Add JP
          </Button>
        </OfficeHeaderActions>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <TotalCard label="Contributions (IN)" value={totals.inSum} />
        <TotalCard label="Payouts (OUT)" value={totals.outSum} />
        <TotalCard label="Corrections" value={totals.corrSum} />
        <TotalCard label="Net" value={totals.net} strong />
        {jpWhole && <TotalCard label="JP START" value={jpStart} />}
        {jpWhole && <TotalCard label="JP END" value={jpStart + totals.net} />}
      </div>

      <PageSection card={false}>
        <SmartTable
          data={allRows}
          columns={columns}
          rowKey={(r) => r.id}
          loading={isLoading}
          totalsAbove={desktop}
          footerRows={[
            ...(jpWhole ? [carryFooterRow("start", "JP START", jpStart)] : []),
            {
              key: "total",
              className: "font-bold bg-muted/40 border-t border-border",
              cell: (col, index) => {
                if (index === 0) return "Total";
                if (col.key === "amount") {
                  const neg = totals.net < 0;
                  return (
                    <span
                      className={cn(
                        "font-mono tabular-nums",
                        neg ? "cms-amount-negative" : "cms-amount-positive",
                      )}
                    >
                      {neg ? "−" : "+"}
                      {formatNumberSpaces(Math.abs(totals.net))}{" "}
                      <span className="text-[10px] text-muted-foreground">TZS</span>
                    </span>
                  );
                }
                return null;
              },
            },
            ...(jpWhole ? [carryFooterRow("end", "JP END", jpStart + totals.net)] : []),
          ]}
          empty={

            <div className="text-sm text-muted-foreground text-center py-10">
              No JP entries in this period.
            </div>
          }
        />
      </PageSection>


      <ResponsiveDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editId ? "Edit JP entry" : mode === "out" ? "JP Payout (OUT)" : "Add JP"}
      >
        <FormGrid>
          <FormField span={6} label="Business Date">
            <Input
              type="date"
              disabled={managerOnly}
              value={form.business_date}
              onChange={(e) => setForm({ ...form, business_date: e.target.value })}
              className={cn(
                isOutsideWindow(form.business_date, range) &&
                  "border-amber-500 text-amber-600 dark:text-amber-400",
              )}
              title={
                isOutsideWindow(form.business_date, range)
                  ? "Date is outside the selected month window"
                  : "Posting date"
              }
            />
          </FormField>
          <FormField span={6} label="Direction">
            <Select disabled={expected !== null} value={mode} onValueChange={(v) => setMode(v as "in" | "out")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="in">Contribution (IN)</SelectItem>
                <SelectItem value="out">Payout (OUT)</SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          <FormField span={6} label="Wallet">
            <Select
              disabled={expected !== null}
              value={form.wallet_id}
              onValueChange={(v) => {
                const w = (wallets as any[]).find((x) => x.id === v);
                setForm({ ...form, wallet_id: v, currency: w?.currency || form.currency });
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select wallet…" />
              </SelectTrigger>
              <SelectContent>
                {(wallets as any[]).map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name} · {w.currency}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField span={6} label={`Amount (${activeWallet?.currency || form.currency})`}>
            <NumberInput
              decimals={2}
              allowNegative={expected === null}
              value={form.amount}
              onValueChange={(v) => setForm({ ...form, amount: v == null ? "" : String(v) })}
              placeholder="0"
            />
          </FormField>

          <FormField span={12} label="Note (optional)">
            <Textarea disabled={expected !== null} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} rows={2} />
          </FormField>
        </FormGrid>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDialogOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={addIncome.isPending || updateIncome.isPending}>
            {addIncome.isPending || updateIncome.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </ResponsiveDialog>
    </PageShell>
  );
}

const TotalCard = ({ label, value, strong }: { label: string; value: number; strong?: boolean }) => (
  <div className="rounded-md border border-border bg-card px-3 py-2">
    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    <p
      className={cn(
        "font-mono tabular-nums",
        strong ? "text-2xl font-bold" : "text-xl",
        value < 0 ? "cms-amount-negative" : value > 0 ? "cms-amount-positive" : "text-muted-foreground",
      )}
    >
      {value < 0 ? "−" : ""}
      {formatNumberSpaces(Math.abs(Math.round(value)))}
    </p>
  </div>
);
