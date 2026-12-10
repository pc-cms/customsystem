import React from "react";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {MemoryRouter} from "react-router-dom";
type Visit={id:string;player_id:string;casino_id:string;date:string;checked_out_at:string|null;position:string;players?:unknown};
const m=vi.hoisted(()=>({enabled:false,serverEnabled:false,status:"active",visits:[] as Visit[],people:vi.fn(),guest:vi.fn(),logs:vi.fn()}));
const guest={id:"SYNTHETIC-GUEST-01",casino_id:"aru",first_name:"Synthetic",last_name:"Guest Preflight",nickname:null,photo_url:null,id_number:"SYNTHETIC-ID",category:"normal",player_type:"visitor",player_cards:[{card_number:"SYNTHETIC-GUEST-CARD",rfid_uid:"SYNTHETIC-GUEST-UID"}]};
vi.mock("./people-api",()=>({get PEOPLE_BUILD_ENABLED(){return m.enabled;},peopleRpc:(...args:unknown[])=>m.people(...args),eat:(x:string)=>x}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({casinoId:"aru",user:{id:"SYNTHETIC-RECEPTION-OP"},roles:["reception"],isManager:false})}));
vi.mock("@/lib/logging",()=>({logAction:(...a:unknown[])=>m.logs(...a)}));
vi.mock("@/hooks/use-module-permissions",()=>({useModuleAccess:()=>true}));
vi.mock("@/hooks/use-casino-data",()=>({usePlayers:()=>({data:[{...guest,status:m.status}]}),useVisitsToday:()=>({data:m.visits})}));
vi.mock("@/hooks/use-last-visit",()=>({useLastVisitsByPlayers:()=>({data:new Map()})}));
vi.mock("@/hooks/use-business-day-closure",()=>({useEffectiveBusinessDate:()=>({data:"2027-08-03"})}));
vi.mock("@/hooks/use-mobile",()=>({useIsMobile:()=>false}));
vi.mock("@/components/player/CasinoBadge",()=>({default:()=>null}));
vi.mock("@/components/player/CategoryBadge",()=>({default:()=>null}));
vi.mock("@/components/player/FlagBadges",()=>({default:()=>null}));
vi.mock("@/components/player/PlayerPreviewHeader",()=>({PlayerPreviewHeader:()=>null}));
vi.mock("@/components/layout/PageShell",()=>({PageShell:({children}:{children:React.ReactNode})=><main>{children}</main>}));
vi.mock("@/components/layout/PageHeader",()=>({PageHeader:()=> <h1>Reception</h1>}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{
 rpc:async(name:string,args:unknown)=>{m.guest("rpc",name,args);if(name!=="player_active_visit_casino")throw Error("Unexpected production RPC");return{data:[],error:null};},
 from:(table:string)=>{
  if(table!=="casino_visits")throw Error("Unexpected table: "+table);
  let body:Record<string,unknown>|null=null,mode="select";
  const b={
   select:()=>b,eq:()=>b,order:()=>b,limit:()=>b,is:()=>b,
   maybeSingle:async()=>({data:m.visits[0]||null,error:null}),
   upsert:(data:Record<string,unknown>,options:unknown)=>{m.guest("upsert",table,data,options);m.visits=[{...data,id:"SYNTHETIC-VISIT-01",players:guest} as Visit];return Promise.resolve({error:null});},
   update:(data:Record<string,unknown>)=>{body=data;mode="update";return b;},
   then:(resolve:(v:{error:null})=>unknown)=>{if(mode==="update"){m.guest("update",table,body);m.visits=m.visits.map(v=>({...v,...body}));}return Promise.resolve(resolve({error:null}));}
  };return b;
 }
}}));
import Reception from "@/pages/Reception";
function mount(){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={["/reception?tab=checkin"]}><Reception/></MemoryRouter></QueryClientProvider>);}
async function selectGuest(){fireEvent.change(screen.getByPlaceholderText("Search player or scan RFID..."),{target:{value:"SYNTHETIC-GUEST-UID"}});fireEvent.click(await screen.findByRole("button",{name:/Synthetic Guest Preflight/}));}
beforeEach(()=>{sessionStorage.clear();m.enabled=false;m.serverEnabled=false;m.status="active";m.visits=[];m.people.mockReset();m.guest.mockReset();m.logs.mockReset();m.people.mockResolvedValue({presence:false,intake:false,cases:false});});
afterEach(cleanup);
describe("Reception guest preflight — actual page, synthetic services only",()=>{
 it("flags off preserves guest UID lookup, check-in, checkout and same-visit return without staff writes",async()=>{
  mount();await selectGuest();
  fireEvent.click(screen.getByRole("button",{name:/^Confirm Check-in$/i}));
  await waitFor(()=>expect(m.guest.mock.calls.filter(c=>c[0]==="upsert")).toHaveLength(1));
  await waitFor(()=>expect(m.logs).toHaveBeenCalledWith("aru","player","PLAYER_CHECKED_IN",expect.objectContaining({player_id:guest.id})));
  expect(m.visits[0]).toMatchObject({player_id:guest.id,casino_id:"aru",date:"2027-08-03",checked_out_at:null,position:"hall"});
  await selectGuest();fireEvent.click(screen.getByRole("button",{name:/^Check Out$/i}));
  await waitFor(()=>expect(m.logs.mock.calls.some(c=>c[2]==="PLAYER_CHECKED_OUT")).toBe(true));
  expect(m.visits[0].checked_out_at).toMatch(/^\d{4}-/);
  await waitFor(()=>expect(screen.queryByRole("button",{name:/^Check Out$/i})).not.toBeInTheDocument());
  await selectGuest();fireEvent.click(screen.getByRole("button",{name:/^Confirm Check-in$/i}));
  await waitFor(()=>expect(m.guest.mock.calls.filter(c=>c[0]==="update"&&c[2]?.checked_out_at===null)).toHaveLength(1));
  expect(m.guest.mock.calls.filter(c=>c[0]==="upsert")).toHaveLength(1);
  expect(m.visits).toHaveLength(1);expect(m.visits[0].checked_out_at).toBeNull();
  expect(m.people).not.toHaveBeenCalled();expect(screen.queryByRole("region",{name:"Staff roster and presence"})).not.toBeInTheDocument();
 });
 it("server-disabled staff feature preserves guest flow and makes no staff/case mutation",async()=>{
  m.enabled=true;mount();await selectGuest();fireEvent.click(screen.getByRole("button",{name:/^Confirm Check-in$/i}));
  await waitFor(()=>expect(m.guest.mock.calls.some(c=>c[0]==="upsert")).toBe(true));
  expect(m.people.mock.calls.every(c=>c[0]==="cms_people_capabilities")).toBe(true);
  expect(screen.queryByRole("region",{name:"Staff roster and presence"})).not.toBeInTheDocument();
 });
});
