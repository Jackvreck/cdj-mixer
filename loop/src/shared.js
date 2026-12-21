/* Piezas compartidas con CDJ Mobile: análisis, grilla, tonalidad y lector de rekordbox XML */
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const mod=(a,n)=>((a%n)+n)%n;
const PR=400;
function analyze(buf){
  const sr=buf.sampleRate,n=buf.length,hop=Math.max(1,Math.round(sr/PR)),rate=sr/hop,m=Math.ceil(n/hop);
  const L=buf.getChannelData(0),R=buf.numberOfChannels>1?buf.getChannelData(1):L;
  const lo=new Float32Array(m),mi=new Float32Array(m),hi=new Float32Array(m);
  const k1=1-Math.exp(-2*Math.PI*170/sr),k2=1-Math.exp(-2*Math.PI*2200/sr);
  let a1=0,a2=0,b1=0,b2=0,i=0;
  for(let j=0;j<m;j++){let ml=0,mm=0,mh=0;const end=Math.min(n,i+hop);
    for(;i<end;i++){const x=(L[i]+R[i])*0.5;a1+=k1*(x-a1);a2+=k1*(a1-a2);b1+=k2*(x-b1);b2+=k2*(b1-b2);
      let v=a2<0?-a2:a2;if(v>ml)ml=v;v=b2-a2;if(v<0)v=-v;if(v>mm)mm=v;v=x-b2;if(v<0)v=-v;if(v>mh)mh=v;}
    lo[j]=ml;mi[j]=mm;hi[j]=mh;}
  let mx=1e-6;for(let j=0;j<m;j++){if(lo[j]>mx)mx=lo[j];if(mi[j]*1.2>mx)mx=mi[j]*1.2;}
  const q=(arr,g)=>{const o=new Uint8Array(m);const s=255*g/mx;for(let j=0;j<m;j++){o[j]=Math.min(255,arr[j]*s)|0;}return o;};
  const levels=[{lo:q(lo,1.1),mi:q(mi,1.0),hi:q(hi,0.9)}];
  while(levels[levels.length-1].lo.length>64){const p=levels[levels.length-1],nl=Math.ceil(p.lo.length/2),o={lo:new Uint8Array(nl),mi:new Uint8Array(nl),hi:new Uint8Array(nl)};
    for(const k of ['lo','mi','hi']){const a=p[k],b=o[k];for(let j=0;j<nl;j++){const x=a[2*j],y=2*j+1<a.length?a[2*j+1]:0;b[j]=x>y?x:y;}}levels.push(o);}
  return{rate,levels,rawLo:lo,rawMi:mi,m};
}
function detectGrid(an,dur){
  const{rawLo:lo,rawMi:mi,rate,m}=an;
  const o=new Float32Array(m);o[0]=lo[0]+0.5*mi[0];for(let j=1;j<m;j++){const a=lo[j]-lo[j-1],b=mi[j]-mi[j-1];o[j]=(a>0?a:0)+0.5*(b>0?b:0);}
  const os=new Float32Array(m);for(let j=1;j<m-1;j++){os[j]=Math.max(o[j-1],o[j],o[j+1]);}
  // coarse tempo via autocorrelation at 100Hz
  const n1=Math.floor(m/4),e=new Float32Array(n1);for(let k=0;k<n1;k++){e[k]=o[4*k]+o[4*k+1]+o[4*k+2]+o[4*k+3];}
  let mean=0;for(let k=0;k<n1;k++)mean+=e[k];mean/=Math.max(1,n1);for(let k=0;k<n1;k++)e[k]-=mean;
  const fr=rate/4,a0=Math.floor(Math.max(0,n1/2-6000)),a1=Math.min(n1,a0+12000);
  let best=-1e9,bestLag=fr*60/120;const ac=[];
  for(let lag=Math.floor(fr*60/190);lag<=Math.ceil(fr*60/68);lag++){let s=0;for(let k=a0;k+lag<a1;k++)s+=e[k]*e[k+lag];const bpm=fr*60/lag;const w=Math.exp(-0.5*Math.pow(Math.log2(bpm/122)/0.9,2));ac[lag]=s;const sc=s*w;if(sc>best){best=sc;bestLag=lag;}}
  let lag=bestLag;if(ac[lag-1]!=null&&ac[lag+1]!=null){const y0=ac[lag-1],y1=ac[lag],y2=ac[lag+1],den=y0-2*y1+y2;if(den<0)lag+=0.5*(y0-y2)/den;}
  let bpm=fr*60/lag;while(bpm<85)bpm*=2;while(bpm>172)bpm/=2;
  // refine bpm + phase with comb over a 2-minute window
  const W0=Math.floor(Math.max(0,m/2-rate*60)),W1=Math.min(m,Math.floor(W0+rate*120));
  const score=(b)=>{const P=60/b*rate;let bs=-1,bp=0;for(let ph=0;ph<P;ph+=1){let s=0;for(let x=W0+ph;x<W1;x+=P)s+=os[x|0];if(s>bs){bs=s;bp=ph;}}return[bs,(W0+bp)];};
  let bb=bpm,bsc=-1,bph=0;for(let b=bpm-1.5;b<=bpm+1.5;b+=0.05){const[s,p]=score(b);if(s>bsc){bsc=s;bb=b;bph=p;}}
  const c0=bb;for(let b=c0-0.06;b<=c0+0.06;b+=0.005){const[s,p]=score(b);if(s>bsc){bsc=s;bb=b;bph=p;}}
  if(Math.abs(bb-Math.round(bb))<0.04){bb=Math.round(bb);bph=score(bb)[1];}
  const per=60/bb,t0=bph/rate;let first=t0-Math.floor(t0/per)*per;
  const beats=[];for(let t=first;t<dur;t+=per)beats.push(t);
  // first strong beat as downbeat
  let mxs=0;const st=beats.map(t=>{const j=Math.round(t*rate);let s=0;for(let x=j-3;x<=j+3;x++)if(x>=0&&x<m&&os[x]>s)s=os[x];if(s>mxs)mxs=s;return s;});
  let fs=st.findIndex(s=>s>=mxs*0.3);if(fs<0)fs=0;
  return{beats:Float64Array.from(beats),barOff:mod(-fs,4),bpm:bb};
}
function gridFromTempos(T,dur){
  const beats=[];const t0=T[0],per=60/t0.bpm;const back=[];for(let k=1;t0.t-k*per>=-0.0005;k++)back.push(t0.t-k*per);back.reverse();beats.push(...back.map(x=>Math.max(0,x)));
  const barOff=mod((t0.beat||1)-1-back.length,4);
  for(let s=0;s<T.length;s++){const st=T[s].t,en=s+1<T.length?T[s+1].t:dur+0.001,p=60/T[s].bpm;for(let i=0;;i++){const t=st+i*p;if(t>=en-0.0005)break;beats.push(t);}}
  return{beats:Float64Array.from(beats),barOff,bpm:t0.bpm};
}

