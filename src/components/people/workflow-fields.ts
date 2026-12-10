import type {Field} from "./WorkflowForm";
import type {CaseDetail,Choice,LinkOptions} from "./people-types";
import {DOC_TITLES} from "./people-types";
const text=(name:string,label:string,required=true):Field=>({name,label,required,type:"textarea"});
const when=(name:string,label:string):Field=>({name,label,required:true,type:"datetime",help:"Enter the actual local EAT time. No time is filled in automatically."});
const check=(name:string,label:string):Field=>({name,label,required:true,type:"checkbox"});
const select=(name:string,label:string,options:Choice[],required=true):Field=>({name,label,options,required,type:"select"});
export function workflowActions(d:CaseDetail):Choice[]{
 const x=d.matter,hr=d.can_hr,mgr=d.actor_id===x.manager_id,chair=d.hearings.some(h=>h.id===x.current_hearing_id&&h.chair_id===d.actor_id);
 const a:Choice[]=[{id:"archive_note",label:"Add historical / archive note"}];
 if(hr||mgr)a.push({id:"refer_external",label:"Record CMA / Court referral and block the matter"});
 if(d.referrals.length)return a;
 if(hr||mgr){
  if(x.state==="queued")a.push({id:"begin_review",label:"Begin fact review"});
  if(x.state==="fact_review")a.push({id:"facts_review",label:"Record facts checked and hearing requirement"});
  if(!["closed","cancelled"].includes(x.state))a.push({id:"document_prepare",label:"Prepare / correct a printable document"},{id:"service_record",label:"Record actual service with evidence"},{id:"deadline_set",label:"Set an explicit action deadline"});
  if(mgr&&x.state==="awaiting_explanation")a.push({id:"explanation_record",label:"Record signed explanation / refusal / no response"});
  if(["explanation_received","refusal_recorded","no_response_recorded","hearing_scheduled"].includes(x.state))a.push({id:"hearing_schedule",label:"Schedule hearing and prepare written notice"});
  if(!x.hearing_required&&["explanation_received","refusal_recorded","no_response_recorded"].includes(x.state))a.push({id:"informal_meeting",label:"Record informal meeting / opportunity to respond"});
  if(["decided","decision_served"].includes(x.state))a.push({id:"warning_issue",label:"Issue warning only if the accepted decision authorizes it"});
  if(x.state==="decision_served")a.push({id:"close",label:"Close after required documents were actually served"});
 }
 if(chair&&x.state==="hearing_scheduled")a.push({id:"hearing_hold",label:"Record hearing as independent chair"});
 if(!x.proposed_decision_id&&!x.accepted_decision_id&&((chair&&["hearing_held","decision_review"].includes(x.state))||(mgr&&!x.current_hearing_id&&x.state==="decision_review")))a.push({id:"decision_propose",label:"Record proposed human findings and decision"});
 if(hr){
  if(x.proposed_decision_id)a.push({id:"decision_accept",label:"Accept decision after independent HR review"},{id:"decision_reject",label:"Reject proposed decision with reasons"});
  if(x.state==="hearing_scheduled")a.push({id:"short_notice_review",label:"Record exceptional short-preparation HR/legal review"});
  if(d.services.length)a.push({id:"service_record",label:"Correct a service record while keeping its history"});
  if(d.warnings.some(w=>!w.withdrawn))a.push({id:"warning_withdraw",label:"Withdraw a warning with reasons; retain original"});
  if(!x.accepted_decision_id&&!["closed","cancelled"].includes(x.state))a.push({id:"cancel",label:"Cancel with reasons and history"});
  a.push({id:"reopen",label:"Reopen for a fresh review with history"});
 }
 return a.filter((v,i,all)=>all.findIndex(x=>x.id===v.id)===i);
}
export function fieldsFor(action:string,d:CaseDetail,options:LinkOptions):Field[]{
 const files=(category?:string)=>d.files.filter(f=>!category||f.category===category).map(f=>({id:f.id,label:f.filename+" · "+f.category}));
 const docs=d.documents.map(doc=>({id:doc.id,label:(DOC_TITLES[doc.kind]||doc.kind)+" · version "+doc.version}));
 const chairs=[...options.managers,...options.hr].filter((v,i,a)=>a.findIndex(x=>x.id===v.id)===i&&v.id!==d.matter.manager_id&&v.id!==d.matter.hr_id);
 switch(action){
 case "archive_note":return[text("note","Historical note")];
 case "begin_review":return[text("note","Scope and reason for fact review")];
 case "facts_review":return[text("facts","Facts observed and checked"),text("allegations","Specific allegations still to be determined"),text("rule_reference","Rule / procedure and version"),text("evidence_review","Evidence reviewed and remaining uncertainties"),{name:"hearing_required",label:"Is a formal hearing required?",type:"boolean",required:true}];
 case "deadline_set":return[when("due_at","Action deadline (EAT)"),text("reason","Who set this deadline and why")];
 case "refer_external":return[select("forum","Referred for determination to",[{id:"CMA",label:"CMA"},{id:"Court",label:"Court"}]),{name:"reference",label:"Actual referral reference",required:true},when("referred_at","Actual referral time (EAT)")];
 case "document_prepare":return[select("kind","Document type",[{id:"incident_report",label:"Incident Report"},{id:"explanation_request",label:"Request for Employee Explanation"},{id:"employee_explanation",label:"Blank Employee Written Explanation"}]),
  {...text("facts","Facts observed"),show:v=>v.kind==="incident_report"},{...text("evidence_review","Evidence references and uncertainties"),show:v=>v.kind==="incident_report"},
  {...text("allegations","Specific allegations, date, time and location"),show:v=>v.kind==="explanation_request"},
  {...when("response_due","Requested response deadline (EAT)"),show:v=>v.kind==="explanation_request"},
  {...text("evidence_access","Evidence available and how it can be reviewed"),show:v=>v.kind==="explanation_request"},
  {name:"understood_language",label:"Language understood / interpretation arrangements",required:true,show:v=>v.kind==="explanation_request"},
  {name:"supersedes_id",label:"Previous document version being corrected (if any)",type:"select",options:v=>d.documents.filter(doc=>doc.kind===v.kind).map(doc=>({id:doc.id,label:(DOC_TITLES[doc.kind]||doc.kind)+" · version "+doc.version}))},
  {...text("correction_reason","Reason for a replacement version",false),show:v=>!!v.supersedes_id}];
 case "service_record":return[select("document_id","Exact document and version actually served",docs),when("occurred_at","Actual service time (EAT)"),{name:"served_by",label:"Person who actually served it",required:true},
  select("method","Receipt method",[{id:"signed",label:"Employee signed receipt"},{id:"refused",label:"Receipt refused — witness attests service"}]),
  {...check("signature_attested","Employee receipt signature is in the scan"),show:v=>v.method==="signed"},
  {name:"witness_name",label:"Witness name / signature reference",required:true,show:v=>v.method==="refused"},
  select("scan_id","Private service scan",files("service_scan")),
  {name:"supersedes_id",label:"Current service record being corrected (HR only)",type:"select",options:v=>d.services.filter(s=>s.document_id===v.document_id&&!d.services.some(n=>n.supersedes_id===s.id)).map(s=>({id:s.id,label:s.method+" · "+s.occurred_at+" · "+s.served_by}))},
  {...text("correction_reason","Correction reason and independent review",true),show:v=>!!v.supersedes_id}];
 case "explanation_record":return[select("kind","Employee response record",[{id:"signed",label:"Signed written explanation"},{id:"refused",label:"Explicit refusal, with witness"},{id:"no_response",label:"No response after deadline — no guilt inferred"}]),
  when("occurred_at","Actual receipt / refusal / observation time (EAT)"),text("note","Employee response or factual circumstances"),
  {...select("file_id","Signed employee explanation scan",files("explanation_signed")),show:v=>v.kind==="signed"},
  {...check("employee_signature_attested","Employee signed the attached explanation"),show:v=>v.kind==="signed"},
  {...check("manager_receipt_only","Manager signature acknowledges receipt only"),show:v=>v.kind==="signed"},
  {name:"witness_name",label:"Witness to the refusal",required:true,show:v=>v.kind==="refused"}];
 case "hearing_schedule":return[when("hearing_at","Hearing time (EAT)"),{name:"place",label:"Place",required:true},select("chair_id","Independent chair",chairs),check("independence_declared","Chair is independent and was not involved in the matter"),
  select("representative_kind","Representation arrangements",[{id:"fellow_employee",label:"Fellow employee"},{id:"trade_union",label:"Trade union representative"},{id:"declined",label:"Employee declined representation"}]),
  {name:"representative_name",label:"Representative name",required:true,show:v=>v.representative_kind!==""&&v.representative_kind!=="declined"},
  {name:"understood_language",label:"Language understood / interpretation",required:true},text("reschedule_reason","Reason for replacing an earlier hearing notice",false)];
 case "short_notice_review":return[text("note","Exceptional HR/legal review and preparation arrangements"),select("consent_file_id","Employee agreement evidence",files("consent")),check("employee_agreement_attested","Employee agreement and preparation arrangements are documented")];
 case "hearing_hold":return[when("occurred_at","Actual hearing time (EAT)"),text("minutes","Minutes, attendees, evidence, witnesses and procedural issues"),text("employee_response","Employee response considered, including any absence/refusal"),text("representative_record","Actual representation arrangements and participation"),select("file_id","Signed hearing record scan",files("hearing_record"))];
 case "informal_meeting":return[when("occurred_at","Actual informal meeting / opportunity time (EAT)"),text("note","Employee opportunity, response and meeting circumstances"),check("representative_offered","Opportunity for representation was offered"),check("employee_opportunity_attested","Employee had an opportunity to be heard; refusal/absence is described factually")];
 case "decision_propose":return[select("outcome","Proposed human outcome",[{id:"no_action",label:"No disciplinary action"},{id:"counselling",label:"Counselling"},{id:"written_warning",label:"Written warning"},{id:"final_warning",label:"Final written warning"},{id:"other_recorded_action",label:"Other human decision (formal hearing required; no automated employment/payroll action)"}]),
 {name:"findings",label:"Individual findings and reasons",type:"findings",required:true},text("reasons","Decision reasons, response, alternatives and relevant circumstances"),
 text("challenge_route","Review / appeal route"),{name:"challenge_deadline",label:"Deadline under the reviewed applicable policy",required:true},
 check("response_considered","The employee response / recorded opportunity was considered"),check("no_inference_from_silence","No finding of guilt is inferred from silence or missing explanation")];
 case "decision_accept":return[text("review_note","Independent HR review and reasons"),{...when("service_due_at","Decision service deadline (EAT)"),required:false}];
 case "decision_reject":return[text("review_note","Why the proposed decision is rejected")];
 case "warning_issue":return[{name:"issued_on",label:"Actual warning issue date (EAT)",type:"date",required:true},text("improvement","Required improvement, support and applicable rule")];
 case "warning_withdraw":return[select("warning_id","Warning to withdraw",d.warnings.filter(w=>!w.withdrawn).map(w=>({id:w.id,label:(DOC_TITLES[w.kind]||w.kind)+" · issued "+w.issued_on+" · expires "+w.expires_on}))),text("reason","Withdrawal reasons and independent review")];
 case "close":return[text("note","Closure confirmation and reasons")];
 case "cancel":case "reopen":return[text("reason","Reason (all prior records remain in history)")];
 default:return[];
 }
}
