import { fireEvent, screen, render, cleanup, waitFor } from "@testing-library/react";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { vi, beforeEach, afterEach, it, expect } from "vitest";
import CollectionsTab from "./CollectionsTab";
const ctx=vi.hoisted(()=>({rpc:vi.fn(),error:vi.fn(),role:"finance_manager",source:"office",final:false}));
vi.mock("@/lib/business-day",()=>({getBusinessDate:()=>"2026-12-29"}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:[ctx.role]})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"aru"})}));
vi.mock("@/hooks/use-mobile",()=>({useIsMobile:()=>false}));
vi.mock("@/hooks/use-fin",()=>({useFinWallets:()=>({data:[{id:"cash",currency:"TZS",name:"Cash"}]}),useFinCategories:()=>({data:[{id:"c",bucket:"collection",is_active:true,name:"Collection"},{id:"k",bucket:"capex",is_active:true,name:"CAPEX"}]})}));
vi.mock("@/hooks/use-other-incomes",()=>({useOtherIncomes:()=>({data:[]}),useAddOtherIncome:()=>({}),useUpdateOtherIncome:()=>({}),useDeleteOtherIncome:()=>({})}));
vi.mock("@/hooks/use-boss-final-rows",()=>({useBossFinalRows:()=>({data:[{entry_id:ctx.final?"exp":null}]})}));
vi.mock("sonner",()=>({toast:{error:ctx.error,success:vi.fn()}}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:"div",PageSection:"section"}));
vi.mock("@/components/office/office-shell",()=>({OfficeHeaderActions:"div",useOfficePeriod:()=>({period:{from:"2026-12-01",to:"2026-12-31"}})}));
vi.mock("@/components/ui/smart-table",()=>({SmartTable:({data,columns}:any)=><>{data.map((r:any)=><div key={r.id}>{columns.find((c:any)=>c.key==="actions").accessor(r)}</div>)}</>}));
vi.mock("@/components/ui/responsive-dialog",()=>({ResponsiveDialog:({open,children}:any)=>open?<div role="dialog">{children}</div>:null}));
vi.mock("@/components/ui/select",()=>({Select:({value,onValueChange,children,disabled}:any)=><select value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{children}</select>,SelectContent:({children}:any)=>children,SelectItem:"option",SelectTrigger:()=>null,SelectValue:()=>null}));
vi.mock("@/components/ui/number-input",()=>({NumberInput:({value,onValueChange}:any)=><input data-testid="amount" value={value} onChange={e=>onValueChange(e.target.value)}/>}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:ctx.rpc,from:()=>{const chain:any={order:()=>({data:[{id:"exp",source:ctx.source,business_date:"2026-12-05",amount:10,amount_tzs:10,fin_categories:{name:"Collection"}}]})};for(const k of ["select","eq","in","gte","lte","is"])chain[k]=()=>chain;return chain;}}}));
beforeEach(()=>{
 ctx.source="office";ctx.role="finance_manager";ctx.final=false;ctx.error.mockReset();
 ctx.rpc.mockReset().mockResolvedValue({data:{revision:"rev",day:"2026-12-05",amount:10,category:"c",wallet:"cash",note:"initial"}});
});
afterEach(cleanup);
function open(){render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><CollectionsTab/></QueryClientProvider></MemoryRouter>)}
it.each(["in","out"])("saves original %s once",async mode=>{
 open();fireEvent.click(await screen.findByLabelText("Edit linked expense"));
 const dialog=await screen.findByRole("dialog");
 expect(dialog.querySelector("input[type=date]")?.hasAttribute("disabled")).toBe(true);
 const fields=dialog.querySelectorAll("select");
 expect(fields[2].disabled).toBe(true);
 fireEvent.change(fields[0],{target:{value:mode}});
 fireEvent.change(fields[1],{target:{value:"k"}});
 fireEvent.change(screen.getByTestId("amount"),{target:{value:"125"}});
 fireEvent.change(screen.getByDisplayValue("initial"),{target:{value:"changed"}});
 fireEvent.click(screen.getByText("Save"));await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(ctx.rpc).toHaveBeenCalledTimes(2);
 expect(ctx.rpc).toHaveBeenLastCalledWith("office_collection_edit",{p_site:"aru",p_expense:"exp",p_revision:"rev",p_patch:{category:"k",amount:mode==="out"?125:-125,note:"changed"}});
});
it.each(["live_game","slots"])("routes %s to source",async source=>{
 ctx.source=source;open();expect((await screen.findByRole("link")).getAttribute("href")).toBe("/expenses");expect(ctx.rpc).not.toHaveBeenCalled();
});
it("keeps manager approval boundary",async()=>{ctx.role="manager";open();await screen.findByText("Add Collection");expect(screen.queryByLabelText("Edit linked expense")).toBeNull()});
it("does not edit final",async()=>{ctx.final=true;open();await screen.findByText("Unmark");expect(screen.queryByLabelText("Edit linked expense")).toBeNull()});
it("explains mismatches",async()=>{ctx.rpc.mockResolvedValue({error:{message:"Reconcile wallet"}});open();fireEvent.click(await screen.findByLabelText("Edit linked expense"));await waitFor(()=>expect(ctx.error).toHaveBeenCalledWith("Reconcile wallet"));expect(screen.queryByRole("dialog")).toBeNull()});
it.each(["finance_manager","super_admin"])("opens 5 Dec on 29 Dec for %s",async role=>{
 ctx.role=role;open();fireEvent.click(await screen.findByLabelText("Edit linked expense"));
 const date=(await screen.findByRole("dialog")).querySelector<HTMLInputElement>("input[type=date]");
 expect(date?.value).toBe("2026-12-05");expect(date?.disabled).toBe(true);
});
