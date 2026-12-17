import { it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { HistoricalInbox } from "./IncidentRegister";
import { CctvHistory } from "./CctvHistory";

const fixture = vi.hoisted(()=>({
  rpc:vi.fn(), report:{id:"synthetic1",incident_date:"2026-12-10",incident_time:"15:00:00",
  incident:"Training event",dealer_name:"Example",department:"game",outcome:"Closed",violation_type:"Example"},
}));
vi.mock("./people-api",()=>({peopleRpc:fixture.rpc}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({user:{id:"reviewer"},casinoId:"aru",roles:["hr"]})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:"aru",code:"ARU"}})}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyEffectivePerms:()=>({
  data:["incidents","disciplinary_cases","staff_master"].map(module_key=>({module_key,can_view:true,can_write:true,day_horizon:"all"}))
})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{from:()=>({
  select(){return this},eq(){return this},lte(){return this},order(){return this},
  range:async()=>({data:[fixture.report]}),maybeSingle:async()=>({data:fixture.report})
})}}));
afterEach(()=>{cleanup();fixture.rpc.mockReset();});

it("links through the historical inbox, reads history and corrects the link without opening a case",async()=>{
  const client=new QueryClient();
  const openCase=vi.fn();
  const staff=[{id:"p1",label:"Example One · Pit"},{id:"p2",label:"Example Two · Pit"}];
  let links:{id:string;employee:string;name:string;duty:string}[]=[];
  fixture.rpc.mockImplementation(async(name,args)=>{
    if(name==="cms_cctv_feed")return [];
    if(name==="cms_archive_history")return links.map(l=>({id:fixture.report.id,duty:l.duty,at:"2026-12-10T15:00"}));
    if(name!=="cms_archive_staff")throw Error("Unexpected request");
    if(args.p_action==="Link")links=[{id:"l1",employee:args.p_employee,name:"Example One",duty:args.p_duty}];
    if(args.p_action==="Unlink")links=[];
    return {version:"v1",links,staff};
  });
  render(<QueryClientProvider client={client}><HistoricalInbox site="aru" review={openCase}/>
    <CctvHistory actor="reviewer" site="aru" id="p1" month="2026-12"/></QueryClientProvider>);
  fireEvent.click(await screen.findByText(/Training event/));
  const link=await screen.findByText("Link to employee");
  expect(link).toHaveProperty("disabled",true);
  fireEvent.change(screen.getByLabelText("Staff on report date"),{target:{value:"p1"}});
  fireEvent.change(screen.getByLabelText("Role on report"),{target:{value:"Dealer"}});
  fireEvent.click(link);
  await screen.findByText(/Linked historical reports · 1/);
  expect(fixture.rpc).toHaveBeenCalledWith("cms_archive_staff",expect.objectContaining({
    p_action:"Link",p_casino:"aru",p_employee:"p1",p_version:"v1",p_incident:"synthetic1",p_duty:"Dealer"
  }));
  await waitFor(()=>expect(screen.getByText("Remove link")).toHaveProperty("disabled",false));
  fireEvent.click(screen.getByText("Remove link"));
  expect(screen.getByText("Confirm removal")).toHaveProperty("disabled",true);
  fireEvent.change(screen.getByLabelText("Reason for removal"),{target:{value:"Test correction"}});
  fireEvent.click(screen.getByText("Confirm removal"));
  await screen.findByText(/Link removed/);
  expect(screen.queryByText(/Linked historical reports/)).toBeNull();
  expect(openCase).not.toHaveBeenCalled();
  expect(fixture.rpc.mock.calls.some(([n])=>/case|warning|step|submit/.test(n))).toBe(false);
});
