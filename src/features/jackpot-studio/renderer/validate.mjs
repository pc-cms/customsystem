import {urlFor} from "./media-url.mjs";
import {fonts,badgeError} from './design.mjs';
const namespaces = { ace: 'ace.raw.v1', collector: 'collector.normalized.v1' };
const fail = text => { throw Object.assign(new Error(text), { status: 400 }); };
const num = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const str = (v, max = 200) => typeof v === 'string' && v.length <= max;
const rect=r=>r&&['x','y'].every(k=>num(r[k],0,100))&&['width','height'].every(k=>num(r[k],1,100))&&r.x+r.width<=100.000001&&r.y+r.height<=100.000001;
const date=d=>d===''||(typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d);
const clock=(s,end=false)=>typeof s==='string'&&(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)||(end&&s==='24:00'));
function validateFrame(f) {
  if(!f||!safeMedia(f.url)||!['cover','contain','fill'].includes(f.fit)||typeof f.above!=='boolean'||!rect(f))fail('Invalid odometer frame or content area');
}
function validateCampaign(item) {
  if(!item||!str(item.id,80)||!str(item.name,120)||typeof item.enabled!=='boolean'||!safeMedia(item.url)||!['image','video'].includes(item.mediaType)||!['contain','cover','fill'].includes(item.fit)||!num(item.duration,1,3600)||!num(item.priority,-100,100)||!rect(item.zone))fail('Invalid advertising item');
  for(const key of ['keepOdometers','pauseBackground','pauseMotion'])if(typeof item[key]!=='boolean')fail('Invalid ad behaviour');
  const s=item.schedule;
  if(!s||!['interval','slots'].includes(s.mode)||!clock(s.startTime)||!clock(s.endTime,true)||!date(s.startDate)||!date(s.endDate)||(s.startDate&&s.endDate&&s.startDate>s.endDate)||!Array.isArray(s.days)||!s.days.length||s.days.length>7||s.days.some(d=>!Number.isInteger(d)||d<1||d>7)||new Set(s.days).size!==s.days.length)fail('Invalid ad calendar');
  if(!num(s.every,10,86400)||(s.mode==='interval'&&item.duration>=s.every)||!Array.isArray(s.slots)||!s.slots.length||s.slots.length>1440||s.slots.some(t=>!clock(t)))fail('Invalid ad interval or times');
}
export function safeMedia(url) {
  return str(url, 2000) && (url === "" || Boolean(urlFor(url)));
}
export function validateProject(p, sources) {
  if (!p || p.schemaVersion !== 1 || !num(p.revision, 0, 1e12) || !str(p.name) || !Array.isArray(p.screens) || p.screens.length === 0 || !Array.isArray(p.presets)) fail('Invalid project');
  const screenIds = new Set();
  const validBinding = b => !b || sources.some(s => s.id === b.sourceId && namespaces[s.adapter] === b.namespace && str(b.jackpotId, 120) && b.jackpotId.length > 0);
  for (const screen of p.screens) {
    if (!str(screen.id, 80) || !/^[a-zA-Z0-9_-]+$/.test(screen.id) || screenIds.has(screen.id)) fail('Invalid or duplicate screen ID');
    screenIds.add(screen.id);
    if (!str(screen.name, 120) || !screen.name.trim() || !num(screen.width, 1, 16384) || !num(screen.height, 1, 16384) || !Number.isInteger(screen.width) || !Number.isInteger(screen.height) || !num(screen.duration, 1, 3600)) fail('Invalid screen size or name');
    if (screen.amountDecimals !== undefined && ![0, 2].includes(screen.amountDecimals)) fail('Choose zero or two decimal places');
    if (screen.amountAlignment !== undefined && !['left', 'center'].includes(screen.amountAlignment)) fail('Choose left or center alignment');
    if (!['color', 'image', 'video', 'html', 'web'].includes(screen.background?.type) || !safeMedia(screen.background.url) || !str(screen.background.color, 40) || !['cover', 'contain', 'fill'].includes(screen.background.fit)) fail('Invalid background');
    if (!Array.isArray(screen.layers)) fail('Invalid layers');
    const layerIds = new Set();
    for (const layer of screen.layers) {
      if (!str(layer.id, 80) || layerIds.has(layer.id) || !['odometer', 'text', 'media', 'clock', 'ticker'].includes(layer.type)) fail('Invalid layer identity');
      layerIds.add(layer.id);
      if (!str(layer.name) || !num(layer.x, -32768, 32768) || !num(layer.y, -32768, 32768) || !num(layer.width, 1, 16384) || !num(layer.height, 1, 16384) || !num(layer.rotation, -360, 360) || !num(layer.opacity, 0, 1)) fail('Invalid layer geometry');
      if (!validBinding(layer.binding)) fail('Binding namespace does not match source');
      if(layer.badges!==undefined&&badgeError(layer.badges))fail(badgeError(layer.badges));
      if(layer.titleFont!==undefined&&!Object.hasOwn(fonts,layer.titleFont))fail('Invalid title font');
      if(layer.frame!==undefined)validateFrame(layer.frame);
      for (const field of ['color', 'accent', 'fill']) if (!str(layer[field], 40) || !/^(#[a-fA-F0-9]{3,8}|transparent)$/.test(layer[field])) fail('Invalid layer color');
      if (!num(layer.fontSize, 10, 800) || !num(layer.border, 0, 20) || !num(layer.radius, 0, 200) || !Object.hasOwn(fonts,layer.font) || !['none', 'smooth', 'roll'].includes(layer.numberAnimation) || !num(layer.animationMs, 0, 10000)) fail('Invalid layer style');
      if (!str(layer.title) || !str(layer.text, 4000) || !safeMedia(layer.url) || !['image', 'video', 'html', 'web'].includes(layer.mediaType)) fail('Invalid content');
      if (!['last', 'hide', 'replace'].includes(layer.fallback) || !str(layer.replacement) || typeof layer.guardZero !== 'boolean' || typeof layer.hidden !== 'boolean' || typeof layer.locked !== 'boolean') fail('Invalid fallback');
      const m = layer.motion;
      if (!m || !['none', 'path', 'float', 'pulse', 'fade','keyframes'].includes(m.type) || !num(m.dx, -32768, 32768) || !num(m.dy, -32768, 32768) || !num(m.duration, 0.2, 3600) || !num(m.delay, 0, 3600) || typeof m.loop !== 'boolean') fail('Invalid motion');
      if(m.type==='keyframes') {
        if(!['linear','smooth'].includes(m.curve)||!['linear','ease-in-out','step'].includes(m.easing)||typeof m.alternate!=='boolean'||!Array.isArray(m.points)||m.points.length<2||m.points.length>128||m.points[0]?.t!==0||m.points.at(-1)?.t!==1)fail('Invalid trajectory');
        m.points.forEach((p,i)=>{if(!p||!num(p.t,0,1)||(i&&p.t<=m.points[i-1].t)||!num(p.x,-32768,32768)||!num(p.y,-32768,32768)||!num(p.scale,.01,20)||!num(p.rotation,-3600,3600)||!num(p.opacity,0,1))fail('Invalid trajectory point');});
      }
    }
    if (!safeMedia(screen.music?.url) || !num(screen.music.volume, 0, 1)) fail('Invalid music');
    if (!safeMedia(screen.ads?.url) || !['image', 'video'].includes(screen.ads.mediaType) || typeof screen.ads.enabled !== 'boolean' || !num(screen.ads.every, 10, 86400) || !num(screen.ads.duration, 1, 3600) || screen.ads.duration >= screen.ads.every || typeof screen.ads.keepOdometers !== 'boolean') fail('Invalid ad interval');
    if(screen.ads.items!==undefined) {
      if(!Array.isArray(screen.ads.items)||screen.ads.items.length>200||!str(screen.ads.timeZone,80))fail('Invalid advertising schedule');
      try{new Intl.DateTimeFormat('en',{timeZone:screen.ads.timeZone});}catch{fail('Invalid schedule time zone');}
      const ids=new Set();for(const item of screen.ads.items){validateCampaign(item);if(ids.has(item.id))fail('Duplicate ad ID');ids.add(item.id);}
    }
    if (typeof screen.winner?.enabled !== 'boolean' || !num(screen.winner.duration, 1, 60)) fail('Invalid winner settings');
  }
  for (const preset of p.presets) {
    if (!str(preset.name) || !preset.style) fail('Invalid preset');
    const allowed = ['color', 'accent', 'fill', 'border', 'radius', 'fontSize', 'font','titleFont','frame'];
    if (Object.keys(preset.style).some(k => !allowed.includes(k))) fail('Style preset may not change a data binding');
    for (const key of ['color', 'accent', 'fill']) if (key in preset.style && !/^(#[a-fA-F0-9]{3,8}|transparent)$/.test(preset.style[key])) fail('Invalid preset color');
    for (const [key, min, max] of [['border',0,20], ['radius',0,200], ['fontSize',10,800]]) if (key in preset.style && !num(preset.style[key],min,max)) fail('Invalid preset number');
    for(const k of ['font','titleFont'])if(k in preset.style&&!Object.hasOwn(fonts,preset.style[k])) fail('Invalid preset font');
    if('frame' in preset.style)validateFrame(preset.style.frame);
  }
  return p;
}
