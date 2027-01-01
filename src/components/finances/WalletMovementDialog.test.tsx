import { render,cleanup,fireEvent,screen,waitFor } from "@testing-library/react";
import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { vi,beforeEach,afterEach,it,expect } from "vitest";
import WalletMovementDialog from "./WalletMovementDialog";
const ctx=vi.hoisted(()=>({rpc:vi.fn(),open:true,frozen:false,reportUnknown:false,role:"manager",actual:100000,day:"2027-01-01"}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({user:{id:"manager-user"},roles:[ctx.role]})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"aru"})}));
vi.mock("@/lib/business-day",()=>({getBusinessDate:()=>ctx.day}));
vi.mock("@/hooks/use-fin-month-opening",()=>({useMonthOpenings:()=>({data:ctx.open?[{year:2026,month:12}]:[],isSuccess:true}),monthStatusOf:(o:any[],c:any[],y:number,m:number)=>o.some(x=>x.year===y&&x.month===m)?"open":"not_opened"}));
vi.mock("@/hooks/use-fin-month-closures",()=>({useMonthClosures:()=>({data:[],isSuccess:true})}));
vi.mock("@/hooks/use-fin-month-finance",()=>({useMonthFinance:()=>({data:ctx.reportUnknown?undefined:{status:ctx.frozen?"closed":"open"},isSuccess:true})}));
vi.mock("@/lib/fin-invalidate",()=>({invalidateFinance:vi.fn()}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:ctx.rpc}}));
vi.mock("sonner",()=>({toast:{error:vi.fn(),success:vi.fn()}}));
vi.mock("@/components/ui/responsive-dialog",()=>({ResponsiveDialog:({open,children}:any)=>open?<div role="dialog">{children}</div>:null,ResponsiveDialogFooter:({children}:any)=><div>{children}</div>}));
vi.mock("@/components/ui/select",()=>({Select:({value,onValueChange,children}:any)=><select value={value} onChange={e=>onValueChange(e.target.value)}>{children}</select>,SelectContent:({children}:any)=>children,SelectItem:"option",SelectTrigger:()=>null,SelectValue:()=>null}));
vi.mock("@/components/cage/CashDenomInput",()=>({cashSum:(d:Record<string,number>)=>Object.entries(d).reduce((s,[k,v])=>s+Number(k)*v,0),default:({onChange}:any)=><button onClick={()=>onChange({10000:5})}>Five notes</button>}));
const wallets=[{id:"cash",name:"Cash TZS",kind:"cash",currency:"TZS",is_active:true},{id:"safe",name:"Safe",kind:"safe",currency:"TZS",is_active:true}];
const close=vi.fn();
function open(mode:"in"|"out"|"transfer"="out"){
 return render(<QueryClientProvider client={new QueryClient()}><WalletMovementDialog open={true} onOpenChange={close} wallets={wallets} defaultWalletId="cash" defaultMode={mode} windowFrom="2026-12-01" windowTo="2026-12-31"/></QueryClientProvider>)
}
beforeEach(()=>{
 ctx.open=true;ctx.frozen=false;ctx.reportUnknown=false;ctx.role="manager";ctx.actual=100000;ctx.day="2027-01-01";close.mockReset();ctx.rpc.mockReset();
 ctx.rpc.mockImplementation(async (name:string)=>name==="fin_balance_snapshot"?{data:{wallets:[{wallet_id:"cash",actual_native:ctx.actual}]}}:{data:{actual:50000}});
});
afterEach(cleanup);
it("Manager takes 50k Actual on 31 Dec with one guarded RPC",async()=>{
 const {container}=open();expect(container.querySelector("input[type=date]")?.getAttribute("value")).toBe("2026-12-31");
 fireEvent.click(screen.getByText("Five notes"));let save=screen.getByText("Save Movement");
 await waitFor(()=>expect(save).toBeEnabled());fireEvent.click(save);await waitFor(()=>expect(close).toHaveBeenCalledWith(false));
 expect(ctx.rpc).toHaveBeenLastCalledWith("cms_post_wallet_movement",expect.objectContaining({p_site:"aru",p_day:"2026-12-31",p_wallet:"cash",p_to_wallet:null,p_mode:"out",p_amount:50000,p_currency:"TZS",p_denominations:{10000:5}}));
});
it("transfer sends both wallets in the same single write",async()=>{
 const {container}=open("transfer");fireEvent.change(container.querySelectorAll("select")[1],{target:{value:"safe"}});fireEvent.click(screen.getByText("Five notes"));
 await waitFor(()=>expect(screen.getByText("Save Movement")).toBeEnabled());fireEvent.click(screen.getByText("Save Movement"));await waitFor(()=>expect(close).toHaveBeenCalledWith(false));
 expect(ctx.rpc.mock.calls.filter(([n])=>n==="cms_post_wallet_movement")).toHaveLength(1);
 expect(ctx.rpc).toHaveBeenLastCalledWith("cms_post_wallet_movement",expect.objectContaining({p_mode:"transfer",p_to_wallet:"safe",p_amount:50000}));
});
it.each(["frozen","unopened","unknown report"])("blocks %s past month",state=>{
 if(state==="frozen")ctx.frozen=true;else if(state==="unopened")ctx.open=false;else ctx.reportUnknown=true;open();fireEvent.click(screen.getByText("Five notes"));expect(screen.getByText("Save Movement")).toBeDisabled();expect(ctx.rpc).not.toHaveBeenCalled();
});
it("does not let an uncounted wallet be debited",async()=>{
 ctx.actual=null as any;open();fireEvent.click(screen.getByText("Five notes"));await waitFor(()=>expect(screen.getByText("Not counted")).toBeInTheDocument());expect(screen.getByText("Save Movement")).toBeDisabled();
});
