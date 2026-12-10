import {render,screen,cleanup} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {CaseDocumentView, type PrintableDocument} from "./CaseDocumentView";
vi.mock("./people-api",()=>({peopleRpc:vi.fn(),eat:(s:string)=>s}));
afterEach(cleanup);
const doc=(name:string,logo_url:string|null):PrintableDocument=>({id:"synthetic-doc",sha256:"synthetic-hash",payload:{matter_id:"synthetic-matter",kind:"incident_report",version:1,issued_at:"2027-01-01T09:00:00Z",employee:{full_name:"Synthetic Subject",department:"Synthetic",position:"Synthetic"},branding:{name,logo_url},incidents:[{id:"SYN-INCIDENT",snapshot:{}}],content:{facts:"Synthetic observed allegation only"},receipt_notice:"Receipt is not admission."}});
it("keeps an unconfigured location's own header without borrowing another location's logo",()=>{
 render(<CaseDocumentView document={doc("Synthetic new location",null)} onClose={()=>{}}/>);
 expect(screen.getByText("Synthetic new location")).toBeInTheDocument();
 expect(screen.queryByRole("img")).not.toBeInTheDocument();
 expect(screen.getByText(/SYN-INCIDENT/)).toBeInTheDocument();
});
it("uses the selected location's configured logo and never sends case-page referrer",()=>{
 render(<CaseDocumentView document={doc("Synthetic second location","https://assets.example.test/synthetic-logo.png")} onClose={()=>{}}/>);
 const img=screen.getByRole("img",{name:"Synthetic second location logo"});
 expect(img).toHaveAttribute("src","https://assets.example.test/synthetic-logo.png");
 expect(img).toHaveAttribute("referrerpolicy","no-referrer");
});
