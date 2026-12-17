import { ReportPhoto } from "@/components/people/ReportInbox";
import { SignedImage } from "@/components/SignedImage";
import {EvidenceAccess} from "@/components/people/ReportInbox";
import "../../src/index.css";
import {createRoot} from "react-dom/client";
import {BrowserRouter, Routes, Route} from "react-router-dom";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {DisciplinaryCasesPage} from "@/pages/People";
import {CctvWorkspace} from "@/components/people/CctvWorkspace";
import {PageShell} from "@/components/layout/PageShell";
createRoot(document.getElementById("root")!).render(
 <QueryClientProvider client={new QueryClient()}><BrowserRouter>
  <main className="h-screen overflow-y-auto"><Routes>
   {/* Component probes for a known object path even when normal navigation is denied. */}
   <Route path="/test/photo" element={<ReportPhoto site="synthetic-casino" incident={new URLSearchParams(location.search).get("id")!}/>}/>
   <Route path="/test/legacy" element={<SignedImage bucket="incident-photos" src="2026-09-12/other.jpg" alt="Original journal image"/>}/>
   <Route path="/test/other" element={<SignedImage bucket="incident-photos" src="2026-12-14/other.jpg" alt="Other site"/>}/>
   <Route path="/people/cases" element={<DisciplinaryCasesPage/>}/>
   <Route path="/incidents" element={<PageShell>{["pit","shift_manager","hr"].includes(window.actor)?<EvidenceAccess site="synthetic-casino"/>:<CctvWorkspace site="synthetic-casino" legacy={null}/>}</PageShell>}/>
  </Routes></main>
 </BrowserRouter></QueryClientProvider>
);
