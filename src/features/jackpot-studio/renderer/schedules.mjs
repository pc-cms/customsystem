const formats=new Map();
export function wallClock(now,timeZone) {
  let f=formats.get(timeZone);
  if(!f){f=new Intl.DateTimeFormat('en-CA',{timeZone,calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});formats.set(timeZone,f);}
  const p=Object.fromEntries(f.formatToParts(new Date(now)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
  return {day:Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day)),second:Number(p.hour)*3600+Number(p.minute)*60+Number(p.second)+(now%1000)/1000};
}
export const timeSeconds=s=>{const [h,m]=s.split(':').map(Number);return h*3600+m*60;};
export function scheduledAd(ads,now=Date.now()) {
  if(!ads?.enabled||!ads.items?.length)return null;
  const local=wallClock(now,ads.timeZone??'Africa/Nairobi');
  let chosen=null;
  for(const [order,item] of ads.items.entries()) {
    if(!item.enabled||!item.url)continue;
    const s=item.schedule,start=timeSeconds(s.startTime),end=timeSeconds(s.endTime);
    const length=end>start?end-start:86400-start+end;
    let anchor=local.day,elapsed=local.second-start;
    if(elapsed<0){anchor-=86400000;elapsed+=86400;}
    if(elapsed>=length)continue;
    const date=new Date(anchor).toISOString().slice(0,10),weekday=new Date(anchor).getUTCDay()||7;
    if(!s.days.includes(weekday)||(s.startDate&&date<s.startDate)||(s.endDate&&date>s.endDate))continue;
    let offset;
    if(s.mode==='interval')offset=Math.floor(elapsed/s.every)*s.every;
    else {
      const slots=s.slots.map(timeSeconds).map(value=>(value-start+86400)%86400).filter(v=>v<length&&v<=elapsed);
      if(!slots.length)continue;
      offset=Math.max(...slots);
    }
    const progress=elapsed-offset;
    if(progress>=item.duration)continue;
    const candidate={item,occurrence:`${item.id}:${date}:${offset}`,elapsed:progress,order};
    if(!chosen||item.priority>chosen.item.priority)chosen=candidate;
  }
  return chosen;
}
