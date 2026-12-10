export function eatInputIso(value:string):string { return value.length===16 ? value+":00+03:00" : value+"+03:00"; }
