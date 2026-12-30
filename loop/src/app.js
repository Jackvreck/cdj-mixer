'use strict';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const lsG=(k,d)=>{try{const v=localStorage.getItem('cl.'+k);return v==null?d:JSON.parse(v);}catch(e){return d;}};
const lsS=(k,v)=>{try{localStorage.setItem('cl.'+k,JSON.stringify(v));}catch(e){}};
const fT=t=>{t=Math.max(0,t||0);const m=Math.floor(t/60);return m+':'+(t-m*60).toFixed(1).padStart(4,'0');};
const fD=t=>{t=Math.round(t||0);return Math.floor(t/60)+':'+String(t%60).padStart(2,'0');};
const f2=b=>b?b.toFixed(2):'---';
const HC=['#e8343a','#ff8a1c','#f2d01e','#2fd160','#19d3e6','#3b7bff','#a64dff','#ff4fae'];
const N=window.LoopNative||null;               // puente con la app de Android
const VER=document.querySelector('meta[name="loop-version"]').content;
let tsT;function toast(m){const t=$('#ts');t.textContent=m;t.classList.add('show');clearTimeout(tsT);tsT=setTimeout(()=>t.classList.remove('show'),2600);}
function prog(m){$('#pg').classList.toggle('show',!!m);if(m)$('#pg span').textContent=m;}

/* ============ estado ============ */
let T=null;                                     // tema cargado
const cfg=Object.assign({mt:true,fix:false,fixBpm:0,lat:null,snap:false,mode:'bpm'},lsG('cfg',{}));
const saveCfg=()=>lsS('cfg',cfg);
const S={mode:cfg.mode,n:4,loop:null,sel:{s:0,e:null},rep:true,free:0,tgt:0,playing:false,bend:0,zoom:6,start:0};
let ctx=null,node=null,ready=null,last={p:0,t:0},rate=1;

/* ============ audio ============ */
function audio(){
  if(ctx){if(ctx.state!=='running')ctx.resume().catch(()=>{});return ready;}
  try{if(navigator.audioSession)navigator.audioSession.type='playback';}catch(e){}
  ctx=new(window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});
  const src=$('#wk').textContent;
  ready=ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src],{type:'application/javascript'}))).then(()=>{
    node=new AudioWorkletNode(ctx,'loop-player',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});node.connect(ctx.destination);
    node.port.onmessage=e=>{const m=e.data;if(!S.playing)return;if(m.on)last={p:m.p,t:m.t};else if(m.end){S.playing=false;last={p:homePos()*ctx.sampleRate,t:0};paint();}};
    send({cmd:'mt',on:cfg.mt});});
  ctx.resume().catch(()=>{});return ready;}
const send=m=>{if(node)node.port.postMessage(m);};
const SR=()=>ctx?ctx.sampleRate:48000;
const autoLat=()=>ctx?Math.min(.6,(ctx.outputLatency||0)+(ctx.baseLatency||0)):0;
const lat=()=>cfg.lat==null?autoLat():cfg.lat/1000;
/* tramo que repite o suena una vez: {mode,s,e} */
function region(){if(!T)return{mode:0,s:0,e:0};
  if(S.mode==='bpm')return S.loop?{mode:1,s:S.loop.s,e:S.loop.e}:{mode:0,s:0,e:T.dur};
  if(S.sel.e!=null)return{mode:S.rep?1:2,s:S.sel.s,e:S.sel.e};
  return{mode:S.rep?1:0,s:0,e:T.dur};}
function pushLoop(d){const r=region();send({cmd:'loop',mode:r.mode,s:r.s*SR(),e:r.e*SR(),d:d?d*SR():0});}
function posAt(off){if(!T)return 0;let p=last.p/SR();if(!S.playing)return p;p+=(ctx.currentTime-last.t-(off||0))*rate;const r=region();
  if(r.mode===1){const n=r.e-r.s;if(p>=r.e)p=r.s+((p-r.s)%n);else if(off&&p<r.s&&last.p/SR()>=r.s-.001)p+=n;}return clamp(p,0,T.dur);}
const pos=()=>posAt(0);
function setPos(t){t=clamp(t,0,T.dur-.01);last={p:t*SR(),t:ctx?ctx.currentTime:0};if(S.playing)send({cmd:'play',pos:last.p});}
const homePos=()=>{const r=region();return r.mode&&!(S.mode==='libre'&&S.sel.e==null)?r.s:S.start;};
async function play(from){if(!T){openLib();return;}await audio();const t=from==null?homePos():from;S.start=S.mode==='bpm'&&!S.loop?t:homePos();applyRate();pushLoop();
  last={p:t*SR(),t:ctx.currentTime};S.playing=true;send({cmd:'play',pos:last.p});paint();}
function stop(){if(!S.playing)return;const p=pos();S.playing=false;send({cmd:'stop'});const r=region();last={p:(r.mode?homePos():p)*SR(),t:0};if(!r.mode)S.start=p;paint();}
/* vuelve al 1 justo en el toque, adelantando lo que tarda el Bluetooth para que lo que se oye caiga con los CDJ */
function onOne(){if(!T){openLib();return;}const r=region();let s=homePos();if(!r.mode&&T.beats.length)s=barStart(S.playing?pos():s);
  let t=s+lat()*rateNow();if(r.mode===1){const n=r.e-r.s;t=r.s+((t-r.s)%n);}S.start=s;play(t).then(()=>{S.start=s;});}

/* ============ BPM ============ */
function srcBpm(){if(!T)return 0;if(S.mode==='libre')return S.free||T.bpm;const t=S.loop?S.loop.s:pos();return bpmAt(t)||T.bpm;}
/* 75 y 150 son el mismo pulso: se elige la octava más cercana */
function octave(){const o=srcBpm();if(!o||!S.tgt)return 0;return Math.round(Math.log2(S.tgt/o));}
function rateNow(){const o=srcBpm();if(!o||!S.tgt)return 1;return clamp(S.tgt/(o*Math.pow(2,octave())),.4,2.5);}
function applyRate(){const r=rateNow()*(1+S.bend);if(S.playing&&ctx)last={p:pos()*SR(),t:ctx.currentTime};rate=r;send({cmd:'rate',rate:r});}
function setTgt(b){b=clamp(Math.round(b*100)/100,30,300);S.tgt=b;if(cfg.fix){cfg.fixBpm=b;saveCfg();}applyRate();paint();}
function tapper(cb){let a=[];return()=>{const n=performance.now();if(a.length&&n-a[a.length-1]>2000)a=[];a.push(n);if(a.length>17)a.shift();
  if(a.length>=4){const x=a.length,mi=(x-1)/2,mt=a.reduce((p,c)=>p+c,0)/x;let u=0,v=0;a.forEach((t,i)=>{u+=(i-mi)*(t-mt);v+=(i-mi)*(i-mi);});cb(Math.round(60000/(u/v)*10)/10);}else toast(`Sigue marcando el pulso (${a.length} de 4)`);};}

/* ============ grilla ============ */
function bi(t){const b=T.beats;if(!b.length||t<b[0]-1e-4)return -1;let lo=0,hi=b.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(b[m]<=t+1e-4)lo=m;else hi=m-1;}return lo;}
function bl(t){const b=T.beats;if(b.length<2)return 60/(T.bpm||120);const i=clamp(bi(t),0,b.length-2);return b[i+1]-b[i];}
const bpmAt=t=>T&&T.beats.length>1?Math.round(6000/bl(t))/100:0;
const barOf=i=>mod(i+T.barOff,4);
function near(t){const b=T.beats;if(!b.length)return t;const i=bi(t);if(i<0)return b[0];return i+1<b.length&&b[i+1]-t<t-b[i]?b[i+1]:b[i];}
function barStart(t){const b=T.beats;if(!b.length)return t;let i=Math.max(0,bi(t));let r=i;while(r>0&&barOf(r)!==0)r--;if(barOf(r)!==0)return b[i];const nx=r+4;return nx<b.length&&b[nx]-t<.5*bl(t)?b[nx]:b[r];}
function span(s,n){const b=T.beats,i=bi(s);if(n>=1&&Number.isInteger(n)&&i>=0&&Math.abs(b[i]-s)<.002&&i+n<b.length)return b[i+n]-b[i];return n*bl(s);}
const frac=t=>{const i=bi(t);return i<0?0:clamp((t-T.beats[i])/bl(t),0,.9999);};

