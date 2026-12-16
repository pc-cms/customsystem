import { vi, expect, it, afterEach } from "vitest";
import { render, fireEvent, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import StaffMaster from "@/pages/StaffMaster";
const s=vi.hoisted(()=>({site:'site',role:'manager',pending:false,queries:[] as string[]}));
vi.mock("@/lib/auth-context",()=>({useAuth:()=>({casinoId:'site',roles:[s.role],user:{id:'actor'}})}));
vi.mock("@/lib/casino-context",()=>({useCasino:()=>({activeCasinoId:s.site,activeCasino:{id:s.site,code:'ARU',name:'Test'}})}));
vi.mock("@/hooks/use-payroll",()=>({useEmployees:()=>{throw Error("Employee query on inbox route")}}));
vi.mock("@/components/people/people-api",()=>({peopleRpc:async (name:string,d:any)=>{
 s.queries.push(name+" "+d.p_action+" "+d.p_casino);
 if(name!=="cms_recruit_inbox"||d.p_action!=="Status")throw Error("Unexpected request");
 return {connected:false,failed:false,pending:s.pending};
}}));
const open=()=>render(<MemoryRouter initialEntries={['/staff/master?view=inbox']}><StaffMaster/></MemoryRouter>);
afterEach(()=>{cleanup();s.site='site';s.role='manager';s.pending=false;s.queries=[];vi.unstubAllEnvs()});
it('shows transfer gate without any staff or CV request',async()=>{
 vi.stubEnv("VITE_CANDIDATES","true");s.pending=true;open();
 await screen.findByText(/Waiting for the Arusha transfer/);
 expect(screen.queryByText(/Connect Gmail/)).toBeNull();
 expect(s.queries).toEqual(['cms_recruit_inbox Status site']);
});
it('does not issue tickets when the service is offline',async()=>{
 vi.stubEnv("VITE_CANDIDATES","true");open();fireEvent.click(await screen.findByText("Connect Gmail"));
 await screen.findByText(/Gmail setup is pending/);
 expect(s.queries).toEqual(['cms_recruit_inbox Status site']);
});
it.each([["manager","other"],["reception","site"]])('rejects unauthorized route %s %s',(role,site)=>{
 vi.stubEnv("VITE_CANDIDATES","true");s.role=role;s.site=site;open();
 expect(screen.getByText(/Return to Staff Master/)).toBeTruthy();expect(s.queries).toEqual([]);
});
