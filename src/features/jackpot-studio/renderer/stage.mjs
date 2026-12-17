import {fonts,heat,minorUnits,badgeError} from './design.mjs';
import {urlFor} from './media-url.mjs';
export const money = (value, decimals = 2) => {
  if (value == null) return '—';
  const n = BigInt(value);
  const whole = (n / 100n).toLocaleString('ru-RU');
  return decimals === 0 ? whole : `${whole},${(n % 100n).toString().padStart(2, '0')}`;
};
export const bindingKey = b => b ? JSON.stringify([b.sourceId, b.namespace, String(b.jackpotId)]) : '';
export function screenDataHealth(screen, feeds, now = Date.now()) {
  const layers=screen?.layers.filter(l=>l.type==='odometer'&&!l.hidden)??[];
  const issues = [];
  let demo = false;
  for (const layer of layers) {
    const source = feeds.sources.find(s => s.id === layer.binding?.sourceId && s.namespace === layer.binding.namespace);
    const record = source?.records.find(r => r.key === bindingKey(layer.binding));
    demo ||= source?.adapter === 'demo';
    const reason = !layer.binding ? 'unassigned'
      : !source || source.status !== 'connected' ? 'offline'
      : !record ? 'missing'
      : record.problem || (now - record.updatedAt > source.staleMs ? 'stale'
        : layer.guardZero && record.amount === '0' ? 'zero' : null);
    if (reason) issues.push({ id: layer.id, name: layer.title || layer.name, reason });
  }
  return { demo, bad: issues.length > 0, issues };
}
const labels = { stale: 'Данные устарели', offline: 'Нет связи', missing: 'Нет записи', invalid: 'Некорректная сумма',
  'invalid-time': 'Нет корректного времени', 'out-of-order': 'Старая запись', zero: 'Ноль требует проверки', disabled: 'Источник выключен' };
const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };

export function mediaNode(type, url, onError = () => {}) {
  let e;
  if (type === 'video') { e = el('video'); e.muted = true; e.autoplay = true; e.loop = true; e.playsInline = true; }
  else if (type === 'html' || type === 'web') { e = el('iframe'); e.sandbox = 'allow-scripts'; e.referrerPolicy = 'no-referrer'; e.title = 'Фон или HTML-слой'; }
  else { e = el('img'); e.alt = ''; }
  const resolved = urlFor(url);
  if (resolved) e.src = resolved;
  e.addEventListener('error', () => onError(`Не загрузилось медиа: ${url}`));
  if (type === 'video') e.addEventListener('loadeddata', () => e.play().catch(() => onError('Браузер запретил видео autoplay')));
  return e;
}