/* ============ loops ============ */
function setLoop(s,n,keepPhase){let e=s+span(s,n);if(e>T.dur-.005){toast('El tema termina antes: usa un loop más corto o empieza antes');return false;}
  const p=S.playing?pos():0;let d=0;if(S.playing&&keepPhase){const old=S.loop;const rel=old&&p>=old.s?(p-old.s)%(e-s):frac(p)*bl(s);d=s+rel-p;}
  S.n=n;S.loop={s,e,n};S.start=s;pushLoop(d);if(S.playing)last={p:(p+d)*SR(),t:ctx.currentTime};else last={p:s*SR(),t:0};applyRate();paint();return true;}
function tapSize(n){if(!T)return openLib();if(S.loop&&S.loop.n===n)return clearLoop();
  if(S.loop)return setLoop(S.loop.s,n,false);const p=pos(),c=!S.playing&&T.cues.find(c=>Math.abs(c.t-p)<.005);setLoop(c?c.t:n>=4?barStart(p):n>=1?T.beats[Math.max(0,bi(p))]??p:near(p),n,false);}
function clearLoop(){if(!S.loop)return;const p=pos();S.loop=null;if(S.playing)last={p:p*SR(),t:ctx.currentTime};pushLoop();applyRate();paint();}
function moveLoop(dir){if(!T)return;if(!S.loop){const p=pos(),t=near(p)+dir*4*bl(p);setPos(t);if(!S.playing)S.start=clamp(t,0,T.dur);paint();return;}
  const L=S.loop,k=Math.max(1,L.n);let s=L.s+dir*span(L.s,k);if(s<-.001){toast('Ya estás al inicio del tema');return;}s=Math.max(0,s);if(T.beats.length&&L.n>=1)s=near(s);setLoop(s,L.n,true);}
function jumpCue(c){if(c.e){const n=Math.round((c.e-c.t)/bl(c.t)*1000)/1000;const p=S.playing?pos():0;S.loop={s:c.t,e:c.e,n};S.start=c.t;const d=S.playing?c.t+frac(p)*Math.min(bl(c.t),c.e-c.t)-p:0;pushLoop(d);last={p:(S.playing?p+d:c.t)*SR(),t:ctx?ctx.currentTime:0};applyRate();paint();return;}
  if(S.loop){setLoop(c.t,S.loop.n,true);return;}
  if(S.playing){setPos(c.t+frac(pos())*bl(c.t));}else setPos(c.t);S.start=c.t;paint();}
/* modo libre */
const snap=t=>cfg.snap&&T.beats.length?near(t):t;
function selChanged(){const p=S.playing?pos():0;if(S.playing)last={p:p*SR(),t:ctx.currentTime};pushLoop();if(!S.playing)last={p:(S.sel.e!=null?S.sel.s:p||last.p/SR())*SR(),t:0};S.start=S.sel.e!=null?S.sel.s:S.start;paint();}
function setIn(t){t=clamp(snap(t),0,T.dur-.05);if(S.sel.e!=null&&t>S.sel.e-.02)S.sel.e=null;S.sel.s=t;if(S.sel.e==null)S.inSet=true;selChanged();}
function setOut(t){t=clamp(snap(t),0,T.dur-.005);if(t<S.sel.s+.02){toast('El final tiene que ir después del inicio');return;}S.sel.e=t;selChanged();}
function freeBeats(n){if(!T)return openLib();const b=srcBpm();if(!b){toast('Primero escribe el BPM del tema');return;}const s=S.sel.e!=null||S.inSet?S.sel.s:snap(pos()),e=s+n*60/b;if(e>T.dur-.005){toast('El tema termina antes: usa menos pulsos');return;}
  S.sel={s,e};S.rep=true;S.fn=n;selChanged();applyRate();}
function setMode(m){if(m==='grid')return setEdit(true);S.edit=false;if(m===S.mode)return paint();const p=pos();
  if(T){if(m==='libre'&&S.loop){S.sel={s:S.loop.s,e:S.loop.e};S.rep=true;}
    if(m==='bpm')S.loop=null;}
  S.mode=m;cfg.mode=m;saveCfg();if(T){last={p:p*SR(),t:ctx?ctx.currentTime:0};pushLoop();applyRate();}paint();}

/* ============ correcciones de grilla ============ */
const an=(k,v)=>{const o=lsG('t.'+k,{});if(v){Object.assign(o,v);lsS('t.'+k,o);}return o;};
const varios=()=>T.from==='rb'&&!T.edited&&new Set(T.it.rb&&T.it.rb.tempos.map(t=>t.bpm)).size>1;
/* bpm nuevo con las líneas ancladas en "down" (el 1): lo que ya cuadraba ahí no se mueve */
function gridManual(bpm,down){bpm=clamp(Math.round(bpm*1000)/1000,30,300);if(varios())toast('Este tema tenía varios BPM en rekordbox: ahora queda con uno solo');
  const old=srcBpm(),per=60/bpm;let f=down-Math.floor(down/per+1e-6)*per;if(f<0)f=0;const g=gridFromCache({bpm,first:f,barOff:0},T.dur),di=Math.round((down-f)/per);
  if(Math.abs(bpm-T.bpm)>.0005&&S.free){S.free=0;an(T.key,{free:null});}
  T.beats=g.beats;T.barOff=mod(-di,4);T.bpm=bpm;T.edited=true;T.anchor=down;an(T.key,{ed:{bpm,first:f,barOff:T.barOff,a:down}});gridDone(old);}
/* conserva el loop (sobre la grilla nueva) y el BPM de los CDJ si ya lo habías puesto */
function gridDone(old){const L=S.loop;if(L){const s=near(L.s),e=s+span(s,L.n);S.loop=L.n>=1&&e<T.dur-.005?{s,e,n:L.n}:null;if(S.loop)S.start=s;pushLoop();}
  if(!cfg.fix&&(!S.tgt||Math.abs(S.tgt-old)<.006))S.tgt=srcBpm();applyRate();paint();}
const anchor=()=>T.anchor!=null?T.anchor:firstDown();
const heard=()=>posAt(S.playing?lat():0);
function gridReset(){const old=srcBpm(),g=T.g0;an(T.key,{ed:null});T.beats=g.beats;T.barOff=g.barOff;T.bpm=Math.round(g.bpm*100)/100;T.edited=false;T.anchor=null;gridDone(old);toast(T.from==='rb'?'Volvió el grid de rekordbox':'Volvió el BPM analizado');}
function setEdit(v){if(v&&!T)return openLib();S.edit=v;if(v&&S.zoom>6)S.zoom=5;paint();}
const firstDown=()=>{for(let i=0;i<Math.min(4,T.beats.length);i++)if(barOf(i)===0)return T.beats[i];return T.beats[0]||0;};
/* golpe más cercano (±60 ms) para que "el 1 es aquí" caiga en el bombo */
function kick(t){const a=T.an,j0=Math.round((t-.06)*a.rate),j1=Math.round((t+.06)*a.rate);let b=0,bj=Math.round(t*a.rate);for(let j=Math.max(1,j0);j<=j1&&j<a.m;j++){const v=Math.max(0,a.rawLo[j]-a.rawLo[j-1])+.5*Math.max(0,a.rawMi[j]-a.rawMi[j-1]);if(v>b){b=v;bj=j;}}return bj/a.rate;}

