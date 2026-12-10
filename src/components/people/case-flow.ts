import type {CaseDetail,Choice,Finding} from "./people-types";
import type {Values} from "./WorkflowForm";
export const ACTION_COPY:Record<string,{title:string;help:string;submit:string}>={
 begin_review:{title:"Review the reported facts",help:"Check the existing CCTV incident and evidence. No finding of guilt is made at this stage.",submit:"Start fact review"},
 facts_review:{title:"Save the fact review",help:"Confirm what was checked, what remains disputed and whether a hearing is needed.",submit:"Save checked facts"},
 document_prepare:{title:"Prepare a document",help:"Reuse the facts already recorded, choose the required document, then preview and print.",submit:"Prepare document"},
 service_record:{title:"Record actual delivery",help:"Printing or uploading does not mean delivery. Record who handed over this exact document, when, and the signed receipt or refusal witness.",submit:"Record actual delivery"},
 explanation_record:{title:"Record the employee's response",help:"Receive the signed explanation or record a refusal / no reply. The manager signature acknowledges receipt only.",submit:"Record employee response"},
 hearing_schedule:{title:"Arrange the hearing",help:"Choose an independent chair, representation, place and time. The written notice still needs actual delivery.",submit:"Prepare hearing notice"},
 hearing_hold:{title:"Record the hearing",help:"The independent chair records the hearing, representation, response and signed minutes.",submit:"Save hearing record"},
 informal_meeting:{title:"Record the opportunity to respond",help:"For this matter a formal hearing was not required. Record the actual meeting and employee opportunity.",submit:"Save meeting record"},
 decision_propose:{title:"Record the human decision",help:"Record a finding and reasons for each allegation. This sends the proposal to independent HR review.",submit:"Send decision to HR"},
 decision_accept:{title:"Review the proposed decision",help:"Check the procedure, evidence and reasons independently before accepting the decision.",submit:"Accept reviewed decision"},
 decision_reject:{title:"Return the decision for correction",help:"Explain what the decision-maker needs to correct. Prior records stay in history.",submit:"Return for correction"},
 warning_issue:{title:"Prepare the authorised warning",help:"Only the accepted decision can authorise a warning. Its own issue date starts its individual validity period.",submit:"Issue authorised warning"},
 close:{title:"Close the completed matter",help:"Close only after the required decisions and documents have actually been delivered.",submit:"Close matter"},
 archive_note:{title:"Add a case note",help:"Save a factual note in the history. This does not advance the procedure.",submit:"Save case note"},
 deadline_set:{title:"Set an action deadline",help:"Set a deadline for the next required action.",submit:"Save deadline"},
 refer_external:{title:"Record referral to CMA / Court",help:"A referral blocks continued disciplinary action on this matter.",submit:"Record referral and block matter"},
 short_notice_review:{title:"Review exceptional preparation time",help:"Record the exceptional HR/legal review and employee agreement evidence.",submit:"Save preparation review"},
 warning_withdraw:{title:"Withdraw a warning",help:"Give the reasons. The original warning and its history are retained.",submit:"Record warning withdrawal"},
 cancel:{title:"Cancel this matter",help:"Record why this matter is being cancelled. History is kept.",submit:"Cancel with reasons"},
 reopen:{title:"Reopen for a fresh review",help:"Record the reason for a fresh review. Earlier decisions and records are retained.",submit:"Reopen for review"}
};
export function nextCaseAction(d:CaseDetail,actions:Choice[]):string|null{
 const available=new Set(actions.map(a=>a.id)),x=d.matter;
 if(d.referrals.length||["closed","cancelled"].includes(x.state))return null;
 if(x.proposed_decision_id&&available.has("decision_accept"))return "decision_accept";
 const hasFacts=d.events.some(e=>e.kind==="facts_review");
 let wanted: string|undefined;
 switch(x.state){
  case "queued":wanted="begin_review";break;
  case "fact_review":wanted=hasFacts?"document_prepare":"facts_review";break;
  case "explanation_requested":wanted="service_record";break;
  case "awaiting_explanation":wanted="explanation_record";break;
  case "explanation_received":case "refusal_recorded":case "no_response_recorded":wanted=x.hearing_required?"hearing_schedule":"informal_meeting";break;
  case "hearing_scheduled":{const h=d.hearings.find(h=>h.id===x.current_hearing_id),served=h&&d.services.some(s=>s.document_id===h.notice_id&&!d.services.some(n=>n.supersedes_id===s.id));wanted=!served?"service_record":"hearing_hold";break;}
  case "hearing_held":case "decision_review":wanted="decision_propose";break;
  case "decided":case "decision_served":{const outcome=String(d.decisions.find(v=>v.id===x.accepted_decision_id)?.outcome||"");const needsWarning=["written_warning","final_warning"].includes(outcome);const issued=d.warnings.some(w=>!w.withdrawn&&w.decision_id===x.accepted_decision_id);const required=["hearing_record_outcome",...(needsWarning?[outcome]:[])];const delivered=required.every(kind=>{const doc=[...d.documents].reverse().find(v=>v.kind===kind);return !!doc&&d.services.some(s=>s.document_id===doc.id&&!d.services.some(n=>n.supersedes_id===s.id));});wanted=needsWarning&&!issued?"warning_issue":x.state==="decision_served"&&delivered?"close":"service_record";break;}
 }
 return wanted&&available.has(wanted)?wanted:null;
}
export function existingCaseValues(d:CaseDetail,action:string):Values{
 const last=[...d.events].reverse().find(e=>e.kind==="facts_review")?.data||{};
 const reported=d.incidents.map(i=>String(i.snapshot.incident||"")).filter(Boolean).join("\n");
 const copy=(k:string)=>typeof last[k]==="string"?String(last[k]):"";
 if(action==="begin_review")return {note:"Review the reported facts for Incident "+d.incidents.map(i=>i.id).join(", ")+"."};
 if(action==="facts_review")return {facts:copy("facts")||reported,allegations:copy("allegations"),rule_reference:copy("rule_reference"),evidence_review:copy("evidence_review")};
 if(action==="document_prepare")return {kind:"explanation_request",facts:copy("facts"),allegations:copy("allegations"),evidence_review:copy("evidence_review")};
 if(action==="explanation_record"){const files=d.files.filter(f=>f.category==="explanation_signed");return {kind:"signed",...(files.length===1?{file_id:files[0].id}:{})};}
 if(action==="decision_propose")return {findings:[{allegation:copy("allegations"),finding:"",reason:""}] as Finding[]};
 if(action==="warning_issue")return {issued_on:new Date(Date.parse(d.server_now)+10800000).toISOString().slice(0,10)};
 if(action==="service_record"){
  const doc=[...d.documents].reverse().find(v=>!d.services.some(s=>s.document_id===v.id&&!d.services.some(n=>n.supersedes_id===s.id)));
  const files=d.files.filter(f=>f.category==="service_scan");return {...(doc?{document_id:doc.id}:{}),...(files.length===1?{scan_id:files[0].id}:{})};
 }
 return {};
}
export function caseStage(d:CaseDetail):number{
 const s=d.matter.state;
 if(["closed","cancelled"].includes(s))return 5;
 if(["decided","decision_served"].includes(s))return 4;
 if(["hearing_held","decision_review"].includes(s))return 3;
 if(s==="hearing_scheduled")return 2;
 if(["explanation_requested","awaiting_explanation","explanation_received","refusal_recorded","no_response_recorded"].includes(s))return 1;
 return 0;
}
