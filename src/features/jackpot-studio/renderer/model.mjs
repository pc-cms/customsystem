import {emptyBadges} from './design.mjs';
export const uuid=()=>globalThis.crypto?.randomUUID?.()??`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
export const newFrame=()=>({url:'',fit:'fill',above:true,x:5,y:8,width:90,height:84});
export const newAd=()=>({id:uuid(),name:'Рекламная вставка',enabled:true,url:'',mediaType:'image',fit:'contain',duration:10,priority:0,keepOdometers:true,pauseBackground:false,pauseMotion:false,zone:{x:0,y:0,width:100,height:100},schedule:{mode:'interval',every:300,slots:['12:00'],days:[1,2,3,4,5,6,7],startDate:'',endDate:'',startTime:'00:00',endTime:'24:00'}});
export function upgradeProject(p) {
  if(!p||!Array.isArray(p.screens))return p;
  for(const s of p.screens) {
    if(!s?.ads||typeof s.ads!=='object'||!Array.isArray(s.layers))continue;
    s.ads.timeZone??='Africa/Nairobi';s.ads.items??=[];
    for(const l of s.layers??[]) {
      if(!l?.motion||typeof l.motion!=='object')continue;
      l.frame??=newFrame();
      if(l.type==='odometer'){l.badges??=emptyBadges();l.titleFont??=l.font;}
      Object.assign(l.motion,{easing:l.motion.easing??'linear',curve:l.motion.curve??'linear',alternate:l.motion.alternate??false,points:l.motion.points??[{t:0,x:0,y:0,scale:1,rotation:0,opacity:1},{t:1,x:150,y:0,scale:1,rotation:0,opacity:1}]});
    }
  }
  return p;
}
export function newLayer(type = 'odometer', index = 0) {
  return { id: uuid(), type, name: type === 'odometer' ? 'Одометр' : type === 'text' ? 'Текст' : 'Медиа',
    x: 150 + index * 40, y: 240 + index * 40, width: type === 'odometer' ? 690 : 500, height: type === 'odometer' ? 250 : 150,
    rotation: 0, opacity: 1, hidden: false, locked: false, title: '', text: 'Premier Casino', url: '', mediaType: 'image',
    binding: null, color: '#f4f7fb', accent: '#8ce8cb', fill: '#172735', border: 1, radius: 18, fontSize: 82,
    font: 'system', numberAnimation: 'roll', animationMs: 800, fallback: 'last', replacement: 'Нет данных', guardZero: false,
    badges:emptyBadges(),titleFont:'system',frame:newFrame(),motion: { type: 'none', dx: 150, dy: 0, duration: 8, delay: 0, loop: true,easing:'linear',curve:'linear',alternate:false,points:[{t:0,x:0,y:0,scale:1,rotation:0,opacity:1},{t:1,x:150,y:0,scale:1,rotation:0,opacity:1}] } };
}
export function newScreen(name = 'Новый экран') {
  return { id: uuid(), name, width: 1920, height: 1080,
    background: { type: 'color', color: '#0a1420', url: '', fit: 'cover' }, layers: [], duration: 12,
    music: { url: '', volume: 0.3 }, ads: { enabled: false, url: '', mediaType: 'image', every: 60, duration: 10, keepOdometers: true,timeZone:'Africa/Nairobi',items:[] },
    winner: { enabled: true, duration: 8 } };
}
export function defaultProject() {
  const screen = newScreen('Main');
  const a = newLayer();
  Object.assign(a, { name: 'Premier · Arusha', title: 'PREMIER · ARUSHA', x: 140, y: 380, width: 790, height: 280,
    binding: { sourceId: 'arusha-collector', namespace: 'collector.normalized.v1', jackpotId: '1066' } });
  const b = newLayer();
  Object.assign(b, { name: 'Premier · Dodoma', title: 'PREMIER · DODOMA', x: 1000, y: 380, width: 750, height: 280, fill: '#1d2134', accent: '#b9b0ff',
    binding: { sourceId: 'dodoma-relay', namespace: 'ace.raw.v1', jackpotId: '18' } });
  const title = newLayer('text');
  Object.assign(title, { name: 'Заголовок', text: 'PREMIER', x: 144, y: 140, width: 1000, height: 110, fontSize: 68, fill: 'transparent', border: 0 });
  screen.layers = [title, a, b];
  return { schemaVersion: 1, revision: 0, name: 'Premier Jackpot Studio', screens: [screen], presets: [] };
}
