import { LegacyPhoto } from "@/components/people/LegacyPhoto";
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
   <Route path="/test/photo" element={<LegacyPhoto site={window.actor.startsWith("foreign")?"other-site":"synthetic-casino"} source="2026-12-14/archive.png"/>}/>
   <Route path="/test/pre-save" element={<SignedImage bucket="incident-photos" src="https://example.test/storage/v1/object/public/incident-photos/2026-12-14/9999999999999.jpg" alt="Own draft"/>}/>
   <Route path="/test/same-name" element={<SignedImage bucket="incident-photos" src="https://example.test/storage/v1/object/public/incident-photos/2026-12-13/archive.png" alt="Other legacy"/>}/>
   <Route path="/test/aru-url" element={<SignedImage bucket="incident-photos" src="https://example.test/storage/v1/object/public/incident-photos/2026-12-14/archive.png" alt="Arusha legacy"/>}/>
   <Route path="/test/other" element={<SignedImage bucket="incident-photos" src="2026-12-14/other.jpg" alt="Other site"/>}/>
   <Route path="/people/cases" element={<DisciplinaryCasesPage/>}/>
   <Route path="/incidents" element={<PageShell>{["pit","shift_manager","hr"].includes(window.actor)?<EvidenceAccess site="synthetic-casino"/>:<CctvWorkspace site="synthetic-casino" legacy={null}/>}</PageShell>}/>
  </Routes></main>
 </BrowserRouter></QueryClientProvider>
);
