import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink, Pencil, Plus, RotateCcw, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { playerPath, studioRpc } from "./api";
import { validateScreen } from "./screen";
import type { Draft } from "./types";

type Props = {
  site: string;
  casino: string;
  rows: Draft[];
  writable: boolean;
  onNew: () => void;
  onEdit: (row: Draft) => void;
  onChanged: (row: Draft, archived: boolean) => void;
};

const rowLayout = "grid gap-3 px-4 py-3 sm:grid-cols-2 xl:grid-cols-[minmax(9rem,1fr)_8rem_minmax(8rem,.8fr)_minmax(9rem,1fr)_auto] xl:items-center";
const formatUpdated = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function ScreenCatalog({ site, casino, rows, writable, onNew, onEdit, onChanged }: Props) {
  const [query, setQuery] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [archive, setArchive] = useState<Draft[] | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [archiveError, setArchiveError] = useState("");
  const [retry, setRetry] = useState(0);
  const lock = useRef(false);

  useEffect(() => {
    if (!deleted || !writable) return;
    let active = true;
    setArchive(null);
    setArchiveError("");
    studioRpc("jp_native_archived", { site }, AbortSignal.timeout(6500))
      .then(result => { if (active) setArchive(result); })
      .catch(reason => { if (active) setArchiveError(reason instanceof Error ? reason.message : "Could not load deleted screens."); });
    return () => { active = false; };
  }, [deleted, site, writable, retry]);

  async function run(action: () => Promise<void>) {
    if (!writable || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the screen."); }
    finally { lock.current = false; setBusy(false); }
  }

  async function copyLink(row: Draft) {
    try {
      await navigator.clipboard.writeText(location.origin + playerPath(row));
      toast.success("TV link copied");
    } catch {
      toast.error("Copy the address from the TV link.");
    }
  }

  function duplicate(row: Draft) {
    return run(async () => {
      const draft = { ...structuredClone(row.draft), id: crypto.randomUUID(),
        name: row.draft.name.slice(0, 112).trimEnd() + " copy" };
      validateScreen(draft);
      const copy = await studioRpc("jp_native_save", { site, expected: 0, scene: draft });
      setQuery("");
      onChanged(copy, false);
      toast.success("Screen duplicated as a draft");
    });
  }

  function setArchived(row: Draft, archived: boolean) {
    return run(async () => {
      const result = await studioRpc("jp_native_set_archived", { site, screen_id: row.draft.id,
        expected_updated_at: row.updated_at, target_archived: archived });
      if (archived) setPendingDelete(null);
      else setArchive(items => items?.filter(item => item.draft.id !== row.draft.id) ?? null);
      onChanged(result, archived);
      toast.success(archived ? "Screen deleted" : "Screen restored");
    });
  }

  const visible = (deleted ? archive ?? [] : rows).filter(row =>
    row.draft.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  return <PageShell className="space-y-3">
    <PageHeader title="Jackpot Studio" subtitle={casino} icon={SlidersHorizontal} className="mb-0">
      {writable && <Button size="sm" disabled={busy} onClick={onNew}><Plus className="mr-1 size-4" /> Add screen</Button>}
    </PageHeader>
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto text-base font-semibold">{deleted ? "Deleted screens" : "Screens"}</h2>
      <Input type="search" aria-label="Find a screen" placeholder="Find a screen" className="w-auto max-w-full"
        value={query} onChange={event => setQuery(event.target.value)} />
      {writable && <Button variant="outline" size="sm" disabled={busy} onClick={() => {
        setDeleted(!deleted); setQuery(""); setError("");
      }}>{deleted ? "Active screens" : "Deleted screens"}</Button>}
    </div>
    {error && !pendingDelete && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    <section aria-label={deleted ? "Deleted screen catalogue" : "Screen catalogue"} className="rounded-md border bg-card">
      <div className={rowLayout + " hidden border-b text-xs font-medium text-muted-foreground xl:grid"} aria-hidden="true">
        <span>Screen</span><span>Resolution</span><span>Status</span><span>TV link</span><span>Actions</span>
      </div>
      {deleted && archiveError ? <div className="flex items-center gap-3 p-4">
        <p role="alert" className="text-sm text-destructive">{archiveError}</p>
        <Button size="sm" variant="outline" onClick={() => setRetry(retry + 1)}>Retry</Button>
      </div> : deleted && archive === null ? <p role="status" className="p-4 text-sm text-muted-foreground">Loading deleted screens…</p>
        : !visible.length ? <p role="status" className="p-4 text-sm text-muted-foreground">
          {query.trim() ? "No screens match." : deleted ? "No deleted screens." : "No screens created yet."}
        </p>
        : <ul className="divide-y">{visible.map(row => {
          const count = row.draft.layers.filter(layer => layer.type === "odometer" && !layer.hidden).length;
          const revision = row.published_revision;
          const link = revision && !deleted ? playerPath(row) : null;
          const status = deleted ? "Deleted" : !revision ? "Draft" : revision === row.revision ? "Published" : "Draft changes";
          return <li key={row.draft.id} className={rowLayout}>
            <div className="min-w-0">
              <h3 className="break-words text-sm font-semibold">{row.draft.name}</h3>
              <p className="mt-1 text-xs text-muted-foreground">{count} {count === 1 ? "jackpot" : "jackpots"}</p>
            </div>
            <div className="text-sm tabular-nums">
              {row.draft.width} × {row.draft.height}
              {revision && revision !== row.revision && !deleted && <p className="text-xs text-muted-foreground">Draft size</p>}
            </div>
            <div className="min-w-0 space-y-1">
              <Badge variant="outline">{status}{revision && !deleted ? " · v" + revision : ""}</Badge>
              <p className="text-xs text-muted-foreground">{formatUpdated.format(new Date(row.updated_at))}</p>
            </div>
            {link ? <div className="flex min-w-0 items-center gap-1">
              <a href={link} target="_blank" rel="noreferrer" title={location.origin + link}
                aria-label={"Open TV for " + row.draft.name}
                className="flex min-w-0 items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline">
                <span className="truncate font-mono text-xs">{link}</span><ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
              </a>
              <Button size="icon" variant="ghost" className="size-8 shrink-0"
                title="Copy TV link" aria-label={"Copy TV link for " + row.draft.name} onClick={() => copyLink(row)}>
                <Copy aria-hidden="true" className="size-4" />
              </Button>
            </div> : <span className="text-xs text-muted-foreground">{deleted ? "Unavailable" : "Available after publishing"}</span>}
            <div className="flex flex-wrap items-center gap-1">
              {deleted ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setArchived(row, false)}>
                <RotateCcw aria-hidden="true" className="mr-1 size-4" /> Restore
              </Button> : <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onEdit(row)}>
                  <Pencil aria-hidden="true" className="mr-1 size-4" /> {writable ? "Edit" : "View"}
                </Button>
                {writable && <>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => duplicate(row)}>Duplicate</Button>
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy}
                    onClick={() => { setError(""); setPendingDelete(row); }}>
                    <Trash2 aria-hidden="true" className="mr-1 size-4" /> Delete
                  </Button>
                </>}
              </>}
            </div>
          </li>;
        })}</ul>}
    </section>

    <Dialog open={Boolean(pendingDelete)} onOpenChange={open => { if (!open && !busy) { setError(""); setPendingDelete(null); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete screen?</DialogTitle>
          <DialogDescription>{pendingDelete?.draft.name}</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <p className="text-sm text-muted-foreground">You can restore the screen from Deleted screens.</p>
        {!!pendingDelete?.published_revision && <p className="text-sm text-destructive">
          Cloud TV links will stop playing. A player using an offline copy may continue showing its saved screen.
        </p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={() => { setError(""); setPendingDelete(null); }}>Cancel</Button>
          <Button variant="destructive" disabled={busy} onClick={() => { if (pendingDelete) void setArchived(pendingDelete, true); }}>Delete screen</Button>
        </div>
      </DialogContent>
    </Dialog>
  </PageShell>;
}
