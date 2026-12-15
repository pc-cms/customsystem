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
  const until = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 1)).toISOString().slice(0, 10);
  const result = useQuery({
    queryKey: ["hr-cctv", site, actor, id, month],
    gcTime: 0,
    retry: false,
    queryFn: () =>
      peopleRpc<Report[]>("cms_cctv_feed", {
        p_casino: site,
        p_employee: id,
        p_from: month + "-01",
        p_until: until,
      }),
  });
  if (result.isLoading) return <p>Loading reports…</p>;
  if (!result.data || result.isError) return <p>Staff report history unavailable.</p>;
  const rows = result.data.filter((r) => r.employee === id),
    observed = rows.filter((r) => r.kind === "Observation").length;
  return (
    <div>
      <p>
        {observed} observations · {rows.length - observed} incidents · {month}
      </p>
      {rows.map((r) => (
        <details className="py-2 border-b" key={r.id}>
          <summary className="cursor-pointer">
            {r.at.slice(5, 16).replace("T", " ")} · {r.type} · {r.state}
          </summary>
          <p>
            {ref(r.id)} · {r.kind} · {r.duty} · {r.shift || "No assigned shift"}
          </p>
          {r.matter && (
            <Link
              className="text-primary underline"
              to={"/people/cases?employee=" + id + "&matter=" + r.matter}
            >
              Open case →
            </Link>
          )}
        </details>
      ))}
      <small>Reports with a verified employee link. A report alone is not a finding.</small>
    </div>
  );
}