export class Stage {
  constructor(host, { onSelect, onDrag, interactive = false } = {}) {
    this.host = host; this.interactive = interactive; this.onSelect = onSelect; this.onDrag = onDrag;
    this.screen = null; this.nodes = new Map(); this.records = new Map(); this.cached = new Map();
    this.feeds = { sources: [], wins: [] }; this.online = true; this.mediaErrors = new Set();
    this.seenWins = new Set(); this.winBaseline = false;
    this.bg = el('div', 'stage-background'); this.layers = el('div', 'stage-layers');
    this.ad = el('div', 'stage-ad'); this.ad.hidden = true;
    this.winner = el('div', 'stage-winner'); this.winner.hidden = true;
    this.host.replaceChildren(this.bg, this.layers, this.ad, this.winner);
    this.host.classList.add('stage');
    this.onBackgroundPointer = e => { if (e.target === this.host || e.target === this.layers || e.target === this.bg) this.onSelect?.(null); };
    this.host.addEventListener('pointerdown', this.onBackgroundPointer);
  }
  dispose() {
    clearTimeout(this.winTimer);
    this.host.removeEventListener('pointerdown', this.onBackgroundPointer);
    this.host.getAnimations({subtree: true}).forEach(animation => animation.cancel());
    for (const media of this.host.querySelectorAll('video,audio')) media.pause();
    this.host.replaceChildren();
    this.nodes.clear();
  }
  error(message) { if(this.mediaErrors.size>=100)this.mediaErrors.delete(this.mediaErrors.values().next().value);this.mediaErrors.add(message); this.host.dispatchEvent(new CustomEvent('mediaerror', { detail: message })); }
  setScreen(screen) {
    const precisionChanged = (this.screen?.amountDecimals ?? 2) !== (screen.amountDecimals ?? 2);
    if(this.screen&&this.screen.id!==screen.id){this.adPreview=null;this.winBaseline=false;clearTimeout(this.winTimer);this.winner.hidden=true;this.motionOffset=0;this.frozenMotion=null;}
    const adKey=JSON.stringify([screen.id,screen.ads]);
    if(this.adConfigKey!==adKey){this.finishAd();this.adConfigKey=adKey;this.adLastTick=null;}
    this.screen = screen;
    this.host.dataset.amountAlignment = screen.amountAlignment ?? 'left';
    this.host.style.width = `${screen.width}px`; this.host.style.height = `${screen.height}px`;
    this.bg.style.backgroundColor = screen.background.color;
    const bgKey = JSON.stringify([screen.background.type, screen.background.url, screen.background.fit]);
    if (this.bgKey !== bgKey) {
      this.bgKey = bgKey; this.bg.replaceChildren();
      if (screen.background.type !== 'color' && screen.background.url) {
        const e = mediaNode(screen.background.type, screen.background.url, msg => this.error(msg));
        e.style.objectFit = screen.background.fit;
        this.bg.append(e);
      }
    }
    for (const [id, entry] of this.nodes) if (!screen.layers.some(x => x.id === id)) { entry.animation?.cancel(); entry.node.remove(); this.nodes.delete(id); }
    screen.layers.forEach((layer, index) => {
      let entry = this.nodes.get(layer.id);
      if (!entry) {
        const node = el('div', 'stage-object'); node.dataset.layerId = layer.id;
        node.tabIndex = this.interactive ? 0 : -1;
        const moving = el('div', 'object-motion'); const content = el('div', 'object-content');const frame=el('img','odometer-frame');frame.alt='';frame.hidden=true;
        moving.append(content,frame); node.append(moving);
        const handle = el('div', 'resize-handle'); node.append(handle);
        entry = { node, moving, content,frame, signature: '', binding: '', amount: null };
        this.nodes.set(layer.id, entry); this.layers.append(node);
        if (this.interactive) {
          node.addEventListener('pointerdown', e => this.pointer(e, layer.id, e.target === handle));
          node.addEventListener('keydown', e => {
            const selected = this.screen.layers.find(x => x.id === layer.id);
            if (selected.locked) return;
            const move = { ArrowLeft: [-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] }[e.key];
            if (move) { e.preventDefault(); this.onDrag?.(layer.id, { x: selected.x + move[0] * (e.shiftKey ? 10 : 1), y: selected.y + move[1] * (e.shiftKey ? 10 : 1) }, true); }
          });
        }
      }
      entry.layer = layer;
      entry.node.setAttribute('aria-label', layer.name);
      Object.assign(entry.node.style, { left: `${layer.x}px`, top: `${layer.y}px`, width: `${layer.width}px`, height: `${layer.height}px`,
        opacity: layer.opacity, transform: `rotate(${layer.rotation}deg)`, zIndex: index, display: layer.hidden ? 'none' : '' });
      entry.node.classList.toggle('locked', layer.locked);
      Object.assign(entry.content.style, { color: layer.color, backgroundColor: layer.fill,
        border: `${layer.border}px solid ${layer.accent}`, borderRadius: `${layer.radius}px`,
        fontFamily: fonts[layer.font][1],
        fontSize: `${layer.fontSize}px` });
      const custom=layer.type==='odometer'&&layer.frame?.url;
      entry.frame.hidden=!custom;
      if(custom){if(entry.frame.getAttribute('src')!==urlFor(layer.frame.url))entry.frame.src=urlFor(layer.frame.url);entry.frame.style.objectFit=layer.frame.fit;entry.frame.style.zIndex=layer.frame.above?'3':'0';}
      entry.frame.onerror=()=>this.error('Не загрузилась рамка: '+layer.frame?.url);
      Object.assign(entry.content.style,{position:custom?'absolute':'relative',left:custom?`${layer.frame.x}%`:'',top:custom?`${layer.frame.y}%`:'',width:custom?`${layer.frame.width}%`:'100%',height:custom?`${layer.frame.height}%`:'100%',zIndex:'1'});
      const sig = JSON.stringify([layer.type, layer.type === 'media' ? [layer.mediaType, layer.url] : null]);
      if (sig !== entry.signature) {
        entry.content.classList.remove('is-odometer');entry.moving.dataset.heat='';entry.signature = sig; entry.content.replaceChildren(); entry.amount = null; entry.number = null;
        if (layer.type === 'odometer') {
          entry.title = el('div', 'odometer-title'); entry.number = el('div', 'odometer-number', '—');
          entry.currency = el('div', 'odometer-currency'); entry.status = el('div', 'odometer-status');
          entry.chips=el('div','odometer-chips');
          entry.content.append(entry.title, entry.number, entry.currency,entry.chips, entry.status);
        } else if (layer.type === 'media') {
          if (layer.url) entry.content.append(mediaNode(layer.mediaType, layer.url, msg => this.error(msg)));
        } else { entry.text = el('div', layer.type === 'ticker' ? 'ticker-content' : 'text-content'); entry.content.append(entry.text); }
      }
      if (layer.type === 'text' || layer.type === 'ticker') entry.text.textContent = layer.text;
      const key = bindingKey(layer.binding);
      if (key !== entry.binding) { entry.binding = key; entry.amount = null; entry.number?.replaceChildren('—'); }
      if (precisionChanged) entry.amount = null;
    });
    this.updateValues();
  }
  select(id) { for (const [key, entry] of this.nodes) entry.node.classList.toggle('selected', key === id); }
  pointer(e, id, resize) {
    if (e.button !== 0) return;
    e.stopPropagation(); this.onSelect?.(id);
    const layer = this.screen.layers.find(x => x.id === id);
    if (layer.locked) return;
    e.preventDefault();
    const rect = this.host.getBoundingClientRect(); const scale = rect.width / this.screen.width;
    const origin = { x: layer.x, y: layer.y, width: layer.width, height: layer.height, px: e.clientX, py: e.clientY };
    const node = this.nodes.get(id).node;
    node.setPointerCapture(e.pointerId);
    const move = ev => {
      const dx = (ev.clientX - origin.px) / scale; const dy = (ev.clientY - origin.py) / scale;
      const snap = n => ev.altKey ? Math.round(n) : Math.round(n / 8) * 8;
      const values = resize ? { width: Math.max(1, snap(origin.width + dx)), height: Math.max(1, snap(origin.height + dy)) }
        : { x: snap(origin.x + dx), y: snap(origin.y + dy) };
      this.onDrag?.(id, values, false);
    };
    const up = () => { node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up); this.onDrag?.(id, {}, true); };
    node.addEventListener('pointermove', move); node.addEventListener('pointerup', up); node.addEventListener('pointercancel', up);
  }
  setFeeds(feeds, online = true) {
    this.feeds = feeds; this.online = online;
    if(Number.isFinite(feeds.now)&&online)this.serverOffset=feeds.now-Date.now();
    this.records = new Map(feeds.sources.flatMap(s => s.records).map(row => [row.key, row]));
    const needed=new Set([...this.nodes.values()].map(e=>e.binding));
    for(const key of this.cached.keys())if(!needed.has(key))this.cached.delete(key);
    for (const row of this.records.values()) if (needed.has(row.key)&&row.lastGood != null) {
      const previous = this.cached.get(row.key);
      this.cached.set(row.key, {...row, lastNonZero: row.lastNonZero ?? previous?.lastNonZero});
    }
    this.updateValues();
    const relevant = new Set(this.screen?.layers.filter(x => !x.hidden && x.type === 'odometer').map(x => bindingKey(x.binding)));
    for (const win of feeds.wins ?? []) {
      if (online && this.winBaseline && this.screen?.winner.enabled && relevant.has(bindingKey(win)) && !this.seenWins.has(win.id) && this.clockNow()>=win.at && this.clockNow() - win.at < 30000) this.showWin(win);
      this.seenWins.add(win.id);
    }
    if(this.seenWins.size>2000)this.seenWins=new Set([...this.seenWins].slice(-1000));
    this.winBaseline = true;
  }
  updateValues() {
    const decimals = this.screen?.amountDecimals;
    for (const entry of this.nodes.values()) {
      const layer = entry.layer;
      if (layer.type !== 'odometer') continue;
      const source = this.feeds.sources.find(x => x.id === layer.binding?.sourceId && x.namespace === layer.binding.namespace);
      const row = this.records.get(entry.binding);
      const previous = this.cached.get(entry.binding);
      const cached = { lastGood: row?.lastGood ?? previous?.lastGood, lastNonZero: row?.lastNonZero ?? previous?.lastNonZero, name: row?.name ?? previous?.name };
      let problem = !this.online || source?.status === 'offline' ? 'offline' : row?.problem ?? (row ? null : source?.enabled === false ? 'disabled' : 'missing');
      if (!problem && this.clockNow() - row.updatedAt > source.staleMs) problem = 'stale';
      if (!problem && row?.amount === '0' && layer.guardZero) problem = 'zero';
      let value = problem ? null : row?.amount;
      if (problem && layer.fallback === 'last') value = problem === 'zero' ? cached?.lastNonZero : cached?.lastGood;
      entry.title.textContent = layer.title || row?.name || cached?.name || layer.name;
      entry.title.style.color=layer.accent;
      entry.title.style.fontFamily=fonts[layer.titleFont??layer.font][1];
      const b=layer.badges;
      const state=heat(b,row?.amount,problem||source?.status!=='connected');
      entry.moving.dataset.heat=state;entry.moving.style.setProperty('--corner',layer.radius+'px');
      entry.moving.dataset.effect=b?.effect??'';
      const chips=JSON.stringify([b,state]);
      if(entry.chipKey!==chips||entry.chipNode!==entry.chips){
        entry.chipKey=chips;entry.chipNode=entry.chips;
        entry.chips.replaceChildren();
        if(b&&!badgeError(b)){
          if(state)entry.chips.append(el('span','temperature',state));
          for(const k of ['min','max'])if(b[k])entry.chips.append(el('span','limit',k.toUpperCase()+' '+money(minorUnits(b[k]))));
        }
      }
      const innerW=layer.width*(layer.frame?.url?layer.frame.width/100:1);
      const innerH=layer.height*(layer.frame?.url?layer.frame.height/100:1);
      const unit=Math.min(innerH/250,innerW/550);
      entry.content.style.setProperty('--u',unit+'px');
      entry.content.classList.add('is-odometer');
      entry.chips.style.fontSize=Math.min(unit*17,innerW*.84/Math.max(1,entry.chips.textContent.length*.76))+'px';
      entry.currency.textContent = row?.currency || source?.currency || '';
      const demo = source?.adapter === 'demo' || row?.demo;
      entry.status.textContent = `${demo ? 'DEMO · ' : ''}${problem ? (labels[problem] ?? problem) : 'LIVE'}${problem && value != null ? ' · последнее значение' : ''}`;
      entry.status.dataset.state = problem ? 'warning' : demo ? 'demo' : 'live';
      entry.status.style.color=problem||demo?layer.accent:layer.color;
      entry.currency.style.color=layer.color;
      entry.node.dataset.problem = problem ?? '';
      entry.node.dataset.demo = String(Boolean(demo));
      entry.number.style.visibility = problem && layer.fallback === 'hide' ? 'hidden' : '';
      const replacement = problem && layer.fallback === 'replace' ? layer.replacement : null;
      const displayed = replacement ?? money(value, decimals);
      entry.number.setAttribute('aria-label',displayed);
      const available=innerW-unit*64-layer.border*2;
      // Reserve the widest digit through a roll or a decreasing smooth transition.
      const digits=layer.numberAnimation==='smooth'&&entry.amount!=null?Math.max(displayed.length,money(entry.amount,decimals).length):displayed.length;
      const size=Math.min(layer.fontSize,innerH*(entry.chips.childElementCount ? .36 : .46));
      const signature=[available,size,digits,layer.font,!!replacement].join('/');
      if(entry.fitKey!==signature||replacement){
        const ctx=this.measure??=document.createElement('canvas').getContext('2d');
        ctx.font='600 100px '+fonts[layer.font][1];
        const advance=Math.max(...Array.from('0123456789',c=>ctx.measureText(c).width))/100;
        const em=replacement?ctx.measureText(displayed).width/100:digits*Math.max(.6,advance);
        entry.number.style.fontSize=Math.max(1,Math.min(size,available/Math.max(1,em)))+'px';
        entry.fitKey=signature;
      }
      if (replacement !== null || value == null) {
        entry.animation?.cancel(); entry.amount = null; entry.number.textContent = replacement ?? '—';
      } else if (problem) {
        entry.animation?.cancel();entry.amount=value;
        if(entry.number.textContent!==displayed||entry.number.childElementCount)entry.number.textContent=displayed;
      } else if (entry.amount !== value) this.animateValue(entry, value);
    }
  }
  animateValue(entry, value) {
    const previous = entry.amount;
    entry.amount = value; entry.animation?.cancel();
    const layer = entry.layer;
    const decimals = this.screen.amountDecimals;
    const finalText = money(value, decimals);
    if (previous == null || layer.numberAnimation === 'none' || layer.animationMs === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      entry.number.textContent = finalText; return;
    }
    if (layer.numberAnimation === 'roll') {
      const oldText = money(previous, decimals).padStart(finalText.length, ' ');
      entry.number.setAttribute('aria-label', finalText);
      entry.number.replaceChildren(...[...finalText].map((char, index) => {
        if (!/\d/.test(char) || char === oldText[index]) return document.createTextNode(char);
        const reel = el('span', 'digit-reel'); const strip = el('span', 'digit-strip');
        const old = el('span', '', oldText[index] ?? char); old.setAttribute('aria-hidden','true');
        strip.append(old, el('span', '', char)); reel.append(strip);
        strip.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-50%)' }], { duration: layer.animationMs, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'forwards' });
        return reel;
      }));
    } else {
      const start = performance.now(); let cancelled = false;
      entry.animation = { cancel: () => { cancelled = true; } };
      const step = now => {
        if (cancelled) return;
        const t = Math.min(1, (now - start) / layer.animationMs);
        const n = BigInt(previous)+(BigInt(value)-BigInt(previous))*BigInt(Math.round((1-(1-t)**3)*1e6))/1000000n;
        entry.number.textContent = t === 1 ? finalText : money(n.toString(), decimals);
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }
  tick(seconds) {
    if (!this.lastFreshness || performance.now() - this.lastFreshness > 1000) { this.lastFreshness=performance.now(); this.updateValues(); }
    const now=this.clockNow(),adTick=`${Math.floor(now/250)}:${Math.floor(seconds*4)}`;
    if(this.adLastTick!==adTick){this.adLastTick=adTick;this.updateAd(seconds,now);}
    if(seconds<(this.lastSeconds??0)){this.motionOffset=0;this.frozenMotion=null;}
    const pause=this.activeAd?.pauseMotion;
    if(pause&&this.frozenMotion==null)this.frozenMotion=seconds-(this.motionOffset??0);
    if(!pause&&this.frozenMotion!=null){this.motionOffset=seconds-this.frozenMotion;this.frozenMotion=null;}
    const motionSeconds=this.frozenMotion??(seconds-(this.motionOffset??0));this.lastSeconds=seconds;
    for (const entry of this.nodes.values()) {
      const { layer, moving } = entry; const m = layer.motion;
      const p=motionAt(m,motionSeconds);
      moving.style.opacity=p.opacity;
      moving.style.transform=`translate(${p.x}px,${p.y}px) rotate(${p.rotation}deg) scale(${p.scale})`;
      if (layer.type === 'clock'&&entry.clockMinute!==Math.floor(now/60000)){entry.clockMinute=Math.floor(now/60000);entry.text.textContent = new Date(now).toLocaleTimeString('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' });}
    }
  }
  clockNow(){return Date.now()+(this.serverOffset??0);}
  previewAd(item){this.adPreview={item,until:performance.now()+item.duration*1000};this.adLastTick=null;}
  updateAd(seconds,now){
    let active=this.adPreview&&performance.now()<this.adPreview.until?{item:this.adPreview.item,occurrence:'preview',elapsed:0}:scheduledAd(this.screen?.ads,now);
    const legacy=this.screen?.ads;
    if(!active&&!legacy?.items?.length&&legacy?.enabled&&legacy.url&&seconds>=legacy.every&&seconds%legacy.every<legacy.duration)active={item:{...legacy,id:'legacy',fit:'contain'},occurrence:`legacy:${Math.floor(seconds/legacy.every)}`,elapsed:seconds%legacy.every};
    if(!active){this.finishAd();return;}
    const signature=JSON.stringify([active.occurrence,active.item]);
    if(this.activeAdSignature===signature)return;
    this.finishAd();this.activeAdSignature=signature;this.activeAd=active.item;
    const item=active.item,e=mediaNode(item.mediaType,item.url,msg=>this.error(msg));e.style.objectFit=item.fit??'contain';
    if(item.mediaType==='video')e.addEventListener('loadedmetadata',()=>{if(Number.isFinite(e.duration)&&e.duration>0)e.currentTime=active.elapsed%e.duration;});
    this.ad.replaceChildren(e);this.ad.hidden=false;
    const zone=item.zone??{x:0,y:0,width:100,height:100};
    Object.assign(this.ad.style,{left:`${zone.x}%`,top:`${zone.y}%`,width:`${zone.width}%`,height:`${zone.height}%`,right:'auto',bottom:'auto',zIndex:item.keepOdometers?'1':'4'});
    // The ad's z-index covers only its zone; other parts of the canvas stay visible.
    if(item.pauseBackground){this.pausedBackground=[...this.bg.querySelectorAll('video')].filter(v=>!v.paused);this.pausedBackground.forEach(v=>v.pause());}
  }
  finishAd(){
    if(!this.activeAdSignature&&this.ad.hidden)return;
    this.ad.hidden=true;this.ad.replaceChildren();this.activeAd=null;this.activeAdSignature=null;this.layers.style.visibility='';
    for(const video of this.pausedBackground??[])video.play().catch(()=>this.error('Не удалось возобновить видеофон'));
    this.pausedBackground=[];
  }
  showWin(win) {
    this.winner.replaceChildren(el('div', 'win-label', 'JACKPOT WIN'), el('strong', '', win.name),
      el('div', 'win-amount', money(win.amount)), el('div', '', `Терминал ${win.terminal}`));
    this.winner.hidden = false;
    clearTimeout(this.winTimer); this.winTimer = setTimeout(() => { this.winner.hidden = true; }, this.screen.winner.duration * 1000);
  }
}
import {motionAt} from './motion.mjs';
import {scheduledAd} from './schedules.mjs';
