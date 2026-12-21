/* Motor del loop: posición exacta en muestras, costura del loop con fundido corto y Master Tempo (WSOLA). */
class LoopPlayer extends AudioWorkletProcessor{
constructor(){super();
  this.L=null;this.R=null;this.M=null;this.len=0;this.pos=0;this.rate=1;this.playing=false;this.mt=true;
  this.lm=0;this.ls=0;this.le=0;this.x=0; // lm: 0 sin loop · 1 repetir · 2 una vez
  this.H=1024;const N=this.H*2;this.win=new Float32Array(N);for(let i=0;i<N;i++)this.win[i]=0.5-0.5*Math.cos(2*Math.PI*i/N);
  this.fL=new Float32Array(8192);this.fR=new Float32Array(8192);this.fc=0;
  this.tL=new Float32Array(this.H);this.tR=new Float32Array(this.H);this.prev=null;
  this.gL=0;this.gR=0;this.lastL=0;this.lastR=0;this.dec=0;this.fin=0;this.stopping=false;this.k=0;
  this.port.onmessage=e=>this.msg(e.data);}
msg(m){switch(m.cmd){
  case 'buf':this.L=m.L;this.R=m.R||m.L;this.M=m.M;this.len=this.L.length;this.playing=false;this.stopping=false;this.pos=0;this.lm=0;this.reset();break;
  case 'play':if(!this.L)break;this.declick();this.pos=m.pos;this.wrap();this.reset();this.playing=true;this.stopping=false;this.fin=48;this.report();break;
  case 'stop':if(this.playing)this.stopping=true;break;
  case 'move':this.declick();this.pos=Math.max(0,this.pos+m.d);if(this.lm===1&&this.pos<this.ls&&m.d<0)this.pos+=this.le-this.ls;this.wrap();this.reset();this.fin=48;this.report();break;
  case 'rate':this.rate=m.rate;this.report();break;
  case 'loop':if(m.d&&this.playing){this.declick();this.pos=Math.max(0,this.pos+m.d);this.reset();this.fin=48;}this.lm=m.mode;this.ls=Math.round(m.s);this.le=Math.max(this.ls+64,Math.round(m.e));
    this.x=Math.min(240,(this.le-this.ls)>>2,this.ls);
    if(this.playing){const p=this.pos;this.wrap();if(p!==this.pos){this.declick();this.reset();this.fin=48;}}
    this.report();break;
  case 'mt':if(this.mt!==m.on){this.declick();this.mt=m.on;this.reset();this.fin=48;}break;}}
/* lo último que sonó se apaga en 2–3 ms para que los saltos no hagan clic */
declick(){if(this.playing){this.gL=this.lastL;this.gR=this.lastR;this.dec=128;}}
reset(){this.fc=0;this.prev=null;}
wrap(){if(this.lm===1&&this.pos>=this.le)this.pos=this.ls+((this.pos-this.ls)%(this.le-this.ls));}
/* lectura con loop: cerca del final se funde con lo que hay justo antes del inicio → costura continua */
s(A,i){if(this.lm===1){const e=this.le,n=e-this.ls;if(i>=e)i=this.ls+((i-this.ls)%n);
    const x=this.x;if(x>0&&i>=e-x){const f=(i-(e-x))/x;return A[i]*(1-f)+(A[i-n]||0)*f;}}
  return i<0||i>=this.len?0:A[i];}
hs(A,p){const i=Math.floor(p),f=p-i,a=this.s(A,i-1),b=this.s(A,i),c=this.s(A,i+1),d=this.s(A,i+2);
  const c1=0.5*(c-a),c2=a-2.5*b+2*c-0.5*d,c3=0.5*(d-a)+1.5*(b-c);return((c3*f+c2)*f+c1)*f+b;}
m4(i){if(this.lm===1){const e=this.le/4,s=this.ls/4;if(i>=e)i=s+((i-s)%(e-s));}return i|0;}
align(anchor,cont){const M=this.M,ml=M.length,c4=Math.round(cont/4),a4=Math.round(anchor/4);let best=-1e30,bd=0;
  for(let d=-80;d<=80;d++){let s=0,q=1e-9;for(let k=0;k<160;k++){const ia=this.m4(c4+k),ib=this.m4(a4+d+k);if(ia<0||ib<0||ia>=ml||ib>=ml)continue;const v=M[ib];s+=M[ia]*v;q+=v*v;}
    s=s/Math.sqrt(q)*(1-Math.abs(d)*0.0008);if(s>best){best=s;bd=d;}}
  return anchor+bd*4;}
synth(){const H=this.H,w=this.win,L=this.L,R=this.R,o=this.fc;let a=Math.round(this.pos+this.fc*this.rate);
  if(this.lm===1&&a>=this.le)a=this.ls+((a-this.ls)%(this.le-this.ls));
  let st;
  if(this.prev==null){st=a;for(let j=0;j<H;j++){this.fL[o+j]=this.s(L,st+j);this.fR[o+j]=this.s(R,st+j);}} // primer bloque sin fundido: el golpe entra completo
  else{st=Math.abs(this.rate-1)<1e-7?a:this.align(a,this.prev+H);for(let j=0;j<H;j++){this.fL[o+j]=this.tL[j]+this.s(L,st+j)*w[j];this.fR[o+j]=this.tR[j]+this.s(R,st+j)*w[j];}}
  for(let j=0;j<H;j++){this.tL[j]=this.s(L,st+H+j)*w[H+j];this.tR[j]=this.s(R,st+H+j)*w[H+j];}
  this.fc+=H;this.prev=st;}
report(){this.port.postMessage({p:this.pos,t:currentTime,on:this.playing&&!this.stopping});}
process(ins,outs){const o=outs[0],oL=o[0],oR=o[1]||o[0],n=oL.length;
  if(!this.playing||!this.L){oL.fill(0);if(oR!==oL)oR.fill(0);}
  else{
    if(this.mt){while(this.fc<n)this.synth();oL.set(this.fL.subarray(0,n));oR.set(this.fR.subarray(0,n));this.fL.copyWithin(0,n,this.fc);this.fR.copyWithin(0,n,this.fc);this.fc-=n;this.pos+=this.rate*n;this.wrap();}
    else for(let i=0;i<n;i++){oL[i]=this.hs(this.L,this.pos);oR[i]=this.hs(this.R,this.pos);this.pos+=this.rate;this.wrap();}
    if(this.fin>0)for(let i=0;i<n&&this.fin>0;i++,this.fin--){const g=1-this.fin/48;oL[i]*=g;if(oR!==oL)oR[i]*=g;}
    const end=this.lm===2?this.pos>=this.le:this.pos>=this.len;
    if(this.stopping||(end&&this.lm!==1)){for(let i=0;i<n;i++){const g=1-(i+1)/n;oL[i]*=g;if(oR!==oL)oR[i]*=g;}
      const fin=!this.stopping;this.playing=false;this.stopping=false;this.reset();this.port.postMessage({p:this.pos,t:currentTime,on:false,end:fin});}}
  if(this.dec>0)for(let i=0;i<n&&this.dec>0;i++,this.dec--){const g=this.dec/128;oL[i]+=this.gL*g;if(oR!==oL)oR[i]+=this.gR*g;}
  this.lastL=oL[n-1];this.lastR=oR[n-1];
  if(this.playing&&++this.k>=6){this.k=0;this.report();}
  return true;}}
registerProcessor('loop-player',LoopPlayer);
