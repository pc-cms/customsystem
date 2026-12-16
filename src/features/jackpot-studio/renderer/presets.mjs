import {newAd,newFrame,uuid} from './model.mjs';
const frame=(id,name,description,accent,color='#fff8e8')=>({id,name,description,style:{frame:{...newFrame(),above:false,url:`/jackpot-assets/frame-${id}.svg`},fill:'transparent',border:0,radius:0,color,accent}});
export const framePresets=[
  frame('aurum','Aurum','Золото, тёмный шёлк и геометрия ар-деко.','#edcb7e'),
  frame('lagoon','Lagoon','Светящийся нефрит и строгие срезанные углы.','#89f1d9'),
  frame('pearl','Pearl','Светлый фарфор, графит и тонкая латунь.','#695336','#17252e'),
  frame('ember','Ember','Медный контур на глубоком винном фоне.','#ffb6a4')
];
export const adPresets=[
  {id:'welcome',name:'Welcome · дневная',description:'Ежедневно 08:00–20:00 · каждые 5 минут · 12 секунд.',url:'/jackpot-assets/ad-welcome.svg',duration:12,keepOdometers:true,schedule:{startTime:'08:00',endTime:'20:00',every:300}},
  {id:'evening',name:'After dark · вечерняя',description:'Пт–Вс 18:00–02:00 · каждые 10 минут · 15 секунд.',url:'/jackpot-assets/ad-evening.svg',duration:15,priority:10,keepOdometers:false,pauseBackground:true,schedule:{days:[5,6,7],startTime:'18:00',endTime:'02:00',every:600}},
  {id:'ribbon',name:'Информационная полоса',description:'Ежедневно в 10:00, 14:00 и 18:00 · нижние 20% · 15 секунд.',url:'/jackpot-assets/ad-ribbon.svg',duration:15,keepOdometers:false,zone:{x:0,y:80,width:100,height:20},schedule:{mode:'slots',slots:['10:00','14:00','18:00']}}
];
export function adFromPreset(id){
  const p=adPresets.find(p=>p.id===id);if(!p)throw new Error('Unknown advertising preset');
  const {description,...fields}=structuredClone(p),ad=newAd();
  return {...ad,...fields,id:uuid(),enabled:false,schedule:{...ad.schedule,...fields.schedule}};
}
export const motionPresets=[
  {id:'eight',name:'Плавная восьмёрка',duration:16,loop:true,curve:'smooth',points:[[0,0,0],[.125,100,-60],[.25,190,0],[.375,100,60],[.5,0,0],[.625,-100,-60],[.75,-190,0],[.875,-100,60],[1,0,0]]},
  {id:'arrive',name:'Появление и остановка',duration:2,loop:false,curve:'linear',points:[[0,0,80,.9,0],[.7,0,-8,1,1],[1,0,0,1,1]]},
  {id:'orbit',name:'Мягкая орбита',duration:12,loop:true,curve:'smooth',points:[[0,0,0],[.25,90,-35],[.5,180,0],[.75,90,35],[1,0,0]]}
];
export function motionFromPreset(id,current){
  const p=motionPresets.find(p=>p.id===id);if(!p)throw new Error('Unknown motion preset');
  return {...current,type:'keyframes',duration:p.duration,delay:0,loop:p.loop,alternate:false,curve:p.curve,easing:'ease-in-out',points:p.points.map(([t,x,y,scale=1,opacity=1])=>({t,x,y,scale,opacity,rotation:0}))};
}
