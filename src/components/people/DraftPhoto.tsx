import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { SignedImage } from "@/components/SignedImage";

// Only the thumbnail just selected in this journal. Never serialize a blob URL
// into an incident, the query cache or storage.
export type DraftPhoto = { ref: string; site: string; actor: string; image: Blob };

export function JournalPhoto({ draft, src, ...attrs }: ImgHTMLAttributes<HTMLImageElement> & {
  draft?: DraftPhoto;
  src: string;
}) {
  const { casinoId, user } = useAuth();
  const { activeCasino } = useCasino();
  if (draft && draft.ref === src) {
    if (activeCasino?.id !== draft.site || user?.id !== draft.actor || casinoId !== draft.site) return null;
    return <DraftThumbnail key={src} image={draft.image} {...attrs} />;
  }
  return <SignedImage src={src} bucket="incident-photos" {...attrs} />;
}

function DraftThumbnail({ image, ...attrs }: ImgHTMLAttributes<HTMLImageElement> & { image: Blob }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const local = URL.createObjectURL(image);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [image]);
  return url ? <img {...attrs} src={url} /> : null;
}
