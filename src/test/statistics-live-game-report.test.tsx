import { render, screen, within, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  code: "ARU", fail: "", count: 1, fromCalls: [] as string[],
  rpc: vi.fn(), from: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: state.rpc, from: state.from } }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ casinoId: "site", roles: ["manager"] }) }));
vi.mock("@/lib/casino-context", () => ({ useCasino: () => ({ activeCasino: {id:"site",code:state.code},activeCasinoId:"site" }) }));
vi.mock("@/hooks/use-manager-ranking", () => ({ useDayShiftManagers: () => ({data:new Map()}) }));
vi.mock("@/hooks/use-casino-data", () => ({useTransactions:()=>({}), useExpenses:()=>({})}));
vi.mock("@/hooks/use-business-day-closure", () => ({useClosedBusinessDates:()=>({data:new Set(["2026-12-01"])})}));
vi.mock("@/hooks/use-session-state", () => ({useSessionState:(k:string)=>[k==="from"?"2026-12-01":k==="to"?"2026-12-02":"custom",vi.fn()]}));
vi.mock("@/components/ui/data-table-toolbar", () => ({
  useMoneyMode:()=>["TZS",()=>null], MoneyModeProvider:({children}:any)=>children, useFormatMoney:()=> (v:number)=>String(v),
}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:({children}:any)=>children}));
vi.mock("@/components/ui/tabs",()=>({Tabs:({children}:any)=>children,TabsList:({children}:any)=>children,TabsTrigger:({children}:any)=><span>{children}</span>,
  TabsContent:({value,children}:any)=>value==="daily"?children:null}));
vi.mock("@/pages/MissChips",()=>({default:()=>null}));
vi.mock("@/components/reports/SlotsHistoryReport",()=>({default:()=>null}));
vi.mock("@/components/cage/ReprintShiftDialog",()=>({default:()=>null}));
import Reports from "@/pages/Reports";
const rawRows = [
  {business_date:"2026-12-01",drop_r:100,result:10,player_result:-7,miss:1},
  {business_date:"2026-12-02",drop_r:1,result:2,player_result:-1,miss:0},
];
beforeEach(()=>{
  state.code="ARU";state.fail="";state.count=1;state.fromCalls=[];
  state.rpc.mockReset().mockResolvedValue({data:rawRows,error:null});
  state.from.mockReset().mockImplementation((name:string)=>{
    state.fromCalls.push(name);
    let head=false;
    let filters:string[]=[];
    const b:any={
      select:(_columns:string,opts?:any)=>{head=!!opts?.head;return b;},
      eq:(_k:string,v:string)=>{filters.push(v);return b;},in:(_k:string,v:string[])=>{filters.push(...v);return b;},
      gte:()=>b,lte:()=>b,lt:()=>b,not:()=>b,order:()=>b,range:()=>b,limit:()=>b,
      then:(resolve:any)=>{
        if(name==="business_day_closures") return Promise.resolve(resolve(state.fail==="closures"?{data:null,error:new Error("closure denied")}:{data:[{business_date:"2026-12-01"}],error:null}));
        if(name==="gaming_tables") {expect(filters).toContain("Club Poker");return Promise.resolve(resolve({data:[{id:"club"}],error:null}));}
        if(name==="table_day_drop_cache"){
          expect(filters).toContain("club");expect(filters).toContain("2026-12-01");expect(filters).not.toContain("2026-12-02");
          return Promise.resolve(resolve(state.fail==="cache"?{data:null,error:new Error("cache denied")}:
            head?{count:state.count,data:null,error:null}:{data:[{business_date:"2026-12-01",in_at_table:20}],error:null}));
        }
        return Promise.resolve(resolve({data:[],error:null}));
      },
    };return b;
  });
});
afterEach(cleanup);
function open(){
  const q=new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<QueryClientProvider client={q}><MemoryRouter><Reports/></MemoryRouter></QueryClientProvider>);
}
describe("Statistics Live Game report integration",()=>{
  it("adjusts only ARU closed daily row and total, retaining Result and Player Result",async()=>{
    open(); const row=await screen.findByRole("row",{name:/01\/12\/2026/});
    expect(within(row).getByText("80")).toBeInTheDocument();
    expect(within(row).getByText("12.5%")).toBeInTheDocument();
    expect(within(row).getByText("10")).toBeInTheDocument();
    expect(within(row).getByText("-7")).toBeInTheDocument();
    expect(screen.queryByText("02/12/2026")).not.toBeInTheDocument();
    const total=screen.getByRole("row",{name:/^Total/});
    expect(within(total).getByText("80")).toBeInTheDocument();
    expect(within(total).getByText("12.5%")).toBeInTheDocument();
    expect(screen.getByText("Drop excludes Club Poker IN (raw buy-ins). Hold uses this adjusted Drop.")).toBeInTheDocument();
  });
  it("leaves other site Drop unchanged and never queries Club data",async()=>{
    state.code="DOD";open();const row=await screen.findByRole("row",{name:/01\/12\/2026/});
    expect(within(row).getByText("100")).toBeInTheDocument();
    expect(within(row).getByText("10.0%")).toBeInTheDocument();
    expect(state.fromCalls).not.toContain("gaming_tables");expect(state.fromCalls).not.toContain("table_day_drop_cache");
  });
  it.each(["closures","cache","count"])("does not display false zero or partial totals when %s is invalid",async(fail)=>{
    if(fail==="count")state.count=3;else state.fail=fail;
    open();await screen.findByRole("alert");
    expect(screen.queryByRole("row",{name:/^Total/})).not.toBeInTheDocument();
    expect(screen.queryByText("01/12/2026")).not.toBeInTheDocument();
  });
});

