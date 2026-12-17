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
   <Route path="/people/cases" element={<DisciplinaryCasesPage/>}/>
   <Route path="/incidents" element={<PageShell>{["pit","shift_manager","hr"].includes(window.actor)?<EvidenceAccess site="synthetic-casino"/>:<CctvWorkspace site="synthetic-casino" legacy={null}/>}</PageShell>}/>
  </Routes></main>
 </BrowserRouter></QueryClientProvider>
);
