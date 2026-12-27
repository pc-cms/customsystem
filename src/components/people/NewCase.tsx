import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { CONTROL,type LinkOptions } from "./people-types";
import { usePeopleCommand } from "./use-people-command";

export function NewCase({site,actor,options,created}:{
  site:string;actor:string;options:LinkOptions;created:(id:string)=>void;
}) {
  const [open,show]=useState(false);
  const manager=options.managers.some(p=>p.id===actor);
  const cmd=usePeopleCommand();
  return <>
    <Button aria-haspopup="dialog" className="ml-auto" size="sm" onClick={()=>{cmd.setError("");show(true);}}>+ New case</Button>
    <Dialog open={open} onOpenChange={next=>{if(!cmd.busy)show(next);}}>
      <DialogContent>
        <DialogHeader><DialogTitle>New case</DialogTitle>
          <DialogDescription>Open a case directly without a report or incident.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={async e=>{
          e.preventDefault();
          const data=new FormData(e.currentTarget);
          const result=await cmd.command<{matter_id:string}>("cms_case_direct",{
            p_casino:site,p_employee:data.get("employee"),p_manager:manager?actor:data.get("partner"),
            p_hr:manager?data.get("partner"):actor,p_facts:String(data.get("facts")).trim(),
          });
          if(result){show(false);created(result.matter_id);}
        }}>
          <label className="grid gap-1">Employee<select required name="employee" className={CONTROL}>
            <option value="">Select employee</option>
            {options.employees.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
          </select></label>
          <label className="grid gap-1">{manager?"HR controller":"Responsible manager"}
            <select required name="partner" className={CONTROL}>
              <option value="">Select colleague</option>
              {(manager?options.hr:options.managers).filter(p=>p.id!==actor).map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1">Facts<textarea required name="facts" maxLength={4000} className={CONTROL+" min-h-28"}/></label>
          {cmd.error&&<p role="alert">{cmd.error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={cmd.busy} onClick={()=>show(false)}>Cancel</Button>
            <Button type="submit" disabled={cmd.busy}>Create case</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
