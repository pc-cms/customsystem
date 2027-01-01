import { fireEvent, screen, render, cleanup, waitFor } from "@testing-library/react";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { vi, beforeEach, afterEach, it, expect } from "vitest";
import CollectionsTab from "./CollectionsTab";
const ctx=vi.hoisted(()=>({rpc:vi.fn(),error:vi.fn(),role:"finance_manager",source:"office",closed:false,final:false,workday:"2026-12-29",opened:true}));
vi.mock("@/lib/business-day",()=>({getBusinessDate:()=>ctx.workday}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:[ctx.role]})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"aru"})}));
vi.mock("@/hooks/use-mobile",()=>({useIsMobile:()=>false}));
vi.mock("@/hooks/use-fin",()=>({useFinWallets:()=>({data:[{id:"cash",currency:"TZS",name:"Cash"}]}),useFinCategories:()=>({data:[{id:"c",bucket:"collection",is_active:true,name:"Collection"},{id:"k",bucket:"capex",is_active:true,name:"CAPEX"},{id:"rent",name:"Rent",bucket:"expense",is_active:true}]})}));
vi.mock("@/hooks/use-other-incomes",()=>({useOtherIncomes:()=>({data:ctx.source==="direct"?[{id:"direct",fx_rate:1,wallet_id:"cash",fin_category_id:"c",business_date:"2026-12-05",amount:-10,currency:"TZS",fin_categories:{name:"Collection"}}]:[]}),useAddOtherIncome:()=>({}),useUpdateOtherIncome:()=>({}),useDeleteOtherIncome:()=>({})}));
vi.mock("@/hooks/use-fin-month-opening",()=>({useMonthOpenings:()=>({data:ctx.opened?[{year:2026,month:12}]:[],isSuccess:true}),monthStatusOf:(o:any[],c:any[],y:number,m:number)=>c.some(x=>x.year===y&&x.month===m)?"closed":o.some(x=>x.year===y&&x.month===m)?"open":"not_opened"}));
vi.mock("@/hooks/use-fin-month-closures",()=>({useMonthClosures:()=>({data:[],isSuccess:true})}));
vi.mock("@/hooks/use-fin-month-finance",()=>({useMonthFinance:()=>({data:{status:ctx.closed?"closed":"open"},isSuccess:true})}));
vi.mock("@/hooks/use-boss-final-rows",()=>({useBossFinalRows:()=>({data:[{month_closed:ctx.closed,entry_id:ctx.final?"exp":null}]})}));
vi.mock("sonner",()=>({toast:{error:ctx.error,success:vi.fn()}}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:"div",PageSection:"section"}));
vi.mock("@/components/office/office-shell",()=>({OfficeHeaderActions:"div",useOfficePeriod:()=>({period:{from:"2026-12-01",to:"2026-12-31"}})}));
vi.mock("@/components/ui/smart-table",()=>({SmartTable:({data,columns}:any)=><>{data.map((r:any)=><div key={r.id}>{columns.find((c:any)=>c.key==="category").accessor(r)}{columns.find((c:any)=>c.key==="actions").accessor(r)}</div>)}</>}));
vi.mock("@/components/ui/responsive-dialog",()=>({ResponsiveDialog:({open,children}:any)=>open?<div role="dialog">{children}</div>:null}));
vi.mock("@/components/ui/select",()=>({Select:({value,onValueChange,children,disabled}:any)=><select value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{children}</select>,SelectContent:({children}:any)=>children,SelectItem:"option",SelectTrigger:()=>null,SelectValue:()=>null}));
vi.mock("@/components/ui/number-input",()=>({NumberInput:({value,onValueChange}:any)=><input data-testid="amount" value={value} onChange={e=>onValueChange(e.target.value)}/>}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:ctx.rpc,from:()=>{const chain:any={order:()=>({data:ctx.source==="direct"?[]:[{id:"exp",approved:true,wallet_id:"cash",fin_category_id:"c",source:ctx.source,business_date:"2026-12-05",amount:10,amount_tzs:10,fin_categories:{name:"Collection"}}]})};for(const k of ["select","eq","in","gte","lte","is"])chain[k]=()=>chain;return chain;}}}));
beforeEach(()=>{
 ctx.source="office";ctx.role="finance_manager";ctx.final=false;ctx.closed=false;ctx.workday="2026-12-29";ctx.opened=true;ctx.error.mockReset();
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
it("does not edit final",async()=>{ctx.final=true;open();await screen.findByText("Add Collection");expect(screen.queryByText("Unmark")).toBeNull();expect(screen.queryByLabelText("Edit linked expense")).toBeNull()});
it("explains mismatches",async()=>{ctx.rpc.mockResolvedValue({error:{message:"Reconcile wallet"}});open();fireEvent.click(await screen.findByLabelText("Edit linked expense"));await waitFor(()=>expect(ctx.error).toHaveBeenCalledWith("Reconcile wallet"));expect(screen.queryByRole("dialog")).toBeNull()});
it.each(["finance_manager","super_admin"])("opens 5 Dec on 29 Dec for %s",async role=>{
 ctx.role=role;open();fireEvent.click(await screen.findByLabelText("Edit linked expense"));
 const date=(await screen.findByRole("dialog")).querySelector<HTMLInputElement>("input[type=date]");
 expect(date?.value).toBe("2026-12-05");expect(date?.disabled).toBe(true);
});
it.each(["move","delete"])("requires confirmation before %s",async action=>{
 ctx.rpc.mockResolvedValue({data:{revision:"r",amount:-10,category:"c",day:"2026-12-05",wallet:"cash"}});
 open();
 const edit=await screen.findByLabelText("Edit linked expense");
 expect(edit.nextElementSibling?.textContent).toBe("Move");
 expect(edit.nextElementSibling?.nextElementSibling?.getAttribute("title")).toBe("Delete");
 const button=screen.getByTitle(action==="move"?"Move":"Delete");
 fireEvent.click(button);
 fireEvent.click(await screen.findByText("Cancel"));
 expect(ctx.rpc).toHaveBeenCalledTimes(1);
 expect(ctx.rpc.mock.calls[0][1].p_action).toBe("preview");
 fireEvent.click(button);
 const confirm=await screen.findByText("Confirm "+action);
 if(action==="move"){
   expect(confirm.hasAttribute("disabled")).toBe(true);
   fireEvent.change(screen.getByLabelText("Category"),{target:{value:"rent"}});
 }
 fireEvent.click(confirm);
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(ctx.rpc).toHaveBeenCalledTimes(3);
 expect(ctx.rpc).toHaveBeenLastCalledWith("office_collection_action",{p_site:"aru",p_id:"exp",p_origin:"expense",p_action:action,p_revision:"r",p_patch:action==="move"?{category:"rent"}:null});
});
it("refuses a stale linked wallet", async()=>{
 ctx.rpc.mockResolvedValue({data:{revision:"r",amount:-10,category:"c",day:"2026-12-05",wallet:"other"}});
 open();fireEvent.click(await screen.findByTitle("Delete"));
 await waitFor(()=>expect(ctx.error).toHaveBeenCalledWith("Entry changed. Refresh and reopen"));
 expect(screen.queryByRole("dialog")).toBeNull();
});
it.each(["finance_manager","super_admin"])("edits earlier direct collection for %s",async role=>{
 ctx.role=role;ctx.source="direct";
 ctx.rpc.mockResolvedValue({data:{revision:"r",amount:-10,category:"c",day:"2026-12-05",wallet:"cash",note:"test"}});
 open();fireEvent.click(await screen.findByTitle("Edit"));
 await screen.findByRole("dialog");
 fireEvent.change(screen.getByTestId("amount"),{target:{value:"20"}});
 fireEvent.click(screen.getByText("Save"));
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(ctx.rpc).toHaveBeenLastCalledWith("office_collection_action",{p_site:"aru",p_id:"direct",p_origin:"entry",p_action:"edit",p_revision:"r",p_patch:{amount:-20,category:"c",day:"2026-12-05",wallet:"cash",note:"test"}});
});
it.each(["finance_manager","super_admin"])("shows only Edit/Move/Delete for %s",async role=>{
 ctx.role=role;open();
 const edit=await screen.findByLabelText("Edit linked expense");
 expect(Array.from(edit.parentElement!.querySelectorAll("button"),b=>b.title)).toEqual(["Edit linked expense","Move","Delete"]);
 expect(screen.getAllByRole("button",{name:"Final"})).toHaveLength(1);
 expect(ctx.rpc).not.toHaveBeenCalled();
});
it.each(["office","direct","marked"])("requires explicit header selection for %s",async source=>{
 ctx.final=source==="marked";ctx.source=ctx.final?"office":source;
 open();await screen.findByText(ctx.final?"Add Collection":"Move");
 await waitFor(()=>expect(screen.getByText("Final").hasAttribute("disabled")).toBe(false));
 fireEvent.click(screen.getByText("Final"));
 const confirm=await screen.findByText(ctx.final?"Confirm removal":"Confirm selection");
 expect(confirm.hasAttribute("disabled")).toBe(true);
 fireEvent.click(await screen.findByRole("radio"));
 expect(ctx.rpc).not.toHaveBeenCalled();
 fireEvent.click(confirm);
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(ctx.rpc).toHaveBeenCalledTimes(1);
 expect(ctx.rpc).toHaveBeenCalledWith(source==="direct"?"office_mark_final":"office_mark_final_expense",
 {p_site:"aru",p_entry:source==="direct"?"direct":"exp",p_amount:-10,p_final:!ctx.final});
});
it("prevents closed month marking",async()=>{
 ctx.closed=true;open();await screen.findByText("Month closed");
 expect(screen.getByText("Final").hasAttribute("disabled")).toBe(true);
});
for (const source of ["live_game","slots"]) {
 it.each(["edit","move","delete"])("confirms "+source+" %s with the original posting",async action=>{
  ctx.source=source;
  ctx.rpc.mockResolvedValue({data:{revision:"r",day:"2026-12-05",amount:-10,wallet:"cash",walletName:"Cash",category:"c",mismatch:true,note:"original"}});
  open();expect((await screen.findByRole("link")).getAttribute("href")).toBe("/expenses");
  fireEvent.click(screen.getByTitle(action==="edit"?"Edit linked expense":action==="move"?"Move":"Delete"));
  const dialog=await screen.findByRole("dialog");
  if(action==="edit"){
   const fields=dialog.querySelectorAll("select");
   expect(fields[0].disabled&&fields[2].disabled).toBe(true);
   expect(dialog.querySelector("input[type=date]")?.hasAttribute("disabled")).toBe(true);
   fireEvent.change(screen.getByTestId("amount"),{target:{value:"25"}});
  }
  if(action==="move")fireEvent.change(screen.getByLabelText("Category"),{target:{value:"rent"}});
  const confirm=screen.getByText(action==="edit"?"Save":"Confirm "+action);
  expect(confirm.hasAttribute("disabled")).toBe(true);
  expect(ctx.rpc).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("checkbox"));fireEvent.click(confirm);
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
  expect(ctx.rpc).toHaveBeenLastCalledWith("office_cage_collection",expect.objectContaining({p_site:"aru",p_origin:source,p_id:"exp",p_revision:"r",p_action:action,p_patch:expect.objectContaining({ack:true})}));
 });
}
it("restores CAPEX in ordinary Edit for an existing direct collection", async () => {
 ctx.source="direct";
 ctx.rpc.mockResolvedValue({data:{revision:"r",amount:-10,category:"c",day:"2026-12-05",wallet:"cash",note:"original"}});
 open();fireEvent.click(await screen.findByTitle("Edit"));
 const dialog=await screen.findByRole("dialog");
 const category=dialog.querySelectorAll("select")[1];
 expect(Array.from(category.options,o=>o.value)).toEqual(["c","k"]);
 fireEvent.change(category,{target:{value:"k"}});
 fireEvent.click(screen.getByText("Save"));
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(ctx.rpc).toHaveBeenLastCalledWith("office_collection_action",{
  p_site:"aru",p_id:"direct",p_origin:"entry",p_action:"edit",p_revision:"r",
  p_patch:{amount:-10,category:"k",day:"2026-12-05",wallet:"cash",note:"original"}
 });
});
it("moves a direct collection to CAPEX with only the category patch",async()=>{
 ctx.source="direct";
 ctx.rpc.mockResolvedValue({data:{revision:"r",amount:-10,category:"c",day:"2026-12-05",wallet:"cash",note:"original"}});
 open();fireEvent.click(await screen.findByTitle("Move"));
 await screen.findByRole("dialog");
 fireEvent.change(screen.getByLabelText("Move to"),{target:{value:"capex"}});
 fireEvent.change(screen.getByLabelText("Category"),{target:{value:"k"}});
 fireEvent.click(screen.getByText("Confirm move"));
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(ctx.rpc).toHaveBeenLastCalledWith("office_collection_action",{
  p_site:"aru",p_id:"direct",p_origin:"entry",p_action:"move",p_revision:"r",p_patch:{category:"k"}
 });
});

it("Manager adds signed Collection on 31 Dec from open prior month on Jan 1",async()=>{
 ctx.role="manager";ctx.workday="2027-01-01";open();
 fireEvent.click(await screen.findByText("Add Collection"));
 let dialog=await screen.findByRole("dialog");
 let date=dialog.querySelector<HTMLInputElement>("input[type=date]")!;
 expect(date.disabled).toBe(false);expect(date.value).toBe("2026-12-31");
 fireEvent.change(screen.getByTestId("amount"),{target:{value:"50000"}});
 fireEvent.click(screen.getByText("Save"));await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(ctx.rpc).toHaveBeenLastCalledWith("cms_add_office_collection",{p_site:"aru",p_day:"2026-12-31",p_wallet:"cash",p_category:"c",p_currency:"TZS",p_amount:-50000,p_note:""});
});
it("Manager cannot add into a closed or unopened historical month",async()=>{
 ctx.role="manager";ctx.workday="2027-01-01";ctx.closed=true;open();
 expect(screen.queryByText("Add Collection")).toBeNull();expect(ctx.rpc).not.toHaveBeenCalled();
});
