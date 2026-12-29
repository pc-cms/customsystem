import {PayrollPlanReview} from "@/components/payroll/PayrollPlanReview";
import {PayrollBankCell} from "@/components/payroll/PayrollBankCell";
import {PersonLabel, usePeopleList} from "@/components/hr/PeopleList";
import {useQuery} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {useMonthlyAttendance} from "@/hooks/use-attendance-monthly";
import {useBankExport,useStaffLoans} from "@/hooks/use-payroll";
import {peopleRpc} from "@/components/people/people-api";
import type {Session} from "@/components/hr/month";
import {payrollCheck} from "@/components/hr/payrollCheck";
import {downloadXlsx} from "@/lib/excel-export";
import {useStaffAdvances} from "@/hooks/use-staff-advances";
import {useCasino} from "@/lib/casino-context";
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Wallet, CheckCircle2, Lock, Unlock, FileSpreadsheet, Printer, History, RefreshCw } from "lucide-react";
import { PageShell, PageSection } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { DataTable, DTHead, DTBody, DTRow, DTHeader, DTCell } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import {
  usePayrollPeriod, usePayrollEntries, useUpdatePayrollEntry,
  useApproveHR, useApproveManager, useMarkPaid, useRevertToDraft, useUnlockPeriod, useRebuildPeriod,
  usePayrollAuditLog, useEmployees, usePayrollChecklist, useLatestPayrollSettings,
  PERIOD_STATUS_LABEL,
  type PayrollEntry,
} from "@/hooks/use-payroll";
import { useRefreshPayrollPeriod } from "@/hooks/use-attendance-monthly";
import { StatusBadge } from "@/components/payroll/MonthCarousel";
import { Banknote } from "lucide-react";
import {
  exportBankCsv, exportNssfReport, exportPayeReport, exportSdlReport,
  exportWcfReport, exportJournal, exportSalarySlipsPrint, exportSingleSalarySlip,
  type BankFormat,
} from "@/lib/payroll-exports";
import { fmtDateTime } from "@/lib/format-date";

const useStatutoryNumbers = () => {
  const { data: employees = [] } = useEmployees();
  return useMemo(() => {
    const m = new Map<string, { tax_id?: string | null; nssf_number?: string | null }>();
    employees.forEach(emp => m.set(emp.id, { tax_id: emp.tax_id, nssf_number: emp.nssf_number }));
    return m;
  }, [employees]);
};

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n).replace(/,/g, " ");

