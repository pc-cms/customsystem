import {act,renderHook,cleanup} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {afterEach,describe,expect,it,vi} from "vitest";
import type {ReactNode} from "react";
import {useUpsertEmployee} from "./use-payroll";
import {mapEmployeeToDealer} from "./use-dealers";
const db=vi.hoisted(()=>({update:vi.fn(),eq:vi.fn(async()=>({error:null}))}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{from:()=>({update:(body:unknown)=>{db.update(body);return {eq:db.eq}}})}}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:"synthetic"})}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({user:{id:"synthetic"},roles:["hr"]})}));
vi.mock("@/lib/logging",()=>({logAction:vi.fn()}));
afterEach(()=>{cleanup();vi.clearAllMocks()});
function wrapper({children}:{children:ReactNode}){return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>}
describe("existing employee partial saves",()=>{
 it.each([{photo_url:"synthetic/portrait.jpg"},{first_name:"Updated",last_name:"Example"},{full_name:"Updated Example"}])("only sends supplied fields: %j",async fields=>{
  const {result}=renderHook(()=>useUpsertEmployee(),{wrapper});
  await act(async()=>{await result.current.mutateAsync({id:"synthetic",...fields})});
  expect(db.update).toHaveBeenCalledExactlyOnceWith(fields);
  expect(db.eq).toHaveBeenCalledWith("id","synthetic");
 });
 it("ignores undefined role fields in partial photo saves",async()=>{
  const {result}=renderHook(()=>useUpsertEmployee(),{wrapper});
  await act(async()=>{await result.current.mutateAsync({id:"synthetic",photo_url:"synthetic/portrait.jpg",dealer_category:undefined,is_pit_boss:undefined})});
  expect(db.update).toHaveBeenCalledExactlyOnceWith({photo_url:"synthetic/portrait.jpg"});
 });
 it("keeps explicitly requested role edits and clears",async()=>{
  const {result}=renderHook(()=>useUpsertEmployee(),{wrapper});
  const role={position:"Inspector",department:"Pit",dealer_category:"inspector" as const,is_pit_boss:false,contract_end:null};
  await act(async()=>{await result.current.mutateAsync({id:"synthetic",...role})});
  expect(db.update).toHaveBeenCalledExactlyOnceWith(role);
 });
});
describe("dealer display mapping across locations",()=>{
 it.each(["ARU","DOD","MBY","MWZ"])("uses saved Inspector/Trainee when legacy category is missing: %s",casino=>{
  for(const [position,category] of [["Inspector","inspector"],["Trainee","trainee"],["Dealer","dealer"]]){
   const e={id:"synthetic",casino_id:casino,department:"Pit",full_name:"Example Person",position,dealer_category:null};
   expect(mapEmployeeToDealer(e).category).toBe(category);
   expect(mapEmployeeToDealer({...e,full_name:"Renamed Example"}).category).toBe(category);
  }
 });
 it("retains explicit categories and safe unknown-position fallback",()=>{
  expect(mapEmployeeToDealer({department:"Pit",position:"Inspector",dealer_category:"trainee"}).category).toBe("trainee");
  expect(mapEmployeeToDealer({department:"Pit",position:null,dealer_category:null}).category).toBe("dealer");
 });
});
