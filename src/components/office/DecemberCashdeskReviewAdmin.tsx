import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { invalidateFinance } from "@/lib/fin-invalidate";
import type { ShiftApproval } from "@/lib/day-closing-reconciliation";

type ReviewedDocument = {
  batch: string; hash: string;
  manifest: { period: {from: string; to: string}; approvals: ShiftApproval[]; fingerprints: Record<string,{other:string;expenses:string}> };
  siteLabels?: Record<string,string>;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha = /^[0-9a-f]{32}$/;
const phrase = "APPLY DECEMBER REVIEW";

function decodeDocument(text: string): ReviewedDocument {
  const d = JSON.parse(text) as ReviewedDocument;
  if (!uuid.test(d.batch) || !sha.test(d.hash) || d.manifest?.period?.from !== "2026-12-01" ||
      d.manifest?.period?.to !== "2026-12-31" || !Array.isArray(d.manifest.approvals) ||
      d.manifest.approvals.length < 4 || d.manifest.approvals.length > 2000) throw new Error("Invalid reviewed December document");
  const shifts=new Set<string>(), counters=new Set<string>(), sites=new Set<string>();
  for (const a of d.manifest.approvals) {
    if (!uuid.test(a.shift.id) || !uuid.test(a.shift.site) || shifts.has(a.shift.id) ||
        !["LG","Slots"].includes(a.shift.module) || a.shift.day < "2026-12-01" || a.shift.day > "2026-12-31" ||
        !["recognize","replace","hold"].includes(a.decision) || !a.reason?.trim() || !Array.isArray(a.counters)) throw new Error("Invalid reviewed shift");
    shifts.add(a.shift.id); sites.add(a.shift.site);
    if (a.decision !== "hold" && (a.shift.balance === null || !Number.isSafeInteger(a.shift.balance) || Math.abs(a.shift.balance)>100000)) throw new Error("Invalid recognized balance");
    if (a.decision === "replace" && !a.counters.length || a.decision !== "replace" && a.counters.length) throw new Error("Invalid reviewed counterpart group");
    let sum=0,gross=0;
    for(const c of a.counters) {
      if (!uuid.test(c.id) || !uuid.test(c.wallet) || !uuid.test(c.mirrorId) || counters.has(c.id) ||
          !Number.isSafeInteger(c.amount) || c.amount===0 || Math.abs(c.amount)>100000 ||
          !["other","commission"].includes(c.source) || c.day < "2026-12-01" || c.day > "2026-12-31") throw new Error("Invalid reviewed counterpart");
      counters.add(c.id);sum+=c.amount;gross+=Math.abs(c.amount);
    }
    if (a.decision==="replace" && (sum!==a.shift.balance || gross>100000)) throw new Error("Reviewed counterpart does not match shift");
  }
  if (sites.size!==4 || [...sites].some(site=>!sha.test(d.manifest.fingerprints?.[site]?.other) || !sha.test(d.manifest.fingerprints?.[site]?.expenses))) throw new Error("Complete four-site fingerprint required");
  return d;
}

/** One-time, role-gated handoff for a separately reviewed private December document.
 * No data is persisted in the browser, no default manifest, no auto-apply. */
export function DecemberCashdeskReviewAdmin() {
  const { roles=[] }=useAuth() as {roles?:string[]};
  const qc=useQueryClient();
  const [document,setDocument]=useState<ReviewedDocument|null>(null);
  const [status,setStatus]=useState<"empty"|"checking"|"ready"|"applied"|"revoked"|"failed"|"saving">("empty");
  const [confirm,setConfirm]=useState("");
  const [message,setMessage]=useState("");
  if (!roles.includes("super_admin")) return null;
  const busy=status==="checking" || status==="saving";
  const summary=new Map<string,{shifts:number;recognized:number;counter:number;removed:number;held:number}>();
  for(const approval of document?.manifest.approvals || []) {
    const site=approval.shift.site;
    const v=summary.get(site)||{shifts:0,recognized:0,counter:0,removed:0,held:0};
    v.shifts++;
    if(approval.decision==="hold") v.held++; else v.recognized+=approval.shift.balance!;
    for(const counter of approval.counters){v.counter++;v.removed+=counter.amount;}
    summary.set(site,v);
  }
  async function readFile(file:File) {
    if (busy || status==="applied" || status==="revoked") return;
    setDocument(null);setConfirm("");setMessage("");setStatus("checking");
    try {
      if(file.size>1024*1024) throw new Error("Document exceeds 1 MB");
      const reviewed=decodeDocument(await file.text());
      const {data,error}=await (supabase as any).rpc("cms_cashdesk_dec_review_preflight",{p_manifest:reviewed.manifest,p_hash:reviewed.hash});
      if(error) throw error;
      if(data?.hash!==reviewed.hash || !["ready","applied","revoked"].includes(data?.status)) throw new Error("Server did not verify the reviewed document");
      setStatus(data.status);setDocument(reviewed);
      setMessage(data.status==="ready"?"Server verified the exact document hash and all four ledger fingerprints. No changes made.":"December review is already "+data.status+". No further application is allowed.");
    } catch(e:any) {setStatus("failed");setMessage(e?.message || "Verification failed");}
  }
  async function apply() {
    if(!document || status!=="ready" || confirm!==phrase || busy) return;
    setStatus("saving");setMessage("");
    try {
      const {data,error}=await (supabase as any).rpc("cms_cashdesk_apply_dec_review",{p_batch:document.batch,p_manifest:document.manifest,p_hash:document.hash});
      if(error) throw error;
      if(!data || Object.keys(data).length!==4) throw new Error("Unexpected response; verify recorded batch before retrying");
      setStatus("applied");setConfirm("");setMessage("December review applied atomically to all four sites. Physical counts unchanged.");
      setDocument(null);
      invalidateFinance(qc);
      void qc.invalidateQueries({queryKey:["cashdesk-recognition-day"]});
    } catch(e:any) {setStatus("failed");setConfirm("");setMessage(e?.message || "Application failed. Verify status before retrying.");}
  }
  return <details className="border-t p-2 text-xs">
    <summary className="cursor-pointer text-muted-foreground">December review · Super Admin</summary>
    <div className="space-y-2 py-2">
      <p>Load the separately reviewed document and verify the exact server fingerprints. This reclassifies matched records without deleting them or changing physical cash.</p>
      <label className="block">Private reviewed JSON <input type="file" accept=".json,application/json" disabled={busy || status==="applied" || status==="revoked"} onChange={e=>{const f=e.target.files?.[0];if(f)void readFile(f);}} /></label>
      {document && <table className="w-full text-left"><thead><tr><th>Site</th><th>Shifts</th><th>Held</th><th>Recognized</th><th>Counter entries</th><th>Removed</th><th>Expected Δ</th></tr></thead><tbody>{[...summary].map(([site,v])=><tr key={site}><td>{document.siteLabels?.[site]||site.slice(0,8)}</td><td>{v.shifts}</td><td>{v.held}</td><td>{v.recognized}</td><td>{v.counter}</td><td>{v.removed}</td><td>{v.recognized-v.removed}</td></tr>)}</tbody></table>}
      {message && <p role={status==="failed"?"alert":"status"}>{message}</p>}
      {status==="ready" && <div className="space-x-2"><label>Type {phrase} <input aria-label="Confirm December review" className="border rounded px-1" value={confirm} onChange={e=>setConfirm(e.target.value)} /></label><Button size="sm" disabled={confirm!==phrase || busy} onClick={()=>void apply()}>Apply reviewed December batch</Button></div>}
    </div>
  </details>;
}
