import {useEffect, useState, type ReactNode} from "react";
import {createPortal} from "react-dom";
import {HoverCard, HoverCardContent, HoverCardTrigger} from "@/components/ui/hover-card";
import {SignedImage} from "@/components/SignedImage";
import {parseStorageRef} from "@/lib/storage-signed";

export function employeePhotoSource(id:string, value:string|null|undefined):string|null {
 try {
  const ref=parseStorageRef(value,"employee-photos");
  return id && ref?.bucket==="employee-photos" && ref.path.startsWith(id+"/")
   && !ref.path.split("/").some(part=>part===".." || part===".") ? value||null : null;
 } catch { return null; }
}

/** Existing scoped photo only; the enlarged image mounts on demand outside scroll containers. */
export function EmployeePhotoPreview({employeeId,name,photoUrl,children,focusable=true}:{
 employeeId:string;name:string;photoUrl:string|null|undefined;children:ReactNode;focusable?:boolean;
}) {
 const source=employeePhotoSource(employeeId,photoUrl);
 const [failed,setFailed]=useState(false);
 const [open,setOpen]=useState(false);
 useEffect(()=>{setFailed(false);setOpen(false)},[source]);
 if(!source)return <>{children}</>;
 return <HoverCard open={open} onOpenChange={setOpen} openDelay={150} closeDelay={100}>
  <HoverCardTrigger asChild>
   <span className="inline-flex shrink-0 cursor-zoom-in rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
    tabIndex={focusable?0:undefined} aria-label={focusable?"Photo preview for "+name:undefined}
    onTouchStartCapture={event=>event.stopPropagation()}
    onKeyDown={event=>{if(event.key==="Escape"&&open){event.preventDefault();event.stopPropagation();setOpen(false)}}}>
    {children}
   </span>
  </HoverCardTrigger>
  {typeof document!=="undefined" && createPortal(<HoverCardContent side="right" align="start" sideOffset={10}
   collisionPadding={12} className="z-[100] w-60 max-w-[calc(100vw-24px)] p-2 print:hidden">
   <figure aria-label={"Enlarged photo of "+name} className="m-0">
    {failed?<p className="grid min-h-32 place-items-center text-sm text-muted-foreground">Photo unavailable</p>:
     <SignedImage src={source} bucket="employee-photos" alt={name}
      className="w-full max-h-72 rounded object-contain bg-muted"
      placeholder={<p className="grid min-h-32 place-items-center text-sm text-muted-foreground">Loading photo…</p>}
      onError={()=>setFailed(true)}/>}
    <figcaption className="pt-2 text-center text-sm font-medium break-words">{name}</figcaption>
   </figure>
  </HoverCardContent>,document.body)}
 </HoverCard>;
}
