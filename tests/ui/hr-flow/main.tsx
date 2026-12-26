import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {useIsMobile} from "../../../src/hooks/use-mobile";
import {MemoryRouter,useLocation} from "react-router-dom";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {StaffNavigation} from "../../../src/components/hr/StaffNavigation";
import {BusinessDesk} from "../../../src/components/people/BusinessDesk";

import {businessStaff} from "../../../src/components/people/business-staff";
import {staffRows,type StaffBoard,type StaffContext} from "../../../src/components/people/staff-desk";
import {setNotify,writes} from "./runtime";
import "../../../src/index.css";
const day="2026-12-26";
const people=[{id:"avery",full_name:"Avery Example",label:"Avery Example · Floor",department:"Floor",position:"Inspector",active:true},{id:"bailey",full_name:"Bailey Example",label:"Bailey Example · Floor",department:"Floor",position:"Dealer",active:true},{id:"casey",full_name:"Casey Example",label:"Casey Example · Floor",department:"Floor",position:"Dealer",active:true}];
const board:StaffBoard={date:day,observed_at:day+"T12:00:00+03:00",people,plans:people.slice(0,2).map(p=>({plan_key:"staff:"+p.id,employee_id:p.id,plan_date:day,starts_at:day+"T09:00:00+03:00",ends_at:day+"T18:00:00+03:00",shift_code:"D",full_name:p.full_name,department:p.department})),presence:[],attendance:[]};
const context:StaffContext={actor_id:"synthetic-manager",can_review:true,employees:people,sessions:[],proposals:[],events:[]};
function Content(){
 const isMobile=useIsMobile();
 const route=useLocation(),[,redraw]=useState(0);setNotify(()=>redraw(n=>n+1));
 const rows=staffRows(board,people);
 const inScope=route.pathname==="/people/staff";
 return <div style={{height:"100dvh",display:"flex",flexDirection:"column"}}>
  <div style={{padding:"4px 16px",fontSize:11,borderBottom:"1px solid #363638"}}>TEST · Check-in component fixture · synthetic data · no production connection · writes: {writes}</div>
  <StaffNavigation mobile={isMobile}/>
  <main style={{overflow:"auto",flex:1,padding:16}}>
   {inScope?<BusinessDesk correctionsInHeader casinoId="synthetic" board={board} daily={businessStaff(board,rows,context)} rows={rows} rota={route.search.includes("rota")} corrections={()=>{}} open={()=>{}} pending={0} canManage updated={async()=>{redraw(n=>n+1);}}/>:<p>This isolated fixture covers Staff Check-in only. The real CMS links and other screens are unchanged.</p>}
  </main>
 </div>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={["/people/staff?filter=missing"]}><Content/></MemoryRouter></QueryClientProvider>);
