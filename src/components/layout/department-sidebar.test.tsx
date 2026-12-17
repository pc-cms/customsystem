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
  render(<MemoryRouter initialEntries={[path]}>{mobile?<MobileHeader/>:<AppSidebar collapsed={collapsed}/>}<RouteProbe/></MemoryRouter>);
}
afterEach(()=>{cleanup();localStorage.clear();state.roles=["manager"]; state.denied="";state.modules.add("staff_attendance")});

it("restores both destinations in every department without leaving the sidebar",()=>{
  mount();
  for(const [label,key] of Object.entries({"Live Game":"live",Floor:"floor",Security:"security",Office:"office",Management:"management"})){
    const button=screen.getByRole("button",{name:label});
    fireEvent.click(button);
    const group=within(button.parentElement!);
    for(const name of ["Rota","Attendance"]){
      const link=group.getByRole("link",{name});
      fireEvent.click(link);
      expect(document.querySelector("output")?.textContent).toBe("/"+name.toLowerCase()+"/"+key);
      expect(link.getAttribute("aria-current")).toBe("page");
    }
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  }
  expect(screen.getAllByRole("link",{name:"Monthly Attendance"})).toHaveLength(1);
});
it("keeps management hidden for HR and respects the attendance module and licence",()=>{
  state.roles=["hr"]; state.modules.delete("staff_attendance"); state.denied="pit_attendance";
  mount();
  expect(screen.queryByRole("button",{name:"Management"})).toBeNull();
  for(const name of ["Floor","Live Game"]){
    const button=screen.getByRole("button",{name});fireEvent.click(button);
    expect(within(button.parentElement!).queryByRole("link",{name:"Attendance"})).toBeNull();
  }
  cleanup();mount("/staff/master",false,true);
  expect(screen.queryByRole("link",{name:"Management"})).toBeNull();
});
it("opens an attendance deep link in the phone drawer and returns to rota",()=>{
  mount("/attendance/floor",true);
  fireEvent.click(screen.getByRole("button",{name:"Open navigation"}));
  const floor=screen.getByRole("button",{name:"Floor"});
  expect(floor.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(floor);
  expect(floor.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(floor);
  fireEvent.click(within(floor.parentElement!).getByRole("link",{name:"Rota"}));
  expect(document.querySelector("output")?.textContent).toBe("/rota/floor");
});
