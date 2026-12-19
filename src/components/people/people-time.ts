export function eatInputIso(value:string):string { return value.length===16 ? value+":00+03:00" : value+"+03:00"; }

/** Infer the EAT calendar date of an exit from the first known event in this shift. */
export function checkoutTimeFromShift(shiftAnchor:string|null|undefined, time:string):string|null {
 if(!shiftAnchor||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return null;
 const stamp=Date.parse(shiftAnchor);
 if(!Number.isFinite(stamp))return null;
 const eatMillis=stamp+3*60*60*1000;
 const wall=new Date(eatMillis).toISOString();
 const day=time<wall.slice(11,16)?new Date(eatMillis+24*60*60*1000).toISOString().slice(0,10):wall.slice(0,10);
 return eatInputIso(day+"T"+time);
}