/* ============ cargar tema ============ */
function aiff(ab){const d=new DataView(ab),id=o=>String.fromCharCode(d.getUint8(o),d.getUint8(o+1),d.getUint8(o+2),d.getUint8(o+3));if(id(0)!=='FORM')return null;const ty=id(8);if(ty!=='AIFF'&&ty!=='AIFC')return null;
  let o=12,ch=2,n=0,bits=16,sr=44100,cp='NONE',so=0;while(o+8<=d.byteLength){const k=id(o),z=d.getUint32(o+4);if(k==='COMM'){ch=d.getInt16(o+8);n=d.getUint32(o+10);bits=d.getInt16(o+14);const ex=d.getUint16(o+16)&32767,hi=d.getUint32(o+18);sr=hi*Math.pow(2,ex-16383-31);if(ty==='AIFC')cp=id(o+26);}else if(k==='SSND')so=o+16+d.getUint32(o+8);o+=8+z+(z&1);}
  if(!so||!/NONE|sowt|twos|in24/.test(cp))throw new Error('este tipo de AIFF no se puede abrir');const by=Math.ceil(bits/8),le=cp==='sowt';n=Math.min(n,Math.floor((ab.byteLength-so)/(by*ch)));
  const oc=new OfflineAudioContext(ch,1,sr),b=oc.createBuffer(ch,n,sr);for(let c=0;c<ch;c++){const x=b.getChannelData(c);for(let i=0,p=so+c*by;i<n;i++,p+=by*ch)x[i]=by===2?d.getInt16(p,le)/32768:by===3?(le?(d.getInt8(p+2)<<16|d.getUint16(p,true)):(d.getInt8(p)<<16|d.getUint16(p+1)))/8388608:by===4?d.getInt32(p,le)/2147483648:d.getInt8(p)/128;}
  return b;}
async function decode(ab){const a=aiff(ab);if(a){if(a.sampleRate===ctx.sampleRate)return a;const oc=new OfflineAudioContext(a.numberOfChannels,Math.ceil(a.duration*ctx.sampleRate),ctx.sampleRate),s=oc.createBufferSource();s.buffer=a;s.connect(oc.destination);s.start();return oc.startRendering();}
  try{return await ctx.decodeAudioData(ab);}catch(e){throw new Error('este formato no se puede abrir en el celular');}}
let loading=false;
async function load(it,then){if(loading)return;loading=true;closeLib();closeSheet();const nm=it.title||it.name;
  try{prog('Abriendo '+nm);await audio();if(S.playing)stop();await sleep(30);
    let ab;if(it.file)ab=await it.file.arrayBuffer();else{const r=await fetch(it.url);if(!r.ok)throw new Error('el archivo ya no está en el celular');ab=await r.arrayBuffer();}
    prog('Leyendo el audio de '+nm);const buf=await decode(ab);ab=null;await sleep(20);prog('Preparando la onda y el BPM');await sleep(30);
    const A=analyze(buf),rb=it.rb,c=an(it.key);let g,from;
    if(rb&&rb.tempos.length){g=gridFromTempos(rb.tempos,buf.duration);from='rb';}
    else{from='an';if(c.bpm&&c.first!=null)g=gridFromCache(c,buf.duration);else{g=detectGrid(A,buf.duration);an(it.key,{bpm:g.bpm,first:g.beats[0]||0,barOff:g.barOff});}}
    if(!g.beats.length)g.bpm=0;
    let key=rb&&rb.key||c.key;if(!key){key=detectKeySafe(buf);an(it.key,{key});}
    const L=buf.getChannelData(0).slice(),R=buf.numberOfChannels>1?buf.getChannelData(1).slice():L,M=new Float32Array(Math.ceil(L.length/4));for(let k=0,i=0;k<M.length;k++,i+=4)M[k]=L[i]+R[i];
    const tr=[L.buffer,M.buffer];if(R!==L)tr.push(R.buffer);send({cmd:'buf',L,R,M});
    T={it,key:it.key,name:it.name,title:nm,artist:it.artist||'',tone:key,dur:buf.duration,an:A,beats:g.beats,barOff:g.barOff,bpm:Math.round(g.bpm*100)/100,g0:g,from,cues:[]};
    if(rb){const ab2=rb.marks.slice().sort((a,b)=>(a.num<0)-(b.num<0)||(a.num<0?a.t-b.t:a.num-b.num));let m=0;for(const k of ab2)T.cues.push({l:k.num>=0?'ABCDEFGH'[k.num]||'?':'M'+(++m),t:k.t,e:k.type===4&&k.e>k.t?k.e:null,c:k.rgb||(k.num>=0?HC[k.num%8]:'#e8343a'),n:k.name});}
    if(c.ed){const g2=gridFromCache(c.ed,buf.duration);T.beats=g2.beats;T.barOff=g2.barOff;T.bpm=c.ed.bpm;T.edited=true;T.anchor=c.ed.a;}
    S.loop=null;S.sel={s:0,e:null};S.inSet=false;S.fn=0;S.free=c.free||0;S.bend=0;S.edit=false;
    const st=T.cues.length?T.cues[0].t:T.beats.length?firstDown():0;S.start=st;last={p:st*SR(),t:0};
    S.tgt=cfg.fix&&cfg.fixBpm?cfg.fixBpm:srcBpm();ovImg=null;pushLoop();applyRate();paint();if(then)then();
    if(!T.beats.length)toast('No encontré el pulso: ponlo en BPM Y GRID o usa LIBRE');
  }catch(e){toast('No se pudo cargar: '+(e&&e.message||e));}finally{prog();loading=false;}}
function detectKeySafe(b){try{return detectKey(b);}catch(e){return'';}}

/* ============ loops guardados ============ */
let loops=lsG('loops',[]);const saveLoops=()=>lsS('loops',loops);
function saveLoop(){const r=region();if(!T||!r.mode||(S.mode==='libre'&&S.sel.e==null)){toast('Primero arma un loop');return;}
  if(loops.some(l=>l.key===T.key&&Math.abs(l.s-r.s)<.005&&Math.abs(l.e-r.e)<.005)){toast('Ese loop ya está guardado');return;}
  loops.unshift({id:Date.now().toString(36),key:T.key,name:T.name,title:T.title,artist:T.artist,s:r.s,e:r.e,n:S.mode==='bpm'?S.loop.n:0,bpm:srcBpm(),mode:S.mode});saveLoops();toast('Loop guardado');paint();}
function useLoop(l){if(l.mode==='libre'){if(S.mode!=='libre'){S.mode='libre';cfg.mode='libre';}S.free=l.bpm;S.sel={s:l.s,e:l.e};S.rep=true;}else{S.mode='bpm';cfg.mode='bpm';S.loop={s:l.s,e:l.e,n:l.n};S.n=l.n;}
  saveCfg();S.start=l.s;if(!cfg.fix&&!S.playing)S.tgt=srcBpm();applyRate();pushLoop();setPos(l.s);paint();}
const loopLen=l=>l.n?(l.n>=1?l.n+(l.n===1?' beat':' beats'):'1/'+Math.round(1/l.n)+' beat'):(l.e-l.s).toFixed(2)+' s';