import {useModuleWrite} from "@/hooks/use-module-permissions";
const PayrollPeriodPage = () => {
  const nav = useNavigate();
  const { id } = useParams<{ id: string }>();
  const { roles,casinoId:assignedSite } = useAuth();
  const { activeCasino }=useCasino();
  const isHR = roles.includes("hr") || roles.includes("super_admin");
  const isFinance = roles.includes("finance_manager") || roles.includes("super_admin");
  const isSuper = roles.includes("super_admin");

  const statIds = useStatutoryNumbers();
  const { data: period } = usePayrollPeriod(id);
  const { data: entries = [], isLoading } = usePayrollEntries(id);

  const moduleWrite=useModuleWrite("payroll");
  const approveHR = useApproveHR();
  const approveMgr = useApproveManager();
  const markPaid = useMarkPaid();
  const revert = useRevertToDraft();
  const unlock = useUnlockPeriod();
  const refresh = useRefreshPayrollPeriod();
  const rebuild = useRebuildPeriod();
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockReason, setUnlockReason] = useState("");
  const [rebuildOpen, setRebuildOpen] = useState(false);

  if (!period) {
    return <div className="p-6 text-sm text-muted-foreground">Loading period…</div>;
  }

  const isDraft = period.status === "draft";
  const isHrApproved = period.status === "hr_approved";
  const isLocked = period.status === "locked";
  const isPaid = period.status === "paid";
  const canEdit = isDraft && period.casino_id===activeCasino?.id &&
    (isSuper || (moduleWrite && (isFinance || (!roles.includes("shift_manager") && (isHR || roles.includes("manager"))))));
  const validate=period.casino_id===activeCasino?.id && assignedSite===period.casino_id && (isHR||isFinance);
  const periodLabel = `${MONTHS[period.month - 1]} ${period.year}`;

  return (
    <PageShell>
      <PageHeader
        icon={Wallet}
        title={periodLabel}

      >
        <StatusBadge status={period.status} />
        {isDraft && (isHR || isFinance) && (
          <Button size="sm" variant="outline" onClick={() => refresh.mutate(period.id)} disabled={refresh.isPending}>
            <RefreshCw className={`w-4 h-4 mr-1 ${refresh.isPending ? "animate-spin" : ""}`} /> Refresh
          </Button>
        )}
        {isDraft && isSuper && (
          <Button size="sm" variant="outline" onClick={() => setRebuildOpen(true)} disabled={rebuild.isPending}>
            <RefreshCw className={`w-4 h-4 mr-1 ${rebuild.isPending ? "animate-spin" : ""}`} /> Rebuild from scratch
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => nav("/payroll")}>
          <ArrowLeft className="w-4 h-4 mr-1" /> Periods
        </Button>
      </PageHeader>

      <Tabs defaultValue="entries">
        <TabsList>
          <TabsTrigger value="entries">Employee Payroll</TabsTrigger>
          <TabsTrigger value="checklist">{validate?"Validate payroll":"Checklist"}</TabsTrigger>
          <TabsTrigger value="taxes">Taxes</TabsTrigger>
          <TabsTrigger value="slips">Salary Slips</TabsTrigger>
          <TabsTrigger value="audit">Audit Log</TabsTrigger>
        </TabsList>

        <TabsContent value="entries">
          <PageSection card={false}>
            {isLoading ? (
              <div className="text-sm text-muted-foreground p-4">Loading…</div>
            ) : (
              <EntriesGrid entries={entries} canEdit={canEdit} period={period} />
            )}
          </PageSection>
        </TabsContent>

        <TabsContent value="checklist">
          {validate?<ChecklistPanel key={period.id} periodId={period.id} year={period.year} month={period.month} site={period.casino_id} entries={entries} status={period.status} />:<LegacyChecklist periodId={period.id}/>}
        </TabsContent>

        <TabsContent value="taxes">
          <TaxesPanel entries={entries} />
        </TabsContent>

        <TabsContent value="slips">
          <SlipsPanel entries={entries} period={period} periodLabel={periodLabel} />
        </TabsContent>

        <TabsContent value="audit">
          <AuditPanel periodId={period.id} validate={validate} />
        </TabsContent>
      </Tabs>


      {/* APPROVAL & EXPORT BAR */}
      <PageSection card title="Workflow">
        <div className="flex flex-wrap gap-2 items-center">
          {isDraft && isHR && (
            <Button onClick={() => approveHR.mutate({ periodId: period.id })}>
              <CheckCircle2 className="w-4 h-4 mr-1" /> Mark as Reviewed
            </Button>
          )}
          {isHrApproved && isFinance && (
            <>
              <Button onClick={() => approveMgr.mutate({ periodId: period.id })}>
                <Lock className="w-4 h-4 mr-1" /> Approve & Lock
              </Button>
              <Button variant="outline" onClick={() => revert.mutate({ periodId: period.id, reason: "revert" })}>
                Revert to Draft
              </Button>
            </>
          )}
          {isLocked && isFinance && (
            <Button onClick={() => markPaid.mutate({ periodId: period.id })}>
              <Banknote className="w-4 h-4 mr-1" /> Mark as Paid
            </Button>
          )}
          {(isLocked || isPaid) && isSuper && (
            <Button variant="outline" onClick={() => setUnlockOpen(true)}>
              <Unlock className="w-4 h-4 mr-1" /> Unlock (Super Admin)
            </Button>
          )}

          {(isLocked || isPaid) && (
            <>
              <div className="w-full mt-2 text-xs text-muted-foreground uppercase tracking-wider">Exports</div>
              {assignedSite===period.casino_id && roles.some(r=>["hr","finance_manager"].includes(r)) && <BankExportButton entries={entries} period={period} />}
              <Button size="sm" variant="outline" onClick={() => exportSalarySlipsPrint(entries, period, statIds)}>
                <Printer className="w-4 h-4 mr-1" /> Salary Slips PDF
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportNssfReport(entries, period, statIds)}>
                <FileSpreadsheet className="w-4 h-4 mr-1" /> NSSF
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportPayeReport(entries, period, statIds)}>
                <FileSpreadsheet className="w-4 h-4 mr-1" /> PAYE
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportSdlReport(entries, period, statIds)}>
                <FileSpreadsheet className="w-4 h-4 mr-1" /> SDL
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportWcfReport(entries, period, statIds)}>
                <FileSpreadsheet className="w-4 h-4 mr-1" /> WCF
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportJournal(entries, period)}>
                <FileSpreadsheet className="w-4 h-4 mr-1" /> Journal
              </Button>
            </>
          )}
        </div>
      </PageSection>

      <Dialog open={rebuildOpen} onOpenChange={setRebuildOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Rebuild from scratch</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground py-2">
            All payroll entries for {periodLabel} will be deleted and re-created from employee data,
            rates, attendance and advances. Manual edits in the rows will be lost.
            The period itself and its audit history are preserved.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRebuildOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={rebuild.isPending}
              onClick={async () => {
                await rebuild.mutateAsync(period.id);
                setRebuildOpen(false);
              }}
            >
              Rebuild
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={unlockOpen} onOpenChange={setUnlockOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Unlock Period</DialogTitle></DialogHeader>
          <div className="space-y-2 py-2">
            <p className="text-sm text-muted-foreground">A reason is required and will be logged.</p>
            <Input value={unlockReason} onChange={e => setUnlockReason(e.target.value)} placeholder="Reason for unlock" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUnlockOpen(false)}>Cancel</Button>
            <Button onClick={async () => {
              if (!unlockReason.trim()) return;
              await unlock.mutateAsync({ periodId: period.id, reason: unlockReason });
              setUnlockOpen(false); setUnlockReason("");
            }}>Unlock</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
};

