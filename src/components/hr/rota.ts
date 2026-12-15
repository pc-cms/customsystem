export type Slot={code:string;minutes:number;start?:number;end?:number};
export const minutes=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
export function slot(code:string,a:string,b:string,paid?:number):Slot{
 const start=minutes(a),end=minutes(b)+(minutes(b)<start?1440:0);
 return {code,start,end,minutes:paid??end-start};
}
export function readSlots(value:string,codes:Map<string,Slot>){
 if(!value.trim())return [];
 return value.split("/").map(raw=>{
  const code=raw.trim().toUpperCase(),custom=/^([01]\d:[0-5]\d|2[0-3]:[0-5]\d)-([01]\d:[0-5]\d|2[0-3]:[0-5]\d)$/.exec(code);
  if(custom&&custom[1]!==custom[2])return slot(code,custom[1],custom[2]);
  return codes.get(code)??{code,minutes:NaN};
 });
}
export function inspectRota(days:{date:string;list:Slot[];leave:boolean}[]){
 const issues:Record<string,string>={};
 const times:{from:number;until:number;day:string}[]=[];
 let total=0;
 for(const {date,list,leave} of days){
  const base=Date.parse(date)/60000;
  if(list.length>2)issues[date]="Max 2 shifts";
  for(const s of list){
   total+=s.minutes;
   if(!Number.isFinite(s.minutes))issues[date]="Check code";
   else if(s.minutes>0){
    if(leave||list.some(x=>x.code==="L"&&!x.minutes))issues[date]="Leave conflict";
    if(s.start!=null&&s.end!=null)times.push({from:base+s.start,until:base+s.end,day:date});
    else if(list.length>1)issues[date]="Check times";
   }
  }
 }
 times.sort((a,b)=>a.from-b.from);
 for(let i=0;i<times.length;i++)for(let j=i+1;j<times.length&&times[j].from<times[i].until;j++){
  issues[times[i].day]=issues[times[j].day]="Overlap";
 }
 return {issues,total:Object.keys(issues).some(k=>issues[k]!=="Leave conflict")?null:total*60};
}