/* ============ hojas ============ */
let shCb=null;function sheet(title,html,cb){const s=$('#sh');s.firstElementChild.innerHTML=`<h3>${esc(title)}</h3>${html}`;shCb=cb;s.classList.add('show');}
function closeSheet(){$('#sh').classList.remove('show');const c=shCb;shCb=null;return c;}
$('#sh').addEventListener('click',async e=>{const b=e.target.closest('[data-a]');if(!b){if(e.target===$('#sh')){const c=closeSheet();if(c)c('close');}return;}const c=shCb;if(!c)return;const keep=await c(b.dataset.a,b);if(!keep&&shCb===c)closeSheet();});
function keypad(title,v){return new Promise(res=>{let t='',done=false;const show=()=>{$('#sh .kv').textContent=t||f2(v).replace('---','');$('#sh .kv').style.color=t?'#fff':'#777';};
  sheet(title,`<div class="kv"></div><div class="kp">${[1,2,3,4,5,6,7,8,9,'.',0,'⌫'].map(k=>`<button class="b" data-a="k${k}">${k}</button>`).join('')}</div><div class="r"><button class="b" data-a="no">Cancelar</button><button class="b on" data-a="ok">Aceptar</button></div>`,a=>{
    if(a[0]==='k'&&a!=='ok'){const k=a.slice(1);if(k==='⌫')t=t.slice(0,-1);else if(k==='.'){if(!t.includes('.'))t=(t||'0')+'.';}else if(t.replace(/\..*/,'').length<3||t.includes('.')){if(!/\.\d\d$/.test(t))t+=k;}show();return true;}
    if(done)return;done=true;if(a==='ok'){const x=parseFloat(t);if(t&&!(x>=30&&x<=300)){toast('Escribe un BPM entre 30 y 300');done=false;return true;}closeSheet();res(t?x:v||null);return;}closeSheet();res(null);});show();});}
function settings(){const L=()=>cfg.lat==null?`Automático (${Math.round(autoLat()*1000)} ms)`:cfg.lat+' ms';
  sheet('Ajustes',`<div class="sr"><div><b>Retraso del audio</b><span id="lv">${L()}</span>. Lo usa EN EL 1. Si el loop entra tarde, súbelo; si entra antes, bájalo.</div></div>
  <div class="r"><button class="b" data-a="l-">−10 ms</button><button class="b" data-a="la">AUTOMÁTICO</button><button class="b" data-a="l+">+10 ms</button></div>
  <div class="sr"><div><b>Imán en modo LIBRE</b>Inicio y final se pegan al beat más cercano</div><button class="b bl ${cfg.snap?'on':''}" data-a="sn">${cfg.snap?'SÍ':'NO'}</button></div>
  <div class="sr"><div><b>Rekordbox</b>${esc(rbInfo())}</div></div>
  <div class="r">${N?'<button class="b" data-a="dir">Elegir carpeta</button>':''}<button class="b" data-a="xml">Elegir XML</button></div>
  <div class="sr"><div>CDJ Loop · versión ${esc(VER)}</div></div><button class="b on" data-a="ok">Listo</button>`,(a,b)=>{
    if(a[0]==='l'){if(a==='la')cfg.lat=null;else cfg.lat=clamp((cfg.lat??Math.round(autoLat()*100)*10)+(a==='l+'?10:-10),0,800);saveCfg();$('#lv').textContent=L();return true;}
    if(a==='sn'){cfg.snap=!cfg.snap;saveCfg();b.textContent=cfg.snap?'SÍ':'NO';b.classList.toggle('on',cfg.snap);return true;}
    if(a==='dir')N.pickFolder();if(a==='xml')pickXml();});}

/* ============ biblioteca ============ */
const lib={items:[],byKey:new Map(),byLoose:new Map(),rb:null,rbName:'',perm:!N,tree:null,busy:false};
const br={tab:lsG('tab','rb'),stack:{rb:[],cel:[],loops:[]},scroll:{}};
const rbInfo=()=>lib.rb?`${lib.rb.list.length} temas y ${lib.rb.playlists.length} playlists de ${lib.rbName}`:'Todavía no hay un XML cargado';
function addItems(a){for(const x of a){const key=normKey(x.name),old=lib.byKey.get(key);if(old){if(x.pri&&!old.pri)Object.assign(old,x,{key,title:old.title||x.title,artist:old.artist||x.artist});continue;}
    x.key=key;lib.items.push(x);lib.byKey.set(key,x);const l=looseKey(x.name);if(!lib.byLoose.has(l))lib.byLoose.set(l,x);}match();}
function metaName(n){const b=n.replace(/\.[a-z0-9]{2,5}$/i,''),m=b.split(' - ');return m.length>1?[m[0].trim(),m.slice(1).join(' - ').trim()]:['',b];}
function match(){for(const x of lib.items){x.rb=null;if(!x.title){const m=metaName(x.name);x.artist=x.artist||m[0];x.title=m[1];}}
  if(lib.rb)for(const r of lib.rb.list){const x=lib.byKey.get(normKey(r.base))||lib.byLoose.get(looseKey(r.base));r.it=x||null;if(x&&!x.rb){x.rb=r;x.title=r.title;x.artist=r.artist||x.artist;}}}
function setXml(text,name){const r=parseRB(text);lib.rb=r;lib.rbName=name;br.stack.rb=[];match();
  if(T){const x=lib.byKey.get(T.key);if(x)T.it=x;}}
const FM=['mp3','wav','flac','m4a','aac','ogg','opus','aif','aiff'];const isAu=n=>FM.includes((n.split('.').pop()||'').toLowerCase());
async function refresh(){if(!N){render();return;}lib.busy=true;render();
  try{const st=await(await fetch('/native/status')).json();lib.perm=st.perm;lib.tree=st.tree;lib.items=[];lib.byKey=new Map();lib.byLoose=new Map();
    if(st.src){const r=await fetch('/native/rb');if(r.ok){try{setXml(await r.text(),decodeURIComponent(r.headers.get('X-Name')||'rekordbox.xml'));}catch(e){toast(e.message);}}
      else if(st.tree)toast('En esa carpeta no hay un XML de rekordbox');}
    if(st.tree){const a=await(await fetch('/native/tree')).json();addItems(a.filter(x=>isAu(x.name)).map(x=>({name:x.name,size:x.size,folder:x.folder,pri:1,url:'/native/audio/t/'+encodeURIComponent(x.id)})));}
    if(st.perm){const a=await(await fetch('/native/list')).json();addItems(a.map(x=>({name:x.name,size:x.size,dur:x.dur,title:x.title&&x.title!=='<unknown>'&&x.title!==x.name.replace(/\.[^.]+$/,'')?x.title:'',artist:x.artist==='<unknown>'?'':x.artist,folder:x.folder,url:'/native/audio/m/'+x.id})));}
  }catch(e){toast('No se pudo leer la música: '+e.message);}lib.busy=false;match();render();}
window.nativeEvent=(k,v)=>{if(k==='perm'&&!v)toast('Sin permiso solo se ve la carpeta de rekordbox');refresh();};
window.nativeBack=()=>{if($('#sh').classList.contains('show')){const c=closeSheet();if(c)c('close');return true;}if($('#lib').classList.contains('show')){const s=br.stack[br.tab];if(s.length){s.pop();render();}else closeLib();return true;}if(S.edit){setEdit(false);return true;}return false;};
function pick(acc,cb){const i=document.createElement('input');i.type='file';i.multiple=true;if(acc)i.accept=acc;i.onchange=()=>cb([...i.files]);i.click();}
async function takeFiles(fs){for(const f of fs)if(/\.xml$/i.test(f.name)){try{setXml(await f.text(),f.name);toast(rbInfo());}catch(e){toast(e.message);}}
  addItems(fs.filter(f=>isAu(f.name)).map(f=>({name:f.name,size:f.size,file:f,folder:'Elegidos'})));render();}
