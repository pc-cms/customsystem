import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import { parseStorageRef } from "@/lib/storage-signed";
import { supabase } from "@/integrations/supabase/client";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  source: string;
  site?: string;
  placeholder?: React.ReactNode;
};

// Use an authenticated read. Never share a cached bearer URL across logins.
export function IncidentImage({ site, ...props }: Props) {
  const { user, casinoId, roles } = useAuth();
  if (!user || !casinoId || (site && site !== casinoId)) return null;
  return <LocalImage key={JSON.stringify([user.id, casinoId, roles, props.source])} {...props} />;
}

function LocalImage({ source, placeholder, alt, ...attrs }: Props) {
  const [url, setUrl] = useState<string>();
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let disposed = false;
    let local: string | undefined;
    async function read() {
      const ref = parseStorageRef(source, "incident-photos");
      if (ref?.bucket !== "incident-photos" || ref.path.split("/").some(s => !s || s === "." || s === ".."))
        throw Error("Invalid reference");
      const { data, error } = await supabase.storage.from("incident-photos").download(ref.path);
      if (!data || error) throw Error("Unavailable");
      if (!disposed) {
        local = URL.createObjectURL(data);
        setUrl(local);
      }
    }
    void read().catch(() => { if (!disposed) setBroken(true); });
    return () => { disposed = true; if (local) URL.revokeObjectURL(local); };
  }, [source]);
  if (broken) return <span role="alert">Photo unavailable</span>;
  if (!url) return <>{placeholder}</>;
  return <img {...attrs} src={url} alt={alt ?? ""} onError={() => setBroken(true)} />;
}

export function LegacyPhoto({ site, source }: { site: string; source: string }) {
  return <Dialog>
    <DialogTrigger asChild><button type="button">View photo</button></DialogTrigger>
    <DialogContent aria-describedby={undefined} className="max-w-3xl">
      <DialogHeader><DialogTitle>Report photo</DialogTitle></DialogHeader>
      <IncidentImage site={site} source={source} alt="Incident photo" className="mx-auto max-h-[70vh]"
        placeholder={<p role="status">Loading photo…</p>} />
    </DialogContent>
  </Dialog>;
}