const normKey=s=>(s||'').normalize('NFC').toLowerCase().trim();
const looseKey=s=>(s||'').normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\.[a-z0-9]{2,5}$/,'').replace(/[^a-z0-9]/g,'');
function parseRB(text){
  const doc=new DOMParser().parseFromString(text,'text/xml');if(doc.getElementsByTagName('parsererror').length)throw new Error('XML inválido');
  const col=doc.getElementsByTagName('COLLECTION')[0];if(!col)throw new Error('No es un XML de rekordbox (falta COLLECTION)');
  const byKey=new Map(),byLoose=new Map(),byId=new Map(),byLoc=new Map(),list=[];
  for(const t of col.children){if(t.tagName!=='TRACK')continue;
    const loc=t.getAttribute('Location')||'';let path=loc;try{path=decodeURIComponent(loc.replace(/^file:\/\/localhost/i,'').replace(/^file:\/\//i,''));}catch(e){}
    const base=path.split(/[\/\\]/).pop();
    const tempos=[],marks=[];
    for(const c of t.children){
      if(c.tagName==='TEMPO'){const bpm=+c.getAttribute('Bpm');if(bpm>0)tempos.push({t:+c.getAttribute('Inizio')||0,bpm,beat:+(c.getAttribute('Battito')||1)});}
      else if(c.tagName==='POSITION_MARK'){const r=c.getAttribute('Red');marks.push({name:c.getAttribute('Name')||'',type:+(c.getAttribute('Type')||0),t:+c.getAttribute('Start')||0,e:c.hasAttribute('End')?+c.getAttribute('End'):null,num:+(c.getAttribute('Num')??-1),rgb:r!=null?`rgb(${r},${c.getAttribute('Green')},${c.getAttribute('Blue')})`:null});}}
    tempos.sort((a,b)=>a.t-b.t);
    const info={colour:(t.getAttribute('Colour')||'').replace(/^0x/i,'#'),id:t.getAttribute('TrackID'),title:t.getAttribute('Name')||base,artist:t.getAttribute('Artist')||'',bpm:+(t.getAttribute('AverageBpm')||0),key:t.getAttribute('Tonality')||'',time:+(t.getAttribute('TotalTime')||0),loc,base,tempos,marks,hc:marks.filter(m=>m.num>=0).length};
    list.push(info);byKey.set(normKey(base),info);byLoose.set(looseKey(base),info);byId.set(info.id,info);byLoc.set(loc,info);}
  const playlists=[],tree={name:'ROOT',kind:'folder',children:[]};
  const walk=(node,path,parent)=>{for(const c of node.children){if(c.tagName!=='NODE')continue;const name=c.getAttribute('Name')||'';const p=path?path+' / '+name:name;
    if(c.getAttribute('Type')==='0'){const f={name,kind:'folder',children:[]};parent.children.push(f);walk(c,p,f);}
    else{const kt=c.getAttribute('KeyType');const items=[];for(const e of c.children){if(e.tagName!=='TRACK')continue;const k=e.getAttribute('Key');const it=kt==='1'?byLoc.get(k):byId.get(k);if(it)items.push(it);}const pl={name:p,short:name,kind:'playlist',items};playlists.push(pl);parent.children.push(pl);}}};
  const pl=doc.getElementsByTagName('PLAYLISTS')[0];if(pl){const root=[...pl.children].find(x=>x.tagName==='NODE');if(root)walk(root,'',tree);}
  return{list,byKey,byLoose,playlists,tree};
}

function gridFromCache(c,dur){const per=60/c.bpm,beats=[];for(let t=c.first;t<dur;t+=per)beats.push(t);return{beats:Float64Array.from(beats),barOff:c.barOff|0,bpm:c.bpm};}
function fft(re,im){const n=re.length;for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  for(let len=2;len<=n;len<<=1){const ang=-2*Math.PI/len,wr=Math.cos(ang),wi=Math.sin(ang);for(let i=0;i<n;i+=len){let cr=1,ci=0;for(let j=0;j<len/2;j++){const a=i+j,b=a+len/2,xr=re[b]*cr-im[b]*ci,xi=re[b]*ci+im[b]*cr;re[b]=re[a]-xr;im[b]=im[a]-xi;re[a]+=xr;im[a]+=xi;const t=cr*wr-ci*wi;ci=cr*wi+ci*wr;cr=t;}}}}
function detectKey(buf){const sr=buf.sampleRate,L=buf.getChannelData(0),R=buf.numberOfChannels>1?buf.getChannelData(1):L,n=buf.length,ds=4,N=4096,sr2=sr/ds;
  const seg=Math.min(n,Math.floor(sr*100)),st=Math.floor((n-seg)/2),re=new Float32Array(N),im=new Float32Array(N),w=new Float32Array(N),ch=new Float64Array(12);
  for(let k=0;k<N;k++)w[k]=0.5-0.5*Math.cos(2*Math.PI*k/N);
  const b0=Math.ceil(60*N/sr2),b1=Math.min(N/2-1,Math.floor(2100*N/sr2));const pcOf=new Int8Array(N/2);for(let b=b0;b<=b1;b++){const f=b*sr2/N;pcOf[b]=mod(Math.round(12*Math.log2(f/261.6256)),12);}
  for(let s=st;s+N*ds<st+seg;s+=N*ds*2){for(let k=0;k<N;k++){const i=s+k*ds;re[k]=(L[i]+L[i+1]+L[i+2]+L[i+3]+R[i]+R[i+1]+R[i+2]+R[i+3])*0.125*w[k];im[k]=0;}
    fft(re,im);for(let b=b0;b<=b1;b++){const m=Math.sqrt(re[b]*re[b]+im[b]*im[b]);ch[pcOf[b]]+=Math.log1p(m*10);}}
  const MA=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],MI=[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17],NM=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  const corr=(p,r)=>{let mx=0,my=0;for(let i=0;i<12;i++){mx+=ch[i];my+=p[i];}mx/=12;my/=12;let a=0,bx=0,by=0;for(let i=0;i<12;i++){const x=ch[(i+r)%12]-mx,y=p[i]-my;a+=x*y;bx+=x*x;by+=y*y;}return a/Math.sqrt(bx*by+1e-12);};
  let best=-2,name='';for(let r=0;r<12;r++){const a=corr(MA,r),b=corr(MI,r);if(a>best){best=a;name=NM[r];}if(b>best){best=b;name=NM[r]+'m';}}
  const c=typeof camelot==='function'?camelot(name):null;return c?c.n+c.l:name;}
const CAM={'Abm':'1A','G#m':'1A','B':'1B','Cb':'1B','Ebm':'2A','D#m':'2A','F#':'2B','Gb':'2B','Bbm':'3A','A#m':'3A','Db':'3B','C#':'3B','Fm':'4A','Ab':'4B','G#':'4B','Cm':'5A','Eb':'5B','D#':'5B','Gm':'6A','Bb':'6B','A#':'6B','Dm':'7A','F':'7B','Am':'8A','C':'8B','Em':'9A','G':'9B','Bm':'10A','D':'10B','F#m':'11A','Gbm':'11A','A':'11B','Dbm':'12A','C#m':'12A','E':'12B'};
function camelot(k){if(!k)return null;k=String(k).trim();let m=k.match(/^(\d{1,2})\s*([AB])$/i);if(m)return{n:+m[1],l:m[2].toUpperCase()};
  k=k.replace(/♯/g,'#').replace(/♭/g,'b').replace(/\s*(maj|major)$/i,'').replace(/\s*(min|minor)$/i,'m');const c=CAM[k];if(!c)return null;m=c.match(/^(\d+)([AB])$/);return{n:+m[1],l:m[2]};}