function pickXml(){if(N)N.pickXml();else pick('.xml,text/xml',takeFiles);}
function openLib(){$('#lib').classList.add('show');render();}
function closeLib(){$('#lib').classList.remove('show');$('#q').blur();$('#q').value='';}
const IC={f:'<svg viewBox="0 0 24 24"><path d="M3 5h7l2 2.5h9V19H3z"/></svg>',p:'<svg viewBox="0 0 24 24"><path d="M3 5h12v2.2H3zM3 10h12v2.2H3zM3 15h7v2.2H3zM14 14l7 4-7 4z"/></svg>'};
const trk=(x,r)=>({k:'t',x,r,t:(r&&r.title)||x.title||x.name,s:(r&&r.artist)||x&&x.artist||''});
let rows=[];
function build(){const q=$('#q').value.trim(),st=br.stack[br.tab],top=st[st.length-1];let out=[],title='',em='';
  const nq=s=>(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),Q=nq(q).split(/\s+/).filter(Boolean),hit=o=>{const h=nq(o.t+' '+o.s);return Q.every(w=>h.includes(w));};
  if(br.tab==='rb'){
    if(!lib.rb)em='rb';
    else if(q){out=lib.rb.list.map(r=>trk(r.it||{name:r.base},r)).filter(hit);title='Resultados';}
    else if(!top){title='Rekordbox';out=[{k:'g',ic:'p',t:'Todos los temas',c:lib.rb.list.length,g:{name:'Todos los temas',items:lib.rb.list}},...lib.rb.tree.children.map(g=>({k:'g',ic:g.kind==='folder'?'f':'p',t:g.short||g.name,c:(g.children||g.items).length,g}))];}
    else if(top.children){title=top.name;out=top.children.map(g=>({k:'g',ic:g.kind==='folder'?'f':'p',t:g.short||g.name,c:(g.children||g.items).length,g}));}
    else{title=top.short||top.name;out=top.items.map(r=>trk(r.it||{name:r.base},r));if(!out.length)em='Esta playlist está vacía';}}
  else if(br.tab==='cel'){
    if(!lib.items.length||(N&&!lib.perm&&!q&&!top&&!lib.items.length))em='cel';
    else if(q||top&&top.all){title=q?'Resultados':'Todo el audio';out=lib.items.map(x=>trk(x,x.rb)).filter(hit).sort((a,b)=>a.t.localeCompare(b.t));}
    else if(top){title=top.name;out=top.items.map(x=>trk(x,x.rb)).sort((a,b)=>a.t.localeCompare(b.t));}
    else{title='Audio del celular';const m=new Map();for(const x of lib.items){const f=x.folder||'Otros';if(!m.has(f))m.set(f,[]);m.get(f).push(x);}
      out=[{k:'g',ic:'p',t:'Todo el audio',c:lib.items.length,g:{name:'Todo el audio',all:1}},...[...m].sort((a,b)=>a[0].localeCompare(b[0])).map(([n,i])=>({k:'g',ic:'f',t:n,c:i.length,g:{name:n,items:i}}))];}}
  else{title='Mis loops';out=loops.map(l=>({k:'l',l,t:l.title,s:l.artist})).filter(hit);if(!loops.length)em='Aún no guardas loops. Arma uno y toca GUARDAR en la pantalla principal.';}
  if(q&&!out.length&&!em)em='Nada coincide con “'+q+'”';return{out,title,em,back:!!st.length&&!q};}
const RH=60;
function render(){if(!$('#lib').classList.contains('show'))return;document.querySelectorAll('#ltab button').forEach(b=>b.classList.toggle('on',b.dataset.t===br.tab));
  const b=build(),ls=$('#ls');rows=b.out;$('#cr').innerHTML=(b.back?'<button class="b" id="bk" aria-label="Volver">◀</button>':'')+`<b>${esc(b.title)}</b><span>${lib.busy?'Actualizando…':rows.length&&!b.em?rows.length:''}</span>`+(br.tab==='cel'&&N&&!lib.perm&&lib.items.length?'<button class="b" data-e="perm">Ver todo</button>':'')+(br.tab==='cel'&&!N&&lib.items.length?'<button class="b" data-e="files">Agregar</button>':'');
  if(b.em){rows=[];ls.innerHTML=lib.busy?'<div class="em">Leyendo tu música…</div>':empty(b.em);return;}
  ls.innerHTML=`<div style="height:${rows.length*RH}px;position:relative"></div>`;ls.scrollTop=br.scroll[br.tab+br.stack[br.tab].length]||0;win();}
function empty(k){
  if(k==='rb')return`<div class="em"><h3>Conecta tus playlists de rekordbox</h3><div>${N?'Elige la carpeta <b>CDJ Mixer</b> del celular: la que tiene <b>rekordbox_auto.xml</b> y <b>canciones</b>. Solo se hace una vez.':'Elige el XML de rekordbox junto con tus canciones.'}</div><button class="b pri" data-e="${N?'dir':'files'}">${N?'Elegir carpeta CDJ Mixer':'Elegir XML y canciones'}</button>${N?'<button class="b" data-e="xml">Elegir solo el XML</button>':''}</div>`;
  if(k==='cel')return`<div class="em"><h3>${N&&!lib.perm?'Permite ver tu música':'No hay audio todavía'}</h3><div>${N?'La app solo lee los archivos de audio. No los modifica ni los sube a internet.':'Elige los archivos que quieras usar.'}</div><button class="b pri" data-e="${N?'perm':'files'}">${N?'Dar acceso al audio':'Elegir archivos'}</button></div>`;
  return`<div class="em">${esc(k)}</div>`;}
function win(){const ls=$('#ls'),bx=ls.firstElementChild;if(!bx||!rows.length)return;const a=Math.max(0,Math.floor(ls.scrollTop/RH)-4),z=Math.min(rows.length,a+Math.ceil(ls.clientHeight/RH)+9);let h='';
  for(let i=a;i<z;i++){const o=rows[i],y=`style="top:${i*RH}px" data-i="${i}"`;
    if(o.k==='g')h+=`<button class="it" ${y}>${IC[o.ic]}<div class="x"><b>${esc(o.t)}</b></div><div class="y"><span>${o.c}</span></div></button>`;
    else if(o.k==='l')h+=`<div class="it" role="button" ${y}><div class="x"><b>${esc(o.t)}</b><span>${esc(o.s?o.s+' · ':'')}${loopLen(o.l)} desde ${fT(o.l.s)}</span></div><div class="y">${f2(o.l.bpm)}</div><button class="b" data-del="${i}" aria-label="Borrar loop">✕</button></div>`;
    else{const have=o.x.url||o.x.file,c=have?an(o.x.key):{},bp=c.ed?c.ed.bpm:o.r?o.r.bpm:c.bpm;const kk=o.r&&o.r.key||c.key||'';
      h+=`<button class="it ${have?'':'off'} ${T&&T.key===o.x.key?'cur':''}" ${y}><div class="x"><b>${esc(o.t)}</b><span>${have?esc(o.s||o.x.folder||''):'No está en el celular'}</span></div><div class="y">${bp?bp.toFixed(2):'–'}<span>${esc(kk)}${kk?' · ':''}${o.r&&o.r.time||o.x.dur?fD(o.r&&o.r.time||o.x.dur):''}</span></div></button>`;}}
  bx.innerHTML=h;}
