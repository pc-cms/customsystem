import {expect,it,vi} from "vitest";
import {exportNssfReport,exportSalarySlipsPrint} from "./payroll-exports";
import type {PayrollEntry,PayrollPeriod} from "@/hooks/use-payroll";
const download=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/excel-export",()=>({downloadXlsx:download}));
const e={employee_id:"synthetic",snapshot_full_name:"Synthetic Employee",gross_salary:613333,nssf_employee:61333,nssf_employer:61333,public_holiday_worked:1,hrs_worked_on_holiday:8,public_holiday_earned:40000,net_salary:490600} as PayrollEntry;
const p={year:2026,month:12} as PayrollPeriod;
it("exports employee and employer NSSF in separate columns without recalculating",()=>{
 exportNssfReport([e],p);const rows=download.mock.calls.at(-1)![1][0].rows;
 expect(rows[1]).toEqual(["#","NAME","NSSF NO.","GROSS SALARY","EMPLOYEE","EMPLOYER"]);
 expect(rows[2].slice(-2)).toEqual([61333,61333]);
});
it("prints one employee deduction, a separate employer amount and visible PH breakdown",()=>{
 const write=vi.fn();vi.spyOn(window,"open").mockReturnValue({document:{write,close:vi.fn()},focus:vi.fn(),print:vi.fn()} as unknown as Window);
 exportSalarySlipsPrint([e],p);const html=write.mock.calls[0][0];
 expect(html).toContain("Public Holiday Earned (1 day(s), 8 recorded hours)");expect(html).toContain("40 000");
 expect(html.match(/NSSF Employee/g)).toHaveLength(1);expect(html).toContain("Employer: NSSF / WCF / SDL");expect(html).toContain("490 600");
 vi.restoreAllMocks();
});
