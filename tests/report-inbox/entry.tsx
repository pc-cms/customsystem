import {Candidates} from "@/components/hr/Candidates";
import HrWarnings from "@/pages/hr/Warnings";
import { ReportPhoto } from "@/components/people/ReportInbox";
import { SignedImage } from "@/components/SignedImage";
import {StaffNavigation} from "@/components/hr/StaffNavigation";
import "../../src/index.css";
import {createRoot} from "react-dom/client";
import {BrowserRouter, Routes, Route} from "react-router-dom";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {DisciplinaryCasesPage} from "@/pages/People";
import Incidents from "@/pages/Incidents";
import {PageShell} from "@/components/layout/PageShell";
createRoot(document.getElementById("root")!).render(
 <QueryClientProvider client={new QueryClient()}><BrowserRouter>
  <StaffNavigation/>
  <main className="h-[calc(100dvh-48px)] overflow-y-auto p-3"><Routes>
   {/* Component probes for a known object path even when normal navigation is denied. */}
   <Route path="/test/photo" element={<ReportPhoto site="synthetic-casino" incident={new URLSearchParams(location.search).get("id")!}/>}/>
   <Route path="/test/legacy" element={<SignedImage bucket="incident-photos" src="2026-09-12/other.jpg" alt="Original journal image"/>}/>
   <Route path="/test/other" element={<SignedImage bucket="incident-photos" src="2026-12-14/other.jpg" alt="Other site"/>}/>
   <Route path="/hr/warnings" element={<HrWarnings/>}/>
   <Route path="/people/cases" element={<DisciplinaryCasesPage/>}/>
   <Route path="/test/candidates" element={<Candidates site={(window as any).fixtureSite} employees={[]} canEdit/>}/>
   <Route path="/incidents" element={<PageShell><Incidents/></PageShell>}/>
  </Routes></main>
 </BrowserRouter></QueryClientProvider>
);