$('#ls').addEventListener('scroll',()=>{br.scroll[br.tab+br.stack[br.tab].length]=$('#ls').scrollTop;win();},{passive:true});
function act(e){const k=e&&e.dataset.e;if(k==='perm')N.askPerm();else if(k==='dir')N.pickFolder();else if(k==='xml')pickXml();else if(k==='files')pick('',takeFiles);}
$('#ls').addEventListener('click',e=>{const a=e.target.closest('[data-e]');if(a)return act(a);const d=e.target.closest('[data-del]');
  if(d){const l=rows[+d.dataset.del].l;sheet('¿Borrar este loop?',`<p>${esc(l.title)}, ${loopLen(l)} desde ${fT(l.s)}</p><div class="r"><button class="b" data-a="no">Cancelar</button><button class="b on" data-a="si">Borrar</button></div>`,x=>{if(x==='si'){loops=loops.filter(y=>y!==l);saveLoops();render();paint();}});return;}
  const r=e.target.closest('.it');if(!r)return;const o=rows[+r.dataset.i];
  if(o.k==='g'){br.stack[br.tab].push(o.g);br.scroll[br.tab+br.stack[br.tab].length]=0;render();return;}
  if(o.k==='l'){const x=lib.byKey.get(o.l.key);if(T&&T.key===o.l.key){closeLib();useLoop(o.l);return;}if(!x){toast('Ese tema ya no está en el celular');return;}load(x,()=>useLoop(o.l));return;}
  if(!(o.x.url||o.x.file)){toast('Ese tema está en tu rekordbox, pero no en el celular');return;}load(o.x);});
$('#cr').addEventListener('click',e=>{if(e.target.closest('#bk')){br.stack[br.tab].pop();render();}else act(e.target.closest('[data-e]'));});
$('#ltab').addEventListener('click',e=>{const t=e.target.dataset.t;if(!t)return;if(t===br.tab)br.stack[t]=[];br.tab=t;$('#q').value='';lsS('tab',t);render();});
$('#q').addEventListener('input',render);$('#libX').onclick=closeLib;

/* ============ controles ============ */
const SZ=[.5,1,2,4,8,16,32],lb=n=>n<1?'1/'+Math.round(1/n):String(n);
$('#sz').innerHTML=SZ.map(n=>`<button class="b" data-n="${n}">${lb(n)}</button>`).join('');
$('#fsz').innerHTML=[1,2,4,8,16,32].map(n=>`<button class="b" data-n="${n}">${n}</button>`).join('');
$('#stp').innerHTML=[-1,-.1,-.01,.01,.1,1].map(n=>`<button class="b" data-n="${n}">${n>0?'+':'−'}${Math.abs(n)}</button>`).join('');
const need=f=>(...a)=>T?f(...a):openLib();
function hold(el,fn){let t=0,i=0;const off=()=>{clearTimeout(t);el.classList.remove('dn');};const go=()=>{fn();i++;t=setTimeout(go,i<2?350:i<14?90:35);};
  el.addEventListener('pointerdown',e=>{e.preventDefault();el.setPointerCapture(e.pointerId);i=0;el.classList.add('dn');go();});for(const k of['pointerup','pointercancel','lostpointercapture'])el.addEventListener(k,off);}
$('#sz').onclick=e=>{const b=e.target.closest('[data-n]');if(b)tapSize(+b.dataset.n);};
$('#fsz').onclick=e=>{const b=e.target.closest('[data-n]');if(b)freeBeats(+b.dataset.n);};
document.querySelectorAll('#stp .b').forEach(b=>hold(b,()=>{if(!T)return openLib();if(!S.tgt)return toast('Escribe primero el BPM');setTgt(S.tgt+(+b.dataset.n));}));
$('#seg').onclick=e=>{if(e.target.dataset.m)setMode(e.target.dataset.m);};
$('#mvL').onclick=need(()=>moveLoop(-1));$('#mvR').onclick=need(()=>moveLoop(1));$('#lpOut').onclick=clearLoop;
$('#src').onclick=$('#inf').onclick=()=>setEdit(true);$('#gOk').onclick=()=>setEdit(false);$('#gX').onclick=need(gridReset);
const noB=()=>{if(T.beats.length)return false;toast('Primero escribe el BPM: toca el número');return true;};
document.querySelectorAll('#pGrid [data-b]').forEach(b=>hold(b,()=>{if(!noB())gridManual(T.bpm+(+b.dataset.b),anchor());}));
document.querySelectorAll('#pGrid [data-s]').forEach(b=>hold(b,()=>{if(!noB())gridManual(T.bpm,Math.max(0,anchor()+(+b.dataset.s)));}));
$('#gH').onclick=()=>{if(!noB())gridManual(T.bpm/2,anchor());};$('#gD').onclick=()=>{if(!noB())gridManual(T.bpm*2,anchor());};
$('#gBL').onclick=()=>{if(!noB()){const p=60/T.bpm,a=anchor()-p;gridManual(T.bpm,a<0?a+4*p:a);}};$('#gBR').onclick=()=>{if(!noB())gridManual(T.bpm,anchor()+60/T.bpm);};
$('#gOne').onclick=()=>{if(!noB())gridManual(T.bpm,kick(heard()));};
$('#gBpm').onclick=need(async()=>{const v=await keypad('BPM del tema',T.bpm);if(v)gridManual(v,T.beats.length?anchor():kick(heard()));});
$('#fIn').onclick=need(()=>setIn(posAt(S.playing?lat():0)));$('#fOut').onclick=need(()=>setOut(posAt(S.playing?lat():0)));
$('#fAll').onclick=need(()=>{const p=pos();S.sel={s:0,e:null};S.inSet=false;S.fn=0;S.start=0;last={p:(S.playing?p:0)*SR(),t:ctx?ctx.currentTime:0};pushLoop();paint();if(!S.playing)play(0);});
$('#fRep').onclick=()=>{const p=T?pos():0;S.rep=!S.rep;if(T){if(S.playing)last={p:p*SR(),t:ctx.currentTime};pushLoop();}paint();};
$('#fBpm').onclick=need(async()=>{const v=await keypad('BPM del tema',srcBpm());if(v)setFree(v);});
function setFree(v){const same=!cfg.fix&&Math.abs(S.tgt-srcBpm())<.005;S.free=v;an(T.key,{free:v});if(same||!S.tgt)S.tgt=v;applyRate();paint();}
/* si suena más rápido o lento, el pulso marcado se lleva al BPM original del tema */
const orig=b=>S.playing?Math.round(b/rate*10)/10:b;
const tapF=tapper(b=>setFree(orig(b))),tapG=tapper(b=>gridManual(orig(b),T.beats.length?anchor():kick(heard()))),tapT=tapper(b=>setTgt(b));
$('#fTap').addEventListener('pointerdown',()=>{if(T)tapF();else openLib();});$('#gTap').addEventListener('pointerdown',()=>{if(T)tapG();});$('#tTap').addEventListener('pointerdown',()=>{if(T)tapT();else openLib();});
$('#fMed').onclick=need(()=>{if(S.sel.e==null){toast('Marca INICIO y FINAL, y aquí calculo el BPM');return;}const len=S.sel.e-S.sel.s;
  sheet('¿Cuántos beats dura tu sección?',`<p>Con eso calculo el BPM exacto. Un compás tiene 4 beats.</p>${[[1,2,4],[8,16,32]].map(r=>`<div class="r">${r.map(n=>`<button class="b" data-a="${n}">${n}<span style="color:#a2a2a2;font-weight:500;margin-left:7px;font-size:14px">${(60*n/len).toFixed(1)}</span></button>`).join('')}</div>`).join('')}`,a=>{const n=+a;if(n){const b=60*n/len;if(b<30||b>300){toast('Eso daría '+b.toFixed(0)+' BPM. Prueba con otra cantidad.');return true;}S.fn=n;setFree(b);}});});
