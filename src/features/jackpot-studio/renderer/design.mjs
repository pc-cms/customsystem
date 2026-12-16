export const fonts = {
  system: ['Системный','"Segoe UI",system-ui,sans-serif'],
  mono: ['Моноширинный','Consolas,"Liberation Mono",monospace'],
  serif: ['С засечками','Georgia,"Liberation Serif",serif'],
  sans: ['Классический','Arial,"Liberation Sans",sans-serif'],
  display: ['Акцидентный','Impact,"Arial Black",system-ui,sans-serif']
};
export const palette = ['#f4f7fb','#fff8e8','#edcb7e','#ffb6a4','#8ce8cb','#8fcaff','#b9b0ff','#ed6580','#172735','#25182c','#0a1420','#000000'];
export const emptyBadges = () => ({min:'',max:'',warm:'',hot:'',effect:'badge'});
// Text input uses currency units. Never convert money through a floating-point value.
export function minorUnits(input) {
  if(typeof input!=='string'||!/^\d{1,20}([.,]\d{1,2})?$/.test(input))return null;
  const [n,f='']=input.split(/[.,]/);
  return BigInt(n+f.padEnd(2,'0'));
}
export function badgeError(b){
  if(!b||!['badge','outline','glow'].includes(b.effect))return 'Проверьте стиль бейджа';
  for(const k of ['min','max','warm','hot'])if(b[k]!==''&&minorUnits(b[k])===null)return 'Введите неотрицательную сумму с точностью до сотых';
  if(b.min&&b.max&&minorUnits(b.min)>minorUnits(b.max))return 'MIN не может быть больше MAX';
  if(Boolean(b.warm)!==Boolean(b.hot)||b.hot&&minorUnits(b.warm)>=minorUnits(b.hot))return 'Укажите оба порога. WARM должен быть меньше HOT';
  return '';
}
export function heat(b,value,problem){
  if(problem||value==null||!b?.hot||badgeError(b))return '';
  return BigInt(value)>=minorUnits(b.hot)?'HOT':BigInt(value)>=minorUnits(b.warm)?'WARM':'COLD';
}
export function arrange(screen){
  const layers=screen.layers.filter(l=>l.type==='odometer'&&!l.hidden);
  if(!layers.length||layers.some(l=>l.locked))return false;
  const {width:w,height:h}=screen, n=layers.length;
  const banner=w/h>=3 && n<=5;
  const portrait=w<h, columns=banner?n:portrait||n<=2?1:2;
  const hero=!banner&&columns===2&&n%2===1;
  const rows=Math.ceil(n/columns), gap=Math.min(w,h)*.035;
  const available=h*.92-gap*(rows-1);
  const cellH=available/(rows+(hero ? .25 : 0));
  layers.forEach((l,i)=>{
    const wide=hero&&i===0, cols=wide?1:columns;
    const row=hero?Math.ceil(i/2):Math.floor(i/columns);
    const cellW=(w*.92-(cols-1)*gap)/cols;
    const width=Math.max(1,Math.round(Math.min(cellW,cellH*(banner?6:wide?4.6:3.7))));
    const height=Math.max(1,Math.round(Math.min(cellH*(wide?1.25:1),width*(banner ? .56 : .45))));
    const x=w*.04+(cols===1?0:((i-Number(hero))%cols)*(cellW+gap))+(cellW-width)/2;
    const y=h*.04+row*(cellH+gap)+(hero&&row?cellH*.25:0)+(cellH*(wide?1.25:1)-height)/2;
    Object.assign(l,{x:Math.round(x),y:Math.round(y),width,height,fontSize:Math.max(10,Math.min(800,Math.round(height*.33)))});
  });
  return true;
}
