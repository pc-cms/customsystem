import {isHrOperator} from "@/lib/hr-access";
import { useCasino } from "@/lib/casino-context";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useMyEffectivePerms } from "@/hooks/use-module-permissions";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { peopleRpc } from "./people-api";
import { ref, type Report } from "./cctv-model";
export function CctvHistory({
  site,
  id,
  actor,
  month,
}: {
  site: string;
  id: string;
  actor: string;
  month: string;
}) {
  const {roles,user,casinoId}=useAuth();
  const {data:perms}=useMyEffectivePerms();
  const [opened,open]=useState("");
  const until = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 1)).toISOString().slice(0, 10);
  const result = useQuery({
    queryKey: ["hr-cctv", site, actor, id, month],
    gcTime: 0, meta: {persist:false},
    retry: false,
    queryFn: () =>
      peopleRpc<Report[]>("cms_cctv_feed", {
        p_casino: site,
        p_employee: id,
        p_from: month + "-01",
        p_until: until,
      }),
  });
  const {activeCasino}=useCasino();
  const archiveAllowed=activeCasino?.code==="ARU" && activeCasino.id===site && casinoId===site && user?.id===actor &&
    (roles.includes("super_admin") || (isHrOperator(roles) && ["incidents","staff_master","disciplinary_cases"].every(key=>
      perms?.some(p=>p.module_key===key && p.can_view && p.day_horizon==="all"))));
  const archive=useQuery({
    queryKey:["hr-cctv",site,actor,id,month,"archive"],
    enabled:archiveAllowed, retry:false,gcTime:0,meta:{persist:false},
    queryFn:()=>peopleRpc<{id:string;at:string;type:string|null;duty:string}[]>("cms_archive_history",
      {p_casino:site,p_employee:id,p_month:month+"-01"}),
  });
  const linked=archiveAllowed && !archive.isError ? archive.data ?? [] : [];
  const source = result.data?.find(row => row.employee === id && row.id === opened) ?? linked.find(r=>r.id===opened);
  const canRead = !!source && casinoId === site && user?.id === actor && (roles.includes("super_admin") ||
    !!perms?.some(p=>p.module_key==="incidents" && p.can_view && p.day_horizon==="all"));
  const facts = useQuery({
    queryKey: ["hr-cctv", site, actor, roles, "source", id, opened],
    enabled: canRead, retry: false, gcTime: 0, meta: {persist:false},
    queryFn: async () => {
      const {data,error}=await supabase.from("incidents").select("incident").eq("casino_id",site).eq("id",opened).maybeSingle();
      if(error || !data) throw Error("Report unavailable");
      return data.incident;
    },
  });
  if (result.isLoading) return <p>Loading reports…</p>;
  if (!result.data || result.isError) return <p>Staff report history unavailable.</p>;
  const rows = result.data.filter((r) => r.employee === id);
  return (
    <div>
      <p>
        {rows.length} incidents · {month}
      </p>
      {archiveAllowed && archive.isError && <p role="alert">Historical links unavailable.</p>}
      {archiveAllowed && archive.isLoading && <p>Checking historical links…</p>}
      {linked.length>0 && <p>Linked historical reports · {linked.length}</p>}
      {linked.map(r=><details className="py-2 border-b" key={r.id} open={opened===r.id} onToggle={e=>{
        if(e.currentTarget.open) open(r.id); else open(prev=>prev===r.id?"":prev);
      }}>
        <summary className="cursor-pointer">{r.at.slice(5,16).replace("T"," ")} · {r.type || "CCTV report"} · {r.duty}</summary>
        <p>{ref(r.id)} · Historical participant</p>
        {opened===r.id && canRead && <p className="my-2 whitespace-pre-wrap break-words">{facts.isError?"Report unavailable":facts.data || "Loading facts…"}</p>}
      </details>)}
      {rows.map((r) => (
        <details className="py-2 border-b" key={r.id} open={opened===r.id} onToggle={e=>{if(e.currentTarget.open)open(r.id);else open(prev=>prev===r.id?"":prev);}}>
          <summary className="cursor-pointer">
            {r.at.slice(5, 16).replace("T", " ")} · {r.type} · {r.state}
          </summary>
          <p>
            {ref(r.id)} · {r.kind} · {r.duty} · {r.shift || "No assigned shift"}
          </p>
          {opened===r.id && canRead && <p className="my-2 whitespace-pre-wrap break-words">{facts.isError ? "Report unavailable" : facts.data || "Loading facts…"}</p>}
          {r.matter && <div className="flex flex-wrap gap-3 text-primary">
            <Link className="underline" to={"/people/cases?employee="+id+"&matter="+r.matter+"&section=history"}>
              Case history &amp; original incident
            </Link>
            <Link className="underline" to={"/people/cases?employee="+id+"&matter="+r.matter+"&section=files"}>
              Evidence &amp; attachments
            </Link>
          </div>}
        </details>
      ))}
      <small>Reports with a verified employee link. A report alone is not a finding.</small>
    </div>
  );
}