$('#tgt').onclick=need(async()=>{const v=await keypad('BPM que marcan los CDJ',S.tgt);if(v)setTgt(v);});
$('#bOrg').onclick=need(()=>setTgt(srcBpm()));
$('#bFix').onclick=()=>{cfg.fix=!cfg.fix;cfg.fixBpm=S.tgt||cfg.fixBpm;saveCfg();toast(cfg.fix?'Los próximos temas cargarán a este BPM':'Cada tema cargará a su BPM original');paint();};
$('#bMt').onclick=()=>{cfg.mt=!cfg.mt;saveCfg();send({cmd:'mt',on:cfg.mt});toast(cfg.mt?'Cambia la velocidad sin cambiar el tono':'El tono cambia con la velocidad, como un vinilo');paint();};
$('#bLib').onclick=openLib;$('#ti').onclick=openLib;$('#bSet').onclick=settings;
$('#play').addEventListener('pointerdown',e=>{e.preventDefault();S.playing?stop():play();});
$('#one').addEventListener('pointerdown',e=>{e.preventDefault();onOne();});
for(const[id,v]of[['#ndL',-.04],['#ndR',.04]]){const el=$(id);el.addEventListener('pointerdown',e=>{e.preventDefault();el.setPointerCapture(e.pointerId);el.classList.add('dn');S.bend=v;applyRate();});for(const k of['pointerup','pointercancel'])el.addEventListener(k,()=>{el.classList.remove('dn');S.bend=0;applyRate();});}
$('#pads').onclick=e=>{const b=e.target.closest('[data-p]');if(!b)return;const k=b.dataset.p;if(k==='s')return saveLoop();if(k[0]==='l')return useLoop(loops.find(l=>l.id===k.slice(1)));const c=T.cues[+k.slice(1)];if(S.mode==='bpm')jumpCue(c);else{S.sel={s:c.t,e:c.e};S.inSet=true;if(S.playing)setPos(c.t);else last={p:c.t*SR(),t:0};S.start=c.t;pushLoop();paint();}};
document.addEventListener('contextmenu',e=>e.preventDefault());
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ctx&&ctx.state!=='running')ctx.resume().catch(()=>{});});

/* ============ pintar ============ */
function paint(){const r=region();
  $('#t1').textContent=T?T.title:'Sin tema';$('#t2').textContent=T?[T.artist,T.tone,fD(T.dur)].filter(Boolean).join(' · '):'Toca para abrir tu biblioteca';
  document.querySelectorAll('#seg button').forEach(b=>b.classList.toggle('on',b.dataset.m===(S.edit?'grid':S.mode)));$('#pBpm').classList.toggle('hide',!!S.edit||S.mode!=='bpm');$('#pLibre').classList.toggle('hide',!!S.edit||S.mode!=='libre');$('#pGrid').classList.toggle('hide',!S.edit);$('.bp').classList.toggle('hide',!!S.edit);
  if(T&&S.edit){$('#gBpm').textContent=T.beats.length?f2(T.bpm):'---';$('#gInfo').textContent='Lleva la línea blanca al primer golpe del compás y toca EL 1 ES AQUÍ. '+(T.edited?'Corrección guardada.':'Se guarda solo.');$('#gX').disabled=!T.edited;}
  document.querySelectorAll('#sz .b').forEach(b=>b.classList.toggle('on',!!S.loop&&+b.dataset.n===S.loop.n));$('#lpOut').disabled=!S.loop;
  const sel=S.sel.e!=null;$('#fIn').classList.toggle('on',sel||!!S.inSet);$('#fOut').classList.toggle('on',sel);$('#fAll').classList.toggle('on',!!T&&!sel&&!S.inSet);$('#fRep').classList.toggle('on',S.rep);$('#fRep').textContent=S.rep?'REPETIR':'UNA VEZ';
  const o=srcBpm();$('#fBpm').textContent=T?f2(o):'--';
  document.querySelectorAll('#fsz .b').forEach(b=>b.classList.toggle('on',sel&&!!o&&Math.abs((S.sel.e-S.sel.s)*o/60-b.dataset.n)<.01));
  $('#tgtv').textContent=T?f2(S.tgt):'---';$('#obpm').textContent=T?f2(o):'--';const k=octave(),pc=(rateNow()-1)*100;$('#pct').textContent=T&&o?(pc>=0?'+':'−')+Math.abs(pc).toFixed(2)+'%'+(k?(k>0?' · ×'+2**k:' · ÷'+2**-k):''):'';
  $('#bFix').classList.toggle('on',cfg.fix);$('#bMt').classList.toggle('on',cfg.mt);$('#play').classList.toggle('on',S.playing);
  const s=$('#src');s.classList.toggle('hide',!T);if(T){const rb=T.from==='rb'&&!T.edited;s.classList.toggle('rb',rb);s.textContent=rb?'GRID DE REKORDBOX':T.edited?'GRID CORREGIDO':'BPM ANALIZADO';s.setAttribute('aria-label','Corregir BPM y grid');}$('#tm').classList.toggle('hide',!T);
  let h='';if(T){h+='<button class="b" data-p="s" style="--c:#e9e9e9">GUARDAR</button>';for(const l of loops)if(l.key===T.key)h+=`<button class="b" data-p="l${l.id}" style="--c:var(--cue)">↻ ${loopLen(l)}<em>${fT(l.s)}</em></button>`;T.cues.forEach((c,i)=>h+=`<button class="b" data-p="c${i}" style="--c:${esc(c.c)}">${c.l}${c.e?' ↻':''}<em>${esc(c.n||fT(c.t))}</em></button>`);}
  const p=$('#pads');p.classList.toggle('hide',!T||!!S.edit);if(p._h!==h){p._h=h;p.innerHTML=h;}dirty=true;}
let dirty=true,ovImg=null,ovK='';
function fit(cv){const w=cv.clientWidth,h=cv.clientHeight,R=Math.min(3,devicePixelRatio||1),W=Math.round(w*R),H=Math.round(h*R);if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H;}const g=cv.getContext('2d');g.setTransform(R,0,0,R,0,0);return{g,w,h,R};}
const C={lo:'#2b66ff',mi:'#ff8c1a',hi:'#fff'},PH=.35;
function lvl(spp){const L=T.an.levels;let k=0,q=spp*T.an.rate;while(k<L.length-1&&q>=2){q/=2;k++;}return[L[k],T.an.rate/2**k];}
function bars(g,X,t0,t1,bin,mid,amp,bw){const[Lv,lr]=lvl(bin),pl=new Path2D(),pm=new Path2D(),ph=new Path2D(),M=Lv.lo.length;for(let c=Math.floor(t0/bin);c<=t1/bin;c++){const t=c*bin;if(t<0||t>=T.dur)continue;const i0=Math.floor(t*lr),i1=Math.max(i0+1,Math.floor((t+bin)*lr));let a=0,b=0,e=0;for(let i=i0;i<i1&&i<M;i++){if(Lv.lo[i]>a)a=Lv.lo[i];if(Lv.mi[i]>b)b=Lv.mi[i];if(Lv.hi[i]>e)e=Lv.hi[i];}
    const x=X(t);let y=b/255*amp*.95;pm.rect(x,mid-y,bw,2*y);y=a/255*amp;pl.rect(x,mid-y,bw,2*y);y=e/255*amp*.4;ph.rect(x,mid-y,bw,2*y);}
  g.fillStyle=C.mi;g.fill(pm);g.fillStyle=C.lo;g.fill(pl);g.fillStyle=C.hi;g.fill(ph);}
