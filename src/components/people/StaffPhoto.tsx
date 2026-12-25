import {EmployeePhotoPreview,employeePhotoSource} from "@/components/EmployeePhotoPreview";
import {User} from "lucide-react";
import {SignedImage} from "@/components/SignedImage";
import type {StaffPerson} from "./staff-desk";
export function StaffPhoto({person,large=false,compact=false}:{person:StaffPerson;large?:boolean;compact?:boolean}){
 const source=employeePhotoSource(person.id,person.photo_url);
 const name=person.full_name||person.label.split(" · ")[0];
 const portrait=<div className={(large?"w-32 h-32 sm:w-44 sm:h-44 rounded-xl":compact?"w-7 h-7 rounded-full":"w-11 h-11 rounded-full")+" relative bg-muted shrink-0 overflow-hidden grid place-items-center ring-1 ring-border"}>
  <User className={(large?"w-14 h-14":"w-5 h-5")+" absolute text-muted-foreground"}/>
  {source&&<SignedImage key={source} src={source} bucket="employee-photos" alt={name} className="relative w-full h-full object-cover" onError={e=>{e.currentTarget.style.visibility="hidden";}}/>}
 </div>;
 return large?portrait:<EmployeePhotoPreview employeeId={person.id} name={name} photoUrl={source} focusable={false}>{portrait}</EmployeePhotoPreview>;
}
