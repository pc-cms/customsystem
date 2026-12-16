const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const pose=()=>({x:0,y:0,scale:1,rotation:0,opacity:1});
const ease=(t,name)=>name==='ease-in-out'?t*t*(3-2*t):name==='step'?(t===1?1:0):t;
export function motionAt(m,seconds) {
  const result=pose();
  if(!m||m.type==='none'||seconds<m.delay)return result;
  const elapsed=Math.max(0,seconds-m.delay),cycles=elapsed/m.duration;
  let t=m.loop?cycles%1:clamp(cycles,0,1);
  if(m.loop&&m.alternate&&Math.floor(cycles)%2)t=1-t;
  if(m.type==='keyframes') {
    const points=m.points;
    if(!points||points.length<2)return result;
    let i=0;while(i<points.length-2&&t>points[i+1].t)i++;
    const a=points[i],b=points[i+1],u=ease(clamp((t-a.t)/(b.t-a.t),0,1),m.easing);
    for(const field of ['x','y','scale','rotation','opacity'])result[field]=a[field]+(b[field]-a[field])*u;
    if(m.curve==='smooth') {
      const before=points[Math.max(0,i-1)],after=points[Math.min(points.length-1,i+2)];
      for(const field of ['x','y']) {
        const ma=(b[field]-before[field])/(b.t-before.t)*(b.t-a.t);
        const mb=(after[field]-a[field])/(after.t-a.t)*(b.t-a.t);
        result[field]=(2*u**3-3*u**2+1)*a[field]+(u**3-2*u**2+u)*ma+(-2*u**3+3*u**2)*b[field]+(u**3-u**2)*mb;
      }
    }
    return result;
  }
  const wave=(1-Math.cos(t*Math.PI*2))/2;
  if(m.type==='path'){const p=m.loop?wave:(1-Math.cos(t*Math.PI))/2;result.x=m.dx*p;result.y=m.dy*p;}
  if(m.type==='float')result.y=Math.sin(t*Math.PI*2)*m.dy;
  if(m.type==='pulse')result.scale=1+.06*wave;
  if(m.type==='fade')result.opacity=.15+.85*wave;
  return result;
}
export const defaultPoint=(t=0,x=0,y=0)=>({t,x,y,scale:1,rotation:0,opacity:1});