function draw(){requestAnimationFrame(draw);if(document.hidden||$('#lib').classList.contains('show'))return;if(!S.playing&&!dirty)return;dirty=false;
  const z=fit($('#zo')),o=fit($('#ov'));for(const{g,w,h}of[z,o]){g.fillStyle='#000';g.fillRect(0,0,w,h);}
  if(!T){z.g.fillStyle='#8f8f8f';z.g.font='500 17px Barlow,sans-serif';z.g.textAlign='center';z.g.fillText('Elige un tema para armar tu loop',z.w/2,z.h/2+5);return;}
  const p=S.playing?posAt(lat()):pos(),R=region(),act=R.mode&&!(S.mode==='libre'&&S.sel.e==null);
  {const{g,w,h}=z,spp=S.zoom/w,cx=w*PH,X=t=>cx+(t-p)/spp,tL=p-cx*spp,tR=p+(w-cx)*spp;
    if(act){g.fillStyle=R.mode===1?'#7a470a':'#20384f';g.fillRect(X(R.s),0,X(R.e)-X(R.s),h);}
    bars(g,X,tL,tR,spp,h/2,h/2*.86,1.35);
    const B=T.beats;if(B.length)for(let i=Math.max(0,bi(tL));i<B.length&&B[i]<=tR;i++){const x=X(B[i]),bar=barOf(i)===0;if(!bar&&S.zoom>20)continue;g.fillStyle=S.edit?(bar?'rgba(255,45,45,.95)':'rgba(255,255,255,.5)'):bar?'rgba(255,45,45,.4)':'rgba(255,255,255,.13)';g.fillRect(x-.5,0,S.edit&&bar?2:1,h);g.fillStyle=bar?'#ff2d2d':'#d8d8d8';const q=bar?8:5;g.fillRect(x-.75,0,1.5,q);g.fillRect(x-.75,h-q,1.5,q);}
    g.font='700 12px Barlow,sans-serif';g.textAlign='center';for(const c of T.cues){const x=X(c.t);if(x<-20||x>w+20)continue;g.fillStyle=c.c;g.fillRect(x-.5,0,1.5,h);g.fillRect(x-8,9,17,14);g.fillStyle='#000';g.fillText(c.l,x+.5,20);}
    if(S.mode==='libre'){const H=(t,l,d)=>{const x=X(t);if(x<-30||x>w+30)return;g.fillStyle='#ff8a00';g.fillRect(x-1,0,2,h);g.fillRect(d<0?x-26:x,h/2-15,26,30);g.fillStyle='#000';g.font='700 13px "Barlow Condensed",sans-serif';g.fillText(l,x+d*13,h/2+5);};if(S.sel.e!=null||S.inSet)H(S.sel.s,'INI',-1);if(S.sel.e!=null)H(S.sel.e,'FIN',1);}
    g.fillStyle='#fff';g.fillRect(Math.round(cx)-1,0,2,h);}
  {const{g,w,h,R:D}=o,K=w+'x'+h+T.key;if(!ovImg||ovK!==K){ovImg=document.createElement('canvas');ovImg.width=w*D;ovImg.height=h*D;const q=ovImg.getContext('2d');q.scale(D,D);bars(q,t=>t/T.dur*w,0,T.dur,T.dur/w,h/2,h/2*.95,1.05);ovK=K;}
    g.drawImage(ovImg,0,0,w,h);const X=t=>t/T.dur*w;g.fillStyle='rgba(0,0,0,.5)';g.fillRect(0,0,X(p),h);if(act){g.fillStyle='rgba(255,150,0,.5)';g.fillRect(X(R.s),0,Math.max(3,X(R.e)-X(R.s)),h);}
    for(const c of T.cues){g.fillStyle=c.c;g.fillRect(X(c.t)-2,0,4,6);}g.fillStyle='#fff';g.fillRect(X(p)-1,0,2,h);}
  $('#tm').textContent=fT(p)+' / '+fD(T.dur);const i=bi(p),q=i<0?-1:barOf(i);[...$('#bt').children].forEach((e,k)=>{const on=S.playing&&k===q;if(e._o!==on){e._o=on;e.className=on?(k?'on':'on f'):'';}});}

/* gestos: arrastrar mueve, pellizcar acerca, y en LIBRE se arrastran INI y FIN */
{const cv=$('#zo'),pt=new Map();let g0=null,dr=null;const xy=e=>{const r=cv.getBoundingClientRect();return e.clientX-r.left;};
  cv.addEventListener('pointerdown',e=>{if(!T){openLib();return;}cv.setPointerCapture(e.pointerId);const x=xy(e);pt.set(e.pointerId,x);
    if(pt.size===2){const[a,b]=[...pt.values()];g0={d:Math.max(20,Math.abs(a-b)),z:S.zoom};dr=null;return;}
    const w=cv.clientWidth,spp=S.zoom/w,p=S.playing?posAt(lat()):pos(),X=t=>w*PH+(t-p)/spp;dr={k:'m',x};
    if(S.mode==='libre'){const a=S.sel.e!=null||S.inSet?X(S.sel.s):-1e9,b=S.sel.e!=null?X(S.sel.e):-1e9;if(x>b-10&&x<b+34)dr={k:'e',x,v:S.sel.e};else if(x>a-34&&x<a+10)dr={k:'s',x,v:S.sel.s};}});
  cv.addEventListener('pointermove',e=>{if(!pt.has(e.pointerId))return;const x=xy(e);pt.set(e.pointerId,x);dirty=true;
    if(g0&&pt.size>1){const[a,b]=[...pt.values()];S.zoom=clamp(g0.z*g0.d/Math.max(20,Math.abs(a-b)),.8,60);return;}if(!dr)return;const dt=(x-dr.x)*S.zoom/cv.clientWidth;dr.x=x;
    if(dr.k==='m'){if(S.playing){const p=pos();send({cmd:'move',d:-dt*SR()});last={p:(p-dt)*SR(),t:ctx.currentTime};}else{const t=clamp(pos()-dt,0,T.dur-.01);last={p:t*SR(),t:0};S.start=t;}return;}
    dr.v+=dt;const v=snap(dr.v);if(dr.k==='s')S.sel.s=clamp(v,0,S.sel.e!=null?S.sel.e-.02:T.dur-.05);else S.sel.e=clamp(v,S.sel.s+.02,T.dur-.005);paint();});
  const up=e=>{pt.delete(e.pointerId);if(pt.size<2)g0=null;if(!pt.size&&dr){if(dr.k!=='m')selChanged();dr=null;}};cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
  cv.addEventListener('wheel',e=>{e.preventDefault();S.zoom=clamp(S.zoom*(e.deltaY>0?1.15:.87),.8,60);dirty=true;},{passive:false});
  const ov=$('#ov');let on=false;const sk=e=>{const r=ov.getBoundingClientRect();let t=clamp((e.clientX-r.left)/r.width,0,1)*T.dur;const R=region();if(R.mode===1&&S.mode==='bpm'){return;}if(R.mode&&S.sel.e!=null&&(t<R.s||t>=R.e))return;setPos(t);if(!R.mode||S.sel.e==null)S.start=t;dirty=true;};
  ov.addEventListener('pointerdown',e=>{if(!T)return openLib();ov.setPointerCapture(e.pointerId);
    if(S.mode==='bpm'&&S.loop){const r=ov.getBoundingClientRect(),t=(e.clientX-r.left)/r.width*T.dur;setLoop(S.loop.n>=4?barStart(t):near(t),S.loop.n,true);return;}on=true;sk(e);});
  ov.addEventListener('pointermove',e=>{if(on)sk(e);});for(const k of['pointerup','pointercancel'])ov.addEventListener(k,()=>on=false);}
new ResizeObserver(()=>{dirty=true;win();}).observe($('#app'));
paint();draw();document.fonts&&document.fonts.ready.then(()=>dirty=true);
if(N)$('#lib').classList.add('show');refresh();
window.__cl={S,cfg,lib,get T(){return T;},get last(){return last;},get rate(){return rate;},pos,region,load,takeFiles,setTgt,ctx:()=>ctx,node:()=>node};
