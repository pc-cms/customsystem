import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AppSidebar, MobileHeader } from "./AppSidebar";

const state = vi.hoisted(() => ({ roles:["manager"], denied:"", modules:new Set([
  "staff_master","staff_rota","staff_attendance","pit_rota","pit_attendance","staff_presence"
]) }));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({roles:state.roles,user:{id:"test"},casinoId:"demo",managerOverride:{active:false}})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasino:{id:"demo",code:"ARU",name:"Test"}})}));
vi.mock("@/hooks/use-module-permissions",()=>({useMyModulePermissions:()=>({data:state.modules})}));
vi.mock("@/hooks/use-license",()=>({useLicense:()=>({}),hasModule:(_:unknown,key:string)=>key!==state.denied}));
vi.mock("@/hooks/use-pit-book-unread",()=>({usePitBookUnread:()=>({})}));
vi.mock("@/lib/route-prefetch",()=>({prefetchRoute:vi.fn()}));
vi.mock("@/lib/theme",()=>({useTheme:()=>({})}));
vi.mock("@/lib/density",()=>({useDensity:()=>({})}));
vi.mock("@/lib/pwa-register",()=>({}));
vi.mock("@/v2/ui-version",()=>({useUiV2Stored:()=>false}));
vi.mock("@/components/NetworkStatusIndicator",()=>({NetworkStatusIndicator:()=>null}));
vi.mock("@/components/VersionIndicator",()=>({VersionIndicator:()=>null}));
vi.mock("@/components/UserProfileDialog",()=>({UserProfileDialog:()=>null}));
vi.mock("@/components/InstallPWAButton",()=>({InstallPWAButton:()=>null}));
vi.mock("@/components/LogoutButton",()=>({LogoutButton:()=>null}));
vi.mock("@/components/ManagerOverrideDialog",()=>({default:()=>null}));

function RouteProbe(){return <output>{useLocation().pathname}</output>}
function mount(path="/staff/master", mobile=false, collapsed=false) {
  const host=document.createElement("div");document.body.append(host);
  render(<MemoryRouter initialEntries={[path]}>{mobile?<MobileHeader/>:<AppSidebar tabsHost={host} collapsed={collapsed}/>}<RouteProbe/></MemoryRouter>);
}
afterEach(()=>{cleanup();localStorage.clear();state.roles=["manager"]; state.denied="";state.modules.add("staff_attendance")});

it("keeps the original department links reachable across both desktop entries",()=>{
  mount();
  const nav=within(screen.getByRole("navigation",{name:"Modules"}));
  fireEvent.click(nav.getByRole("link",{name:"Rota"}));
  for(const [label,key] of Object.entries({"Live Game":"live",Floor:"floor",Security:"security",Office:"office",Management:"management"})){
    const group=within(screen.getByRole("navigation",{name:"Rota"}));
    fireEvent.click(group.getByRole("link",{name:label}));
    for(const name of ["Attendance","Rota"]){
      fireEvent.click(nav.getByRole("link",{name}));
      expect(document.querySelector("output")?.textContent).toBe("/"+name.toLowerCase()+"/"+key);
      expect(within(screen.getByRole("navigation",{name})).getByRole("link",{name:label})).toHaveAttribute("aria-current","page");
    }
  }
});
it("keeps management hidden for HR and respects module and licence",()=>{
  state.roles=["hr"]; state.modules.delete("staff_attendance"); state.denied="pit_attendance";
  for(const rail of [false,true]){
    mount("/rota/live",false,rail);
    const group=within(screen.getByRole("navigation",{name:"Rota"}));
    expect(group.queryByRole("link",{name:"Management"})).toBeNull();
    for(const name of ["Floor","Live Game"]){
      fireEvent.click(group.getByRole("link",{name}));
      expect(within(screen.getByRole("navigation",{name:"Modules"})).queryByRole("link",{name:"Attendance"})).toBeNull();
    }
    cleanup();
  }
});
it("opens an attendance deep link in the phone drawer and returns to rota",()=>{
  mount("/attendance/floor",true);
  fireEvent.click(screen.getByRole("button",{name:"Open navigation"}));
  const rota=screen.getByRole("button",{name:"Rota"});
  expect(rota.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(rota);
  expect(rota.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(rota);
  fireEvent.click(within(rota.parentElement!).getByRole("link",{name:"Floor · Rota"}));
  expect(document.querySelector("output")?.textContent).toBe("/rota/floor");
});

it("keeps the same groups and exposes children without the desktop tab host",()=>{
  state.roles=["super_admin"];
  mount("/",true);
  fireEvent.click(screen.getByRole("button",{name:"Open navigation"}));
  const nav=within(screen.getByRole("navigation",{name:"Modules"}));
  for (const title of ["DASHBOARD","OPERATIONS","ANALYTICS","SYSTEM"]) expect(nav.getByText(title)).toBeTruthy();
  for (const [group,url] of [["Office","/office?tab=rates"],["Player Tracking","/groups"],["Tables","/tables"]]) {
    fireEvent.click(nav.getByRole("button",{name:group}));
    expect(document.querySelector('nav a[href="'+url+'"]')).toBeTruthy();
  }
  fireEvent.click(nav.getByRole("link",{name:"Tracking"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.querySelector("output")?.textContent).toBe("/tables");
});
it.each(["manager","hr","surveillance"])("honors module and license restrictions for %s in the drawer",role=>{
  state.roles=[role];
  state.denied="pit_attendance";
  mount("/rota/live",true);
  fireEvent.click(screen.getByRole("button",{name:"Open navigation"}));
  const nav=screen.getByRole("navigation",{name:"Modules"});
  for(const path of ["/admin","/payroll","/groups","/attendance/live","/office"]) {
    expect(nav.querySelector('a[href="'+path+'"]')).toBeNull();
  }
  expect(nav.querySelector('a[href="/rota/live"]')).toBeTruthy();
  expect(!!nav.querySelector('a[href="/rota/management"]')).toBe(role!=="hr");
});