const READONLY_FIELDS = [
  ["worked_days", "Wkd Days"],
  ["public_holiday_earned", "PH Earned"],
  ["off_days_total", "Off-Day Earned"],
  ["worked_hours", "Wkd Hrs"],
  ["overtime_hours", "OT Hrs"],
  ["night_days", "Night Days"],
  ["night_allowance_hours", "Night Hrs"],
  ["night_allowance", "Night Allow."],
  ["prorata_days", "Paid Days"],
  ["loan_installment", "Loan Inst."],
] as const;


const NUMERIC_INPUT_FIELDS = [
  ["public_holiday_worked", "PH Worked"],
  ["off_days", "Off Days"],
  ["missing_days", "Missing"],
  ["cash_shortage", "Cash Short"],
  ["salary_advances", "Advances"],
  ["gepf_loan", "GEPF Loan"],
] as const;

const EntriesGrid = ({ entries, canEdit, period }: { entries: PayrollEntry[]; canEdit: boolean; period: any }) => {
  const update = useUpdatePayrollEntry();
  const { data: employees = [] } = useEmployees();
  const photos=useMemo(()=>new Map(employees.map(p=>[p.id,p.photo_url])),[employees]);
  const statIds = useStatutoryNumbers();
  const [draft, setDraft] = useState<Record<string, Partial<PayrollEntry>>>({});
  const [dept, setDept] = useState<string>("__all__");

  const empDeptMap = useMemo(() => {
    const m = new Map<string, string>();
    employees.forEach(emp => m.set(emp.id, emp.department_name || emp.department || ""));
    return m;
  }, [employees]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    entries.forEach(e => {
      const d = empDeptMap.get(e.employee_id) || "";
      if (d) set.add(d);
    });
    return Array.from(set).sort();
  }, [entries, empDeptMap]);

  const filtered = useMemo(() =>
    dept === "__all__" ? entries : entries.filter(e => (empDeptMap.get(e.employee_id) || "") === dept),
    [entries, dept, empDeptMap]);

  const list=usePeopleList(filtered,[
    ["Employee",e=>e.snapshot_full_name],["Bank",e=>e.snapshot_account_number?.slice(-4)],["TIN",e=>statIds.get(e.employee_id)?.tax_id],
    ["Department",e=>empDeptMap.get(e.employee_id)],
    ["NSSF No",e=>statIds.get(e.employee_id)?.nssf_number],["Basic",e=>Number(e.snapshot_basic_salary)],
    ...[...READONLY_FIELDS,...NUMERIC_INPUT_FIELDS].map(([k,label]):[string,(e:PayrollEntry)=>number]=>[label,e=>Number(e[k as keyof PayrollEntry]??0)]),
    ["Gross",e=>Number(e.gross_salary)],["PAYE",e=>Number(e.paye)],["NSSF Employee",e=>Number(e.nssf_employee)],
    ["GEPF",e=>Number(e.gepf_employee)],["NET",e=>Number(e.net_salary)]
  ]);
  const totals = useMemo(() => filtered.reduce((a, e) => ({
    basic: a.basic + e.snapshot_basic_salary,
    gross: a.gross + e.gross_salary,
    paye: a.paye + e.paye,
    nssf: a.nssf + e.nssf_employee,
    gepf: a.gepf + e.gepf_employee,
    net: a.net + e.net_salary,
    holiday: a.holiday + e.public_holiday_earned,
    off: a.off + e.off_days_total,
    nssf_er: a.nssf_er + e.nssf_employer,
    wcf: a.wcf + e.wcf_amount,
    sdl: a.sdl + e.sdl_amount,
  }), { basic: 0, gross: 0, paye: 0, nssf: 0, gepf: 0, net: 0, holiday: 0, off: 0, nssf_er: 0, wcf: 0, sdl: 0 }), [filtered]);

  const onChange = (id: string, field: string, val: number) => {
    setDraft(d => ({ ...d, [id]: { ...d[id], [field]: val } }));
  };
  const onBlur = (id: string, field: string) => {
    const val = draft[id]?.[field as keyof PayrollEntry];
    if (val === undefined) return;
    const original=entries.find(e=>e.id===id)?.[field as keyof PayrollEntry];
    if(original===val)return;
    update.mutate({ id, [field]: val, expected:original??null } as any,{
      onError:()=>setDraft(prev=>{const next={...prev,[id]:{...prev[id]}};delete next[id][field as keyof PayrollEntry];return next;})
    });
  };

  const colCount = 7 + READONLY_FIELDS.length + NUMERIC_INPUT_FIELDS.length + 5; // employee + basic + inputs + 4 calc + net + slip

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {list.controls("Search payroll entries",false)}
        <Select value={dept} onValueChange={setDept}>
          <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All departments ({entries.length})</SelectItem>
            {departments.map(d => (
              <SelectItem key={d} value={d}>{d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground ml-auto">{list.rows.length} of {filtered.length} employees · Totals exclude search filters</span>
      </div>

      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span>PH Earned: configured daily rate × PH Worked × holiday multiplier. Confirm partial and overnight holiday hours before approval.</span>
        <span>NSSF employer <b className="font-mono text-foreground">{fmt(totals.nssf_er)}</b></span>
        <span>WCF <b className="font-mono text-foreground">{fmt(totals.wcf)}</b></span>
        <span>SDL <b className="font-mono text-foreground">{fmt(totals.sdl)}</b></span>
      </div>

      <DataTable>
        <DTHead>
          <DTRow>
            {list.headers}<DTHeader>Slip</DTHeader>
          </DTRow>
        </DTHead>
        <DTBody>
          {list.rows.length === 0 && (
            <DTRow><DTCell colSpan={colCount} className="text-center text-muted-foreground py-8">{filtered.length?"No matching employees":"No employees in this period"}</DTCell></DTRow>
          )}
          {list.rows.map(e => (
            <DTRow key={e.id}>
              <DTCell className="font-medium"><PersonLabel id={e.employee_id} name={e.snapshot_full_name} photo={photos.get(e.employee_id)}/></DTCell>
              <DTCell><PayrollBankCell entry={e}/></DTCell>
              <DTCell className="font-mono text-xs text-muted-foreground">{statIds.get(e.employee_id)?.tax_id || "·"}</DTCell>
              <DTCell>{empDeptMap.get(e.employee_id) || "—"}</DTCell>
              <DTCell className="font-mono text-xs text-muted-foreground">{statIds.get(e.employee_id)?.nssf_number || "·"}</DTCell>
              <DTCell numeric>{fmt(e.snapshot_basic_salary)}</DTCell>
              {READONLY_FIELDS.map(([k]) => (
                <DTCell key={k} numeric className="text-muted-foreground">{fmt(Number(e[k as keyof PayrollEntry] ?? 0))}</DTCell>
              ))}
              {NUMERIC_INPUT_FIELDS.map(([k]) => {
                const cur = draft[e.id]?.[k as keyof PayrollEntry] ?? (e[k as keyof PayrollEntry] as number);
                return (
                  <DTCell key={k} numeric>
                    {canEdit ? (
                      <NumberInput
                        value={cur as number}
                        onValueChange={val => onChange(e.id, k, val ?? 0)}
                        onBlur={() => onBlur(e.id, k)}
                        className="w-20 h-7 px-1 text-right font-mono text-xs bg-transparent border border-border rounded focus:outline-none focus:border-primary"
                      />
                    ) : <span className="font-mono text-xs">{fmt(cur as number)}</span>}
                  </DTCell>
                );
              })}
              <DTCell numeric className="font-semibold">{fmt(e.gross_salary)}</DTCell>
              <DTCell numeric>{fmt(e.paye)}</DTCell>
              <DTCell numeric>{fmt(e.nssf_employee)}</DTCell>
              <DTCell numeric>{fmt(e.gepf_employee)}</DTCell>
              <DTCell numeric className="font-bold text-emerald-700 dark:text-emerald-400">{fmt(e.net_salary)}</DTCell>
              <DTCell>
                <Button size="sm" variant="ghost" title="Print this slip" onClick={() => exportSingleSalarySlip(e, period, statIds)}>
                  <Printer className="w-3.5 h-3.5" />
                </Button>
              </DTCell>
            </DTRow>
          ))}
          {filtered.length > 0 && (
            <DTRow className="bg-muted/40 font-semibold border-t-2 border-border">
              <DTCell>TOTAL</DTCell>
              <DTCell />
              <DTCell />
              <DTCell />
              <DTCell />
              <DTCell numeric>{fmt(totals.basic)}</DTCell>
              {READONLY_FIELDS.map(([k]) => <DTCell key={k} numeric>{k==="public_holiday_earned"?fmt(totals.holiday):k==="off_days_total"?fmt(totals.off):null}</DTCell>)}
              {NUMERIC_INPUT_FIELDS.map(([k]) => <DTCell key={k} />)}
              <DTCell numeric>{fmt(totals.gross)}</DTCell>
              <DTCell numeric>{fmt(totals.paye)}</DTCell>
              <DTCell numeric>{fmt(totals.nssf)}</DTCell>
              <DTCell numeric>{fmt(totals.gepf)}</DTCell>
              <DTCell numeric className="text-emerald-700 dark:text-emerald-400 font-bold">{fmt(totals.net)}</DTCell>
              <DTCell />
            </DTRow>
          )}
        </DTBody>
      </DataTable>
    </div>
  );
};

const TaxesPanel = ({ entries }: { entries: PayrollEntry[] }) => {
  const { data: settings } = useLatestPayrollSettings();
  const pct = (v: number | null | undefined) => (v == null ? "" : ` ${Number(v)}%`);
  const tot = entries.reduce((a, e) => ({
    nssf_e: a.nssf_e + e.nssf_employee, nssf_er: a.nssf_er + e.nssf_employer,
    paye: a.paye + e.paye, sdl: a.sdl + e.sdl_amount, wcf: a.wcf + e.wcf_amount, gross: a.gross + e.gross_salary,
  }), { nssf_e: 0, nssf_er: 0, paye: 0, sdl: 0, wcf: 0, gross: 0 });
  const cards: [string, number, string][] = [
    [`NSSF Employee${pct(settings?.nssf_employee_pct)}`, tot.nssf_e, "Deducted from employees"],
    [`NSSF Employer${pct(settings?.nssf_employer_pct)}`, tot.nssf_er, "Paid by company"],
    ["PAYE", tot.paye, "Income tax (TRA)"],
    [`SDL${pct(settings?.sdl_pct)}`, tot.sdl, "Skills Development Levy"],
    [`WCF${pct(settings?.wcf_pct)}`, tot.wcf, "Workers Compensation Fund"],
    ["Gross Salaries", tot.gross, "Sum of all gross pay"],
  ];
  return (
    <PageSection card={false}>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {cards.map(([title, value, sub]) => (
          <div key={title} className="rounded-md border border-border bg-card p-4">
            <div className="text-xs uppercase tracking-wider text-muted-foreground">{title}</div>
            <div className="text-2xl font-bold font-mono mt-1">{fmt(value)}</div>
            <div className="text-xs text-muted-foreground mt-1">{sub}</div>
          </div>
        ))}
      </div>
    </PageSection>
  );
};

const ChecklistPanel = ({ periodId,year,month,site,entries,status }: { periodId:string;year:number;month:number;site:string;entries:PayrollEntry[];status:string }) => {
  const {activeCasinoId}=useCasino();
  const checklist=usePayrollChecklist(periodId);
  const advances=useStaffAdvances(year,month);
  const first=year+"-"+String(month).padStart(2,"0")+"-01";
  const bank=useBankExport(periodId),staff=useEmployees(),loans=useStaffLoans(),sheet=useMonthlyAttendance(first);
  const {user,roles}=useAuth();
  const source=useQuery({queryKey:["pay-check",site,periodId,first,user?.id],enabled:site===activeCasinoId,retry:false,queryFn:async()=>{
    const [rules,payments]=await Promise.all([
      supabase.from("payroll_settings").select("hours_per_month,working_days,overtime_enabled,prorata_enabled,night_hours_per_day,nssf_employee_pct,nssf_employer_pct,nssf_employee_multiplier").eq("casino_id",site).lte("effective_from",first).order("effective_from",{ascending:false}).limit(1).maybeSingle(),
      supabase.from("staff_loan_payments").select("loan_id,amount").eq("period_id",periodId)
    ]);
    if(rules.error||payments.error)throw Error("Payroll verification unavailable");
    return {settings:rules.data,payments:payments.data||[]};
  }});
  const capability=useQuery({queryKey:["hr-enabled",site,roles,user?.id],enabled:site===activeCasinoId&&roles.some(r=>["hr","super_admin"].includes(r)),retry:false,queryFn:()=>peopleRpc<{staff_actual?:boolean}>("cms_people_capabilities",{p_casino:site})});
  const actual=useQuery({queryKey:["pay-check-actual",site,first,user?.id,roles],enabled:capability.data?.staff_actual===true&&site===activeCasinoId&&roles.some(r=>["hr","super_admin","manager"].includes(r)),retry:false,queryFn:()=>peopleRpc<Session[]>("cms_staff_actual_month",{p_casino:site,p_month:first})});
  const required=[checklist,advances,bank,staff,loans,sheet,source];
  const isLoading=required.some(q=>q.isLoading);
  const busy=required.some(q=>q.isFetching)||actual.isFetching;
  function recheck(){for(const q of required)void q.refetch();if(capability.data?.staff_actual===true)void actual.refetch()}
  if(isLoading)return <p>Loading payroll sources…</p>;
  if(!entries.length)return <p>Load payroll entries before validation.</p>;
  if(site!==activeCasinoId||entries.some(e=>e.casino_id!==site||e.period_id!==periodId))return <p role="alert">Check the period and location.</p>;
  if(required.some(q=>q.isError||!q.data))return <p role="alert">Not all payroll sources are available. <Button disabled={busy} onClick={recheck}>Retry verification</Button></p>;
  const rows=[...(checklist.data||[])];
  for(const entry of entries){
    const ids=new Set(loans.data?.filter(l=>l.casino_id===site&&l.employee_id===entry.employee_id).map(l=>l.id));
    const payment=source.data?.payments.filter(p=>ids.has(p.loan_id)).reduce((v,p)=>v+Number(p.amount),0)??0;
    rows.push(...payrollCheck({entry,draft:status==="draft",month:first,bank:bank.data||[],sheet:sheet.data||[],person:staff.data?.find(p=>p.id===entry.employee_id),settings:source.data?.settings,payment,actual:actual.isError?undefined:actual.data}));
    const items=(advances.data||[]).filter(a=>a.employee_id===entry.employee_id&&a.casino_id===site);
    const paid=items.filter(a=>a.paid_out).reduce((total,a)=>total+Number(a.amount),0);
    const who={entry_id:entry.id,employee_id:entry.employee_id,full_name:entry.snapshot_full_name};
    if(paid!==Number(entry.salary_advances))rows.push({...who,severity:"error",issue:"Paid advances "+fmt(paid)+" · deducted "+fmt(entry.salary_advances)+". Reconcile before approval."});
    if(items.some(a=>!a.paid_out))rows.push({...who,severity:"warning",issue:"Unpaid advances excluded from paid total"});
  }
  for(const a of advances.data||[]){
    if(a.paid_out&&a.casino_id===site&&!entries.some(e=>e.employee_id===a.employee_id))rows.push({entry_id:a.id,employee_id:a.employee_id,full_name:staff.data?.find(e=>e.id===a.employee_id)?.full_name||"Unlinked employee",severity:"error",issue:"Issued advance has no matching payroll entry"});
  }
  for(const b of bank.data||[]){
    if(!entries.some(e=>e.employee_id===b.employee_id))rows.push({entry_id:b.id,employee_id:b.employee_id,full_name:b.name,severity:"error",issue:"Bank export has no matching payroll entry"});
  }
  return <div className="space-y-6"><ReviewTable rows={rows} isLoading={isLoading} busy={busy} first={first} recheck={recheck} hasActual={!!actual.data&&!actual.isError}/><PayrollPlanReview site={site} month={first} sheet={sheet.data||[]}/></div>;
};
const LegacyChecklist = ({ periodId }: { periodId: string }) => {
  const { data: rows = [], isLoading } = usePayrollChecklist(periodId);
  return <ReviewTable rows={rows} isLoading={isLoading}/>;
};
function ReviewTable({rows,isLoading,busy,first,recheck,hasActual}:{rows:NonNullable<ReturnType<typeof usePayrollChecklist>["data"]>;isLoading:boolean;busy?:boolean;first?:string;recheck?:()=>void;hasActual?:boolean}){
  const errors = rows.filter(r => r.severity === "error");
  const warnings = rows.filter(r => r.severity === "warning");

  return (
    <PageSection card={false}>
      <div className="flex gap-3 mb-3">
        {recheck&&<><Button disabled={busy} onClick={recheck}>Recheck</Button>
        <Button variant="outline" disabled={busy} onClick={()=>void downloadXlsx("Payroll-check-"+first+".xlsx",[{name:"Exceptions",rows:[["Employee","Severity","Check"],...rows.map(r=>[r.full_name,r.severity,r.issue])]}])}>Export checks</Button>
        <div className="text-xs max-w-xs">Read-only comparison with current sources. Bonus periods may differ. {hasActual?"Actual shift intervals include breaks.":"Actual shifts unavailable. Verify separately."}</div></>}
        <div className="rounded-md border border-border bg-card px-4 py-2">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">Errors</div>
          <div className={`text-2xl font-bold font-mono ${errors.length ? "text-destructive" : "text-emerald-600"}`}>{errors.length}</div>
        </div>
        <div className="rounded-md border border-border bg-card px-4 py-2">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">Warnings</div>
          <div className="text-2xl font-bold font-mono text-amber-600">{warnings.length}</div>
        </div>
      </div>
      <DataTable>
        <DTHead>
          <DTRow>
            <DTHeader>Severity</DTHeader>
            <DTHeader>Employee</DTHeader>
            <DTHeader>Issue</DTHeader>
          </DTRow>
        </DTHead>
        <DTBody>
          {isLoading && <DTRow><DTCell colSpan={3} className="py-6 text-center text-muted-foreground">Loading…</DTCell></DTRow>}
          {!isLoading && rows.length === 0 && (
            <DTRow><DTCell colSpan={3} className="py-8 text-center text-emerald-600">No exceptions in this checklist</DTCell></DTRow>
          )}
          {[...errors, ...warnings].map((r, i) => (
            <DTRow key={`${r.entry_id}-${i}`}>
              <DTCell className={r.severity === "error" ? "text-destructive font-semibold uppercase text-xs" : "text-amber-600 uppercase text-xs"}>{r.severity}</DTCell>
              <DTCell className="font-medium">{r.full_name}</DTCell>
              <DTCell>{r.issue}</DTCell>
            </DTRow>
          ))}
        </DTBody>
      </DataTable>
    </PageSection>
  );
};


const SlipsPanel = ({ entries, period, periodLabel }: { entries: PayrollEntry[]; period: any; periodLabel: string }) => {
  const statIds = useStatutoryNumbers();
  return (
  <PageSection card={false}>
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
      {entries.map(e => (
        <div key={e.id} className="rounded-md border border-border bg-card p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-semibold">{e.snapshot_full_name}</div>
              <div className="text-xs text-muted-foreground">{e.snapshot_position} · {periodLabel}</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => exportSingleSalarySlip(e, period, statIds)}>
              <Printer className="w-3.5 h-3.5 mr-1" /> PDF
            </Button>
          </div>
          <table className="w-full text-xs mt-3 font-mono">
            <tbody>
              <tr><td className="text-muted-foreground">Basic</td><td className="text-right">{fmt(e.snapshot_basic_salary)}</td></tr>
              <tr><td className="text-muted-foreground">Public Holiday Earned ({e.public_holiday_worked} day(s), {e.hrs_worked_on_holiday} recorded h)</td><td className="text-right">{fmt(e.public_holiday_earned)}</td></tr>
              <tr><td className="text-muted-foreground">Gross</td><td className="text-right">{fmt(e.gross_salary)}</td></tr>
              <tr><td className="text-muted-foreground">PAYE</td><td className="text-right">({fmt(e.paye)})</td></tr>
              <tr><td className="text-muted-foreground">NSSF Employee</td><td className="text-right">({fmt(e.nssf_employee)})</td></tr>
              <tr><td className="text-muted-foreground">GEPF</td><td className="text-right">({fmt(e.gepf_employee)})</td></tr>
              <tr><td className="font-semibold pt-1">NET</td><td className="text-right font-bold pt-1">{fmt(e.net_salary)}</td></tr>
            </tbody>
          </table>
        </div>
      ))}
    </div>
  </PageSection>
  );
};

const ACTION_LABELS: Record<string, string> = {
  period_created: "Period created",
  period_duplicated: "Duplicated from previous period",
  hr_approved: "HR approved",
  manager_approved: "Manager approved & locked",
  reverted_to_draft: "Reverted to draft",
  unlocked: "Unlocked by administrator",
  rebuilt: "Rebuilt from scratch",
};

const AuditPanel = ({ periodId,validate }: { periodId: string;validate:boolean }) => {
  const { data: log = [], isLoading } = usePayrollAuditLog(periodId);
  return (
    <PageSection card={false}>
      <div className="flex items-center gap-2 mb-3 text-sm text-muted-foreground">
        <History className="w-4 h-4" /> Approvals, reverts and unlocks
        {validate&&<Button size="sm" variant="outline" disabled={!log.length} onClick={()=>void downloadXlsx("Payroll-history.xlsx",[{name:"Changes",rows:[["Time UTC","Action"],...log.map(r=>[r.created_at,r.action])]}])}>Export changes</Button>}
      </div>
      {isLoading ? (
        <div className="text-sm text-muted-foreground p-4">Loading audit log…</div>
      ) : log.length === 0 ? (
        <div className="text-sm text-muted-foreground p-4">No audit entries yet.</div>
      ) : (
        <DataTable>
          <DTHead>
            <DTRow>
              <DTHeader>When</DTHeader>
              <DTHeader>Action</DTHeader>
              <DTHeader>Actor</DTHeader>
              <DTHeader>Details</DTHeader>
            </DTRow>
          </DTHead>
          <DTBody>
            {log.map(row => (
              <DTRow key={row.id}>
                <DTCell className="font-mono text-xs whitespace-nowrap">{fmtDateTime(row.created_at)}</DTCell>
                <DTCell className="font-medium">{ACTION_LABELS[row.action] ?? row.action}</DTCell>
                <DTCell className="font-mono text-xs text-muted-foreground">
                  {row.actor_id ? row.actor_id.slice(0, 8) : "—"}
                </DTCell>
                <DTCell className="text-xs text-muted-foreground">
                  {row.details && Object.keys(row.details).length > 0
                    ? <code className="font-mono">{JSON.stringify(row.details)}</code>
                    : "—"}
                </DTCell>
              </DTRow>
            ))}
          </DTBody>
        </DataTable>
      )}
    </PageSection>
  );
};

const BankExportButton = ({ entries, period }: any) => {
  const [open, setOpen] = useState(false);
  const [fmtSel, setFmtSel] = useState<BankFormat>("default");
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <FileSpreadsheet className="w-4 h-4 mr-1" /> Bank CSV
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Export Bank CSV</DialogTitle></DialogHeader>
          <div className="space-y-2 py-2">
            <label className="block text-sm">
              <input type="radio" name="bf" checked={fmtSel === "default"} onChange={() => setFmtSel("default")} className="mr-2" />
              BANK1 default (ID, NAME, ACCOUNT, AMOUNT, BANK, BRANCH, DESCRIPTION)
            </label>
            <label className="block text-sm">
              <input type="radio" name="bf" checked={fmtSel === "crdb"} onChange={() => setFmtSel("crdb")} className="mr-2" />
              CRDB (CRDB_SALARY_&lt;MONTH&gt;_&lt;YEAR&gt;.csv)
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => { exportBankCsv(entries, period, fmtSel); setOpen(false); }}>Export</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default PayrollPeriodPage;
