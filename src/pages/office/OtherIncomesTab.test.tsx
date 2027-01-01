import { render, fireEvent, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi, it, expect, beforeEach, afterEach } from "vitest";
import OtherIncomesTab from "./OtherIncomesTab";
const ctx=vi.hoisted(()=>({
 role:"manager", opened:true, closed:false, frozen:false, site:"aru",
 from:"2026-12-01",to:"2026-12-31",year:2026,month:12,
 add:vi.fn(), error:vi.fn()
}));
vi.mock("@/lib/business-day",()=>({getBusinessDate:()=>"2027-01-01"}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:[ctx.role]})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:ctx.site})}));
vi.mock("@/hooks/use-mobile",()=>({useIsMobile:()=>false}));
vi.mock("@/components/office/office-shell",()=>({OfficeHeaderActions:"div",useOfficePeriod:()=>({period:{mode:"month",from:ctx.from,to:ctx.to,year:ctx.year,month:ctx.month}})}));
vi.mock("@/hooks/use-fin-month-opening",async importOriginal=>{
 const actual=await importOriginal<typeof import("@/hooks/use-fin-month-opening")>();
 return {...actual,useMonthOpenings:()=>({isSuccess:true,data:ctx.opened?[{year:ctx.year,month:ctx.month}]:[]})};
});
vi.mock("@/hooks/use-fin-month-closures",()=>({useMonthClosures:()=>({isSuccess:true,data:ctx.closed?[{year:ctx.year,month:ctx.month}]:[]})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:async()=>({data:ctx.frozen,error:null})}}));
vi.mock("@/hooks/use-fin",()=>({useFinWallets:()=>({data:[{id:"wallet",currency:"TZS",name:"Cash"}]}),useFinCategories:()=>({data:[]})}));
vi.mock("@/hooks/use-other-incomes",()=>({useOtherIncomes:()=>({data:[{id:"old",business_date:"2026-12-01",source:"commission",amount:100,currency:"TZS"}]}),useAddOtherIncome:()=>({mutateAsync:ctx.add}),useUpdateOtherIncome:()=>({}),useDeleteOtherIncome:()=>({}),OTHER_INCOME_SOURCES:[{value:"commission",label:"Commission"}],ALL_INCOME_SOURCES:[{value:"commission",label:"Commission"}]}));
vi.mock("sonner",()=>({toast:{error:ctx.error,success:vi.fn()}}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:"div",PageSection:({children}:any)=><section>{children}</section>}));
vi.mock("@/components/ui/smart-table",()=>({SmartTable:({columns,data}:any)=><div>{data.map((r:any)=><div key={r.id}>{columns.find((c:any)=>c.key==="actions").accessor(r)}</div>)}</div>}));
vi.mock("@/components/ui/responsive-dialog",()=>({ResponsiveDialog:({open,children}:any)=>open?<div role="dialog">{children}</div>:null}));
vi.mock("@/components/ui/select",()=>({Select:({value,onValueChange,children}:any)=><select value={value} onChange={e=>onValueChange(e.target.value)}>{children}</select>,SelectContent:({children}:any)=>children,SelectItem:"option",SelectTrigger:()=>null,SelectValue:()=>null}));
vi.mock("@/components/ui/number-input",()=>({NumberInput:({value,onValueChange}:any)=><input data-testid="amount" value={value} onChange={e=>onValueChange(e.target.value)}/>})); 
beforeEach(()=>{Object.assign(ctx,{role:"manager",opened:true,closed:false,frozen:false,site:"aru",from:"2026-12-01",to:"2026-12-31",year:2026,month:12});ctx.add.mockReset().mockResolvedValue(undefined);ctx.error.mockReset();});
afterEach(cleanup);
const open=()=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><OtherIncomesTab/></QueryClientProvider>);
it("manager can add in past open month but cannot edit/delete existing rows",async()=>{
 open();fireEvent.click(await screen.findByRole("button",{name:"Add Transaction"}));
 const dialog=await screen.findByRole("dialog");
 const date=dialog.querySelector("input[type=date]")!;
 expect(date.getAttribute("min")).toBe("2026-12-01");
 expect(date.getAttribute("max")).toBe("2026-12-31");
 expect(date.hasAttribute("disabled")).toBe(false);
 expect(screen.queryByLabelText("Edit")).toBeNull();
 expect(screen.queryByLabelText("Delete")).toBeNull();
 fireEvent.change(date,{target:{value:"2026-12-15"}});
 fireEvent.change(dialog.querySelectorAll("select")[1],{target:{value:"wallet"}});
 fireEvent.change(screen.getByTestId("amount"),{target:{value:"125"}});
 fireEvent.click(screen.getByText("Save"));
 await waitFor(()=>expect(ctx.add).toHaveBeenCalledWith(expect.objectContaining({business_date:"2026-12-15",wallet_id:"wallet",amount:125})));
});
it.each(["closed","not opened","frozen","shift manager"])("does not show Add for %s",async state=>{
 if(state==="closed")ctx.closed=true;
 if(state==="not opened")ctx.opened=false;
 if(state==="frozen")ctx.frozen=true;
 if(state==="shift manager")ctx.role="shift_manager";
 open();await waitFor(()=>expect(screen.queryByRole("button",{name:"Add Transaction"})).toBeNull());
});
it("rejects an out-of-month date even when submitted directly",async()=>{
 open();fireEvent.click(await screen.findByRole("button",{name:"Add Transaction"}));
 fireEvent.change((await screen.findByRole("dialog")).querySelector("input[type=date]")!,{target:{value:"2027-01-01"}});
 fireEvent.click(screen.getByText("Save"));
 expect(ctx.error).toHaveBeenCalled();
 expect(ctx.add).not.toHaveBeenCalled();
});
it("Finance Manager retains edit and delete controls",async()=>{
 ctx.role="finance_manager";ctx.closed=true;
 open();expect(await screen.findByLabelText("Edit")).toBeTruthy();
 expect(screen.getByLabelText("Delete")).toBeTruthy();
});
