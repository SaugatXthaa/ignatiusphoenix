/* FR Badges: style pack maker. One look, applied to every picked badge. */
(()=>{
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const {FONTS,DEF,PRE}=FRD,CAT=window.CAT,LB=window.LBL,byId=P.byId;
const HAS_CAT=!!(CAT&&CAT.badges&&Array.isArray(CAT.badges));
const esc=s=>String(s).replace(/[&<>"]/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[k]));
const toast=m=>P.toast(m);
const v=id=>{const e=$('#'+id);return e.type==='checkbox'?e.checked:e.value};
const set=(id,x)=>{const e=$('#'+id);if(e.type==='checkbox')e.checked=!!x;else e.value=x};
const LOOK=['font','wt','sz','ls','fg','cs','ics','ln','s2','tow','toc','sh','shs','gw','gc','tr','bg1','bg2','gd','bgo','gl','bc','bw','bgr','bc2','rd','px','mg'];

/* ---------- labels ---------- */
let OV={};
function label(id){const r=baseLabel(id),ov=OV[id];if(!ov)return r;const x={...r};if(ov.m!==undefined){x.main=ov.m;x.eb=''}if(ov.s!==undefined)x.sub=ov.s;if(ov.i==='0')x.ic=-1;return x}
function baseLabel(id){const g=LB.b;
 if(g[id]){const [eb,main,sub,ic]=g[id];return{eb,main,sub,ic}}
 if(id.endsWith('-1l')&&g[id.slice(0,-3)]){const b=g[id.slice(0,-3)];return{eb:'',main:(b[0]?b[0]+' ':'')+b[1],sub:b[2],ic:b[3]}}
 if(id.endsWith('-code')&&g[id.slice(0,-5)])return{eb:'',main:g[id.slice(0,-5)][1],sub:'',ic:-1};
 if(id.endsWith('-name')&&g[id.slice(0,-5)]){const b=g[id.slice(0,-5)];return{eb:'',main:(b[2]||b[1]).toUpperCase(),sub:'',ic:-1}}
 return{eb:'',main:byId[id].n.toUpperCase(),sub:'',ic:-1}}
const iconCache=new Map();
function iconImg(ic,fg,bg){const k=ic+'|'+fg+'|'+bg;if(iconCache.has(k))return iconCache.get(k);
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="240" height="240">'+LB.icons[ic].replace(/#fff(fff)?\b/gi,fg).replace(/#000(000)?\b/g,bg)+'</svg>';
 const p=new Promise(res=>{const im=new Image();im.onload=()=>res(im);im.onerror=()=>res(null);im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)});
 iconCache.set(k,p);return p}

/* ---------- drawing ---------- */
const look=()=>{const o={};LOOK.forEach(k=>o[k]=v(k));['sz','ls','s2','tow','shs','gw','bgo','bw','rd','px','mg'].forEach(k=>o[k]=+o[k]);o.sl=o.ln!=='1';o.ics=o.ics==='1';return o};
async function drawBadge(cv,id,L,probe){
 const lb=label(id),ov=OV[id]||{},one=!L.sl,txt=((lb.eb?lb.eb+' ':'')+lb.main+(one&&lb.sub?' '+lb.sub:''))||' ';
 const o={...L,txt,sym:'',t2:!one&&lb.sub?lb.sub:'',ic:'',imz:56};if(ov.k)o.sz=Math.max(8,Math.round(L.sz*ov.k/100));
 try{await Promise.all([document.fonts.load(`${o.wt} 40px "${o.font}"`,txt),document.fonts.load(`400 40px "${o.font}"`,'A')])}catch(e){}
 const ii=L.ics&&lb.ic>=0?await iconImg(lb.ic,L.fg,L.bg1):null;
 return FRD.draw(cv,o,null,ii,probe)}
const SAMPLE=['hero-remux','res-1080p','hero-dolby-atmos','dr-hdr10','video-hevc','lang-en','flag-dubbed','audio-ddp'].filter(i=>byId[i]);
let pT=0,busy=0;
function preview(){clearTimeout(pT);pT=setTimeout(async()=>{const my=++busy,L=look(),box=$('#pvs');
 if(!box.children.length)box.innerHTML=SAMPLE.map(()=>'<canvas></canvas>').join('');
 const cvs=[...box.children];
 let bad=0,vy=0;for(let i=0;i<SAMPLE.length;i++){if(my!==busy)return;const r=await drawBadge(cvs[i],SAMPLE[i],L,true);if(r&&r.clip)bad++;if(r&&r.clipY)vy++}
 $('#meta').textContent='Sample badges. Your look is used for every badge in the pack.';clipNote(bad,SAMPLE.length,vy)},60)}
function clipNote(bad,n,vy){const w=$('#cw');if(!w)return;w.hidden=!bad;if(bad)w.textContent=`Edge clipping: glow, outline or shadow is cut off at the edge on ${bad} of ${n} sample badges. Raise "Margin on the left and right" on the Shape tab${vy?' (it cannot fix the top and bottom, so lower the glow or outline too)':''}, or lower the glow or outline.`}


/* ---------- order ---------- */
const {byGroup,gInfo}=P;const nm=id=>byId[id].n.toLowerCase();
$('#ord').addEventListener('change',()=>{const m=v('ord');
 P.commit(()=>{const S=P.S;
  if(m==='def'){S.gord=GROUPS.map(g=>g.id);GROUPS.forEach(g=>S.bord[g.id]=(byGroup[g.id]||[]).map(b=>b.id));return}
  if(m==='az'||m==='za')Object.keys(S.bord).forEach(g=>{S.bord[g].sort((a,b)=>nm(a).localeCompare(nm(b),undefined,{numeric:true})*(m==='za'?-1:1))});
  if(m==='gaz')S.gord.sort((a,b)=>gInfo[a].name.localeCompare(gInfo[b].name));
  if(m==='rev'){S.gord.reverse();Object.keys(S.bord).forEach(g=>S.bord[g].reverse())}},'order');
 toast('Order updated.')});
/* ---------- tabs, controls ---------- */
function tab(t){$$('.cr-tabs [data-t]').forEach(b=>{const on=b.dataset.t===t;b.classList.toggle('on',on);b.setAttribute('aria-selected',on)});$$('.cr-p').forEach(p=>p.classList.toggle('on',p.dataset.p===t));
 const bar=$('.cr-tabs'),a=bar.querySelector('.on');if(a)bar.scrollLeft=a.offsetLeft-12;if(t==='make'){refreshMake();quickCheck()}}
$$('.cr-tabs [data-t]').forEach(b=>b.onclick=()=>tab(b.dataset.t));
$$('[data-go]').forEach(b=>b.onclick=()=>{tab(b.dataset.go);const y=$('.cr-tabs').getBoundingClientRect().top+scrollY-$('#pvbox').offsetHeight-12;scrollTo({top:Math.max(0,y),behavior:'smooth'})});
$('#font').innerHTML=FONTS.map(f=>`<option value="${f}" style="font-family:'${f}'">${f}</option>`).join('');
const pf=p=>({...DEF,...p});
/* FR-INTEGRATION (Task 597, owner: "check and fix most of the labels are not visible … in
   create stylish badge tabs for looks"): the look chips label themselves in the LOOK's own
   text colour (q.fg) — several looks carry fg against a background of (almost) the same
   colour, so their labels literally disappear (measured on the live build: Frost = white on
   white (ratio 1.0), Text black = black on the transparent chip's dark page (1.12); the
   Light family and every gradient chip stay readable). The chip keeps the look's own fg
   whenever it is readable (same-to-same with the repo) and only flips to an auto-contrast
   colour when it is not. */
const rlum=h=>{const n=parseInt(h.slice(1),16),f=x=>{x/=255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4)};return .2126*f(n>>16&255)+.7152*f(n>>8&255)+.0722*f(n&255)};
const rcr=(a,b)=>{const x=rlum(a),y=rlum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
function chipFg(q){let bg;
 if(q.tr)bg='#15181e';
 else if(q.gd==='none')bg=q.bg1;
 else{const a=parseInt(q.bg1.slice(1),16),b=parseInt(q.bg2.slice(1),16),m=i=>Math.round(((a>>i&255)+(b>>i&255))/2);bg='#'+[m(16),m(8),m(0)].map(x=>x.toString(16).padStart(2,'0')).join('')}
 return rcr(q.fg,bg)<3?(rlum(bg)>0.5?'#14161b':'#ffffff'):q.fg}
$('#pre').innerHTML=PRE.map((p,i)=>{const q=pf(p),bgc=q.tr?'transparent':(q.gd==='none'?q.bg1:`linear-gradient(${q.gd==='h'?'90deg':'180deg'},${q.bg1},${q.bg2})`);return `<button class="b2" data-p="${i}" style="background:${bgc};color:${chipFg(q)};border:${q.bw?'2px solid '+q.bc:'1px solid var(--line)'}">${esc(p.n)}</button>`}).join('');
$('#pre').onclick=e=>{const b=e.target.closest('[data-p]');if(!b)return;const q=pf(PRE[+b.dataset.p]);Object.keys(DEF).forEach(k=>{if(LOOK.includes(k))set(k,q[k])});update();save()};
$('#pxr').onclick=()=>{set('px',72);update();save()};
const vals=()=>{const m={sz:'szv',ls:'lsv',bw:'bwv',rd:'rdv',px:'pxv',mg:'mgv',bgo:'bgov',tow:'towv',s2:'s2v',shs:'shsv',gw:'gwv'};Object.keys(m).forEach(k=>{$('#'+m[k]).textContent=v(k)+(k==='bgo'||k==='s2'?'%':'')})};
function update(){vals();preview();genKey=''}
LOOK.forEach(k=>{const e=$('#'+k);e.addEventListener('input',()=>{update();save()});e.addEventListener('change',()=>{update();save()})});

/* ---------- saved look and picks (this browser) ---------- */
function save(){try{const o={};LOOK.forEach(k=>o[k]=v(k));localStorage.setItem('fr_sp',JSON.stringify({look:o,sel:[...P.S.sel],name:v('pn'),ov:OV}))}catch(e){}}
function restore(){try{const s=JSON.parse(localStorage.getItem('fr_sp')||'null');if(!s)return false;LOOK.forEach(k=>{if(s.look&&s.look[k]!==undefined)set(k,s.look[k])});
 if(Array.isArray(s.sel)){const ok=s.sel.filter(i=>byId[i]);if(ok.length)P.commit(()=>{P.S.sel=new Set(ok)},'all')}if(s.name)set('pn',s.name);if(s.ov&&typeof s.ov==='object')for(const[i,x]of Object.entries(s.ov))if(byId[i]&&x&&typeof x==='object')OV[i]={...(typeof x.m==='string'?{m:x.m.slice(0,30)}:{}),...(typeof x.s==='string'?{s:x.s.slice(0,30)}:{}),...(+x.k>=50&&+x.k<=130&&+x.k!==100?{k:+x.k}:{}),...(x.i==='0'?{i:'0'}:{})};return true}catch(e){return false}}

/* ---------- badge picking ---------- */
const GROUPS=(HAS_CAT?CAT.groups:[]);
$('#spre').innerHTML=Object.keys(P.PRESETS).map(k=>`<button class="b2 sm" data-k="${k}" title="${esc(P.PRESETS[k].desc)}">${esc(P.PRESETS[k].name)}</button>`).join('');
$('#spre').onclick=e=>{const b=e.target.closest('[data-k]');if(!b)return;P.preset(b.dataset.k);save()};
$('#grp').innerHTML=GROUPS.map(g=>{const ids=CAT.badges.filter(b=>b.g===g.id);return `<details class="sg" data-g="${g.id}"><summary><b>${esc(g.name)}</b> <span class="sc"></span></summary><div class="bar sgb"><button class="b2 sm" data-a="all">Pick all</button><button class="b2 sm" data-a="none">Pick none</button></div><div class="sl">${ids.map(b=>`<label class="sr" data-n="${esc((b.n+' '+b.id).toLowerCase())}"><input type="checkbox" data-id="${b.id}"> <span>${esc(b.n)}</span><button type="button" class="ed" data-e="${b.id}" title="Edit this badge">Edit</button></label>`).join('')}</div></details>`}).join('');
function refreshSel(){const tot=P.S.sel.size;$('#cnt').innerHTML=`<b>${tot}</b> badges picked`;
 $$('#grp input[data-id]').forEach(i=>i.checked=P.S.sel.has(i.dataset.id));
 $$('#grp .sg').forEach(d=>{const ids=[...d.querySelectorAll('input')].map(i=>i.dataset.id),n=ids.filter(i=>P.S.sel.has(i)).length;d.querySelector('.sc').textContent=n+' of '+ids.length})}
$('#grp').addEventListener('change',e=>{const i=e.target.closest('input[data-id]');if(!i)return;P.toggle(i.dataset.id);save()});
$('#grp').addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(!b)return;e.preventDefault();const g=b.closest('.sg').dataset.g,ids=CAT.badges.filter(x=>x.g===g).map(x=>x.id);P.setMany(ids,b.dataset.a==='all');save()});
$('#sq').oninput=()=>{const q=$('#sq').value.trim().toLowerCase();$$('#grp .sg').forEach(d=>{let any=0;d.querySelectorAll('.sr').forEach(r=>{const m=!q||r.dataset.n.includes(q);r.hidden=!m;if(m)any++});d.hidden=!any;if(q&&any)d.open=true})};
P.on(()=>{refreshSel();genKey=''});

/* ---------- making the files ---------- */
let genKey='',gen=null,running=false;
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
const crc32=u=>{let c=0xFFFFFFFF;for(let i=0;i<u.length;i++)c=CRC[(c^u[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0};
/* ---------- smaller PNG files: 256 colours with transparency (same idea as the built-in styles) ---------- */
const QB=524288,QC=new Uint32Array(QB),QR=new Float32Array(QB),QG=new Float32Array(QB),QBL=new Float32Array(QB),QA=new Float32Array(QB);
const chunk=(ty,data)=>{const o=new Uint8Array(12+data.length),dv=new DataView(o.buffer);dv.setUint32(0,data.length);for(let i=0;i<4;i++)o[4+i]=ty.charCodeAt(i);o.set(data,8);dv.setUint32(8+data.length,crc32(o.subarray(4,8+data.length)));return o};
async function quantPng(cv){
 if(typeof CompressionStream==='undefined')return null;
 const w=cv.width,h=cv.height,px=cv.getContext('2d').getImageData(0,0,w,h).data,n=w*h,keys=new Int32Array(n),touched=[];
 for(let i=0;i<n;i++){const r=px[i*4],g=px[i*4+1],b=px[i*4+2],a=px[i*4+3],k=((r>>3)<<14)|((g>>3)<<9)|((b>>3)<<4)|(a>>4);keys[i]=k;if(!QC[k]){touched.push(k)}QC[k]++;QR[k]+=r;QG[k]+=g;QBL[k]+=b;QA[k]+=a}
 const ch=(k,c)=>c===0?(k>>14)&31:c===1?(k>>9)&31:c===2?(k>>4)&31:((k&15)<<1);
 let boxes=[{k:touched,n:n}];
 while(boxes.length<256){let bi=-1,bn=0;for(let i=0;i<boxes.length;i++)if(boxes[i].k.length>1&&boxes[i].n>bn){bn=boxes[i].n;bi=i}if(bi<0)break;
  const bx=boxes[bi],ks=bx.k;let best=0,bv=-1;
  for(let c=0;c<4;c++){let lo=99,hi=-1;for(let i=0;i<ks.length;i++){const x=ch(ks[i],c);if(x<lo)lo=x;if(x>hi)hi=x}const r=(hi-lo)*(c===3?1.4:1);if(r>bv){bv=r;best=c}}
  ks.sort((a,b)=>ch(a,best)-ch(b,best));let acc=0,cut=0;for(;cut<ks.length-1;cut++){acc+=QC[ks[cut]];if(acc*2>=bx.n)break}
  const A=ks.slice(0,cut+1),B=ks.slice(cut+1);if(!B.length){bx.k=A;bx.n=bx.n;boxes[bi]=bx;break}
  let an=0;A.forEach(k=>an+=QC[k]);boxes.splice(bi,1,{k:A,n:an},{k:B,n:bx.n-an})}
 const map=new Map(),pal=new Uint8Array(boxes.length*3),tr=new Uint8Array(boxes.length);
 boxes.forEach((bx,i)=>{let c=0,r=0,g=0,b=0,a=0;bx.k.forEach(k=>{map.set(k,i);c+=QC[k];r+=QR[k];g+=QG[k];b+=QBL[k];a+=QA[k]});pal[i*3]=Math.round(r/c);pal[i*3+1]=Math.round(g/c);pal[i*3+2]=Math.round(b/c);const al=Math.round(a/c);tr[i]=al<6?0:al>249?255:al});
 touched.forEach(k=>{QC[k]=0;QR[k]=0;QG[k]=0;QBL[k]=0;QA[k]=0});
 /* map each pixel to the palette, spreading the rounding error to neighbours (Floyd-Steinberg) so smooth gradients do not turn into blocks */
 const np=boxes.length,near=(r,g,b,a)=>{let bi=0,bd=1e9;for(let i=0;i<np;i++){const dr=pal[i*3]-r,dg=pal[i*3+1]-g,db=pal[i*3+2]-b,da=tr[i]-a,d=dr*dr+dg*dg+db*db+da*da*1.5;if(d<bd){bd=d;bi=i}}return bi};
 const raw=new Uint8Array(h*(w+1));let e0=new Float32Array((w+2)*3),e1=new Float32Array((w+2)*3);
 for(let y=0;y<h;y++){const o=y*(w+1);raw[o]=0;e1.fill(0);
  for(let x=0;x<w;x++){const p=(y*w+x)*4,a=px[p+3];
   const ex=e0[(x+1)*3],eg=e0[(x+1)*3+1],eb=e0[(x+1)*3+2];
   let r=px[p]+ex,g=px[p+1]+eg,b=px[p+2]+eb;r=r<0?0:r>255?255:r;g=g<0?0:g>255?255:g;b=b<0?0:b>255?255:b;
   const k=((r&248)<<11)|((g&248)<<6)|((b&248)<<1)|(a>>4);let i=map.get(k);if(i===undefined){i=near(r,g,b,a);map.set(k,i)}
   raw[o+1+x]=i;
   if(a>8){const dr=(r-pal[i*3])*.5,dg=(g-pal[i*3+1])*.5,db=(b-pal[i*3+2])*.5;
    e0[(x+2)*3]+=dr*7/16;e0[(x+2)*3+1]+=dg*7/16;e0[(x+2)*3+2]+=db*7/16;
    e1[x*3]+=dr*3/16;e1[x*3+1]+=dg*3/16;e1[x*3+2]+=db*3/16;
    e1[(x+1)*3]+=dr*5/16;e1[(x+1)*3+1]+=dg*5/16;e1[(x+1)*3+2]+=db*5/16;
    e1[(x+2)*3]+=dr/16;e1[(x+2)*3+1]+=dg/16;e1[(x+2)*3+2]+=db/16}}
  const t=e0;e0=e1;e1=t}
 const cs=new CompressionStream('deflate'),wr=cs.writable.getWriter();wr.write(raw);wr.close();
 const z=new Uint8Array(await new Response(cs.readable).arrayBuffer());
 const ih=new Uint8Array(13),idv=new DataView(ih.buffer);idv.setUint32(0,w);idv.setUint32(4,h);ih[8]=8;ih[9]=3;
 const parts=[new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('PLTE',pal),chunk('tRNS',tr),chunk('IDAT',z),chunk('IEND',new Uint8Array(0))];
 const out=new Uint8Array(parts.reduce((s,p)=>s+p.length,0));let o=0;parts.forEach(p=>{out.set(p,o);o+=p.length});return out}

const slug=s=>(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'style-pack';
const imgH=()=>+v('isz');
function refreshMake(){const n=P.S.sel.size,kb=v("fq")?(imgH()===160?30:60):(imgH()===160?8:14);
 $('#est').textContent=n?`${n} badges, about ${(n*kb/1000).toFixed(1)} MB.`:'Pick some badges first on the Badges tab.'}
$('#pn').addEventListener('input',()=>save());$('#isz').addEventListener('change',()=>{genKey='';refreshMake()});$('#fq').addEventListener('change',()=>{genKey='';refreshMake()});
const prog=(i,n,msg)=>{$('#prg').hidden=false;$('#prgb').style.width=(n?i/n*100:0)+'%';$('#prgt').textContent=msg||''};
const toBlob=cv=>new Promise(r=>cv.toBlob(r,'image/png'));
async function generate(){
 const ids=P.ordered().filter(b=>!b._com),L=look(),key=JSON.stringify([L,ids.map(b=>b.id),imgH(),v('fq'),OV]);
 if(gen&&key===genKey)return gen;
 const cv=document.createElement('canvas'),out=document.createElement('canvas'),files=[],clipped=[];
 for(let i=0;i<ids.length;i++){
  prog(i,ids.length,`Drawing ${i+1} of ${ids.length}`);
  const b=ids[i],r=await drawBadge(cv,b.id,L,true);if(r&&r.clip)clipped.push(b.n);
  let src=cv;const h=imgH();
  if(h<240){out.height=h;out.width=Math.max(1,Math.round(cv.width*h/240));const c=out.getContext('2d');c.imageSmoothingQuality='high';c.clearRect(0,0,out.width,out.height);c.drawImage(cv,0,0,out.width,out.height);src=out}
  let data=null;if(!v('fq')){try{data=await quantPng(src)}catch(e){data=null}}
  if(!data){const bl=await toBlob(src);data=new Uint8Array(await bl.arrayBuffer());if(data.length>85000){try{data=(await quantPng(src))||data}catch(e){}}}
  files.push({id:b.id,f:b.f,data});
 }
 prog(ids.length,ids.length,'All images are ready.');
 clipReport(clipped,ids.length);
 genKey=key;gen={files,ids:ids.map(b=>b.id),clipped};return gen}
function clipReport(c,n){const e=$('#ckr');if(!e)return;e.className=c.length?'hint warn':'hint';e.textContent=c.length?`Edge clipping: ${c.length} of ${n} badges have glow, outline or shadow cut off at the edge (${c.slice(0,4).join(', ')}${c.length>4?' and more':''}). Raise "Margin on the left and right" on the Shape tab and make again.`:(n?'No edge clipping found.':'')}

function zipBlob(files){const enc=new TextEncoder(),parts=[],cd=[];let off=0,cds=0;
 files.forEach(f=>{const nm=enc.encode(f.name),crc=crc32(f.data),sz=f.data.length;
  const h=new DataView(new ArrayBuffer(30));h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(12,0x21,true);h.setUint32(14,crc,true);h.setUint32(18,sz,true);h.setUint32(22,sz,true);h.setUint16(26,nm.length,true);
  parts.push(h.buffer,nm,f.data);
  const c=new DataView(new ArrayBuffer(46));c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x0800,true);c.setUint16(14,0x21,true);c.setUint32(16,crc,true);c.setUint32(20,sz,true);c.setUint32(24,sz,true);c.setUint16(28,nm.length,true);c.setUint32(42,off,true);
  cd.push(c.buffer,nm);cds+=46+nm.length;off+=30+nm.length+sz});
 const e=new DataView(new ArrayBuffer(22));e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,cds,true);e.setUint32(16,off,true);
 return new Blob([...parts,...cd,e.buffer],{type:'application/zip'})}
function manifestFor(base){const m=P.manifest();m.filters.forEach(f=>{if(byId[f.id]&&byId[f.id].f)f.imageURL=base+byId[f.id].f});return m}
const guard=()=>{if(!P.S.sel.size){toast('Pick some badges first.');tab('pick');return false}if(running){toast('Still working. Wait a moment.');return false}return true};

/* FR-INTEGRATION (Task 602, owner: "remove this github name repo and folder name from create section, only keep until download zip"): the GitHub name / Repo / Folder name fields and the "type your GitHub name" gate are GONE. The ZIP keeps its full contract with no inputs: the image folder (named after the pack), badges.json with RELATIVE image links (./<file> resolves next to the JSON wherever the folder is hosted) and pack.json — the pack's own DEFINITION ({name, def:{look,ov,ids,isz}}), which imports straight into the Stream Badge app's My stylish pack (Import pack file) with zero hosting. */
$('#zip').onclick=async()=>{if(!guard())return;
 running=true;$('#zip').disabled=true;const zr=$('#zr');zr.hidden=true;
 try{const name=(v('pn').trim()||'PhoeniX').slice(0,40),gf=slug(name),g=await generate(),
  o={};LOOK.forEach(k=>o[k]=v(k));
  const files=g.files.map(f=>({name:gf+'/'+f.f,data:f.data}));
  files.push({name:gf+'/badges.json',data:new TextEncoder().encode(JSON.stringify(manifestFor('./'),null,2))});
  files.push({name:gf+'/pack.json',data:new TextEncoder().encode(JSON.stringify({name,def:{look:o,ov:OV,ids:g.ids,isz:imgH()}},null,2))});
  const bl=zipBlob(files),a=document.createElement('a');a.href=URL.createObjectURL(bl);a.download=gf+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
  zr.hidden=false;zr.className='pr ok';zr.innerHTML=`ZIP ready (${(bl.size/1e6).toFixed(1)} MB): the <b>${esc(gf)}</b> image folder, <b>badges.json</b> (relative image links) and <b>pack.json</b> — the pack definition. Import <b>pack.json</b> under My stylish pack to restore this pack anywhere.`;
  save()}
 catch(e){zr.hidden=false;zr.className='pr bad';zr.textContent='Something went wrong: '+(e.message||e)}
 running=false;$('#zip').disabled=false};

/* FR-INTEGRATION (Task 594): the community share lane (robot check, worker upload, pack
   publish) is removed with the Share section on the Make tab — the owner orders the pack to
   live in the Stream Badge app, not on the FR community page. */


/* ---------- edit one badge ---------- */
let editId='';
const baseOf=id=>baseLabel(id);
function markEdited(){$$('#grp .sr').forEach(r=>{const id=r.querySelector('input').dataset.id,on=!!OV[id];r.classList.toggle('edd',on);r.querySelector('.ed').textContent=on?'Edited':'Edit'})}
async function drawEdit(){if(!editId)return;await drawBadge($('#bec'),editId,look(),true)}
function openEdit(id){editId=id;const b=baseOf(id),o=label(id),ov=OV[id]||{};
 $('#ben').textContent=byId[id].n;$('#bem').value=(ov.m!==undefined?ov.m:((b.eb?b.eb+' ':'')+b.main));$('#bes').value=ov.s!==undefined?ov.s:b.sub;
 $('#bek').value=ov.k||100;$('#bekv').textContent=($('#bek').value)+'%';$('#bei').value=ov.i||'';
 $('#be').hidden=false;drawEdit();$('#be').scrollIntoView({block:'center',behavior:'smooth'})}
function changed(){if(!editId)return;const b=baseOf(editId),m=$('#bem').value,s=$('#bes').value,k=+$('#bek').value,i=$('#bei').value,x={};
 if(m!==((b.eb?b.eb+' ':'')+b.main))x.m=m;if(s!==b.sub)x.s=s;if(k!==100)x.k=k;if(i==='0')x.i='0';
 if(Object.keys(x).length)OV[editId]=x;else delete OV[editId];
 $('#bekv').textContent=k+'%';markEdited();genKey='';drawEdit();save()}
['bem','bes','bek','bei'].forEach(i=>{$('#'+i).addEventListener('input',changed);$('#'+i).addEventListener('change',changed)});
$('#ber').onclick=()=>{if(!editId)return;delete OV[editId];markEdited();genKey='';openEdit(editId);save()};
$('#bed').onclick=()=>{$('#be').hidden=true;editId=''};
$('#grp').addEventListener('click',e=>{const b=e.target.closest('[data-e]');if(!b)return;e.preventDefault();e.stopPropagation();openEdit(b.dataset.e)},true);
LOOK.forEach(k=>{const e=$('#'+k);e.addEventListener('input',drawEdit);e.addEventListener('change',drawEdit)});

/* ---------- quick edge check on the Make tab ---------- */
let qT=0;
function quickCheck(){clearTimeout(qT);qT=setTimeout(async()=>{const L=look(),all=P.ordered().filter(b=>!b._com);if(!all.length){clipReport([],0);return}
 const len=b=>{const l=label(b.id);return(l.main+(l.sub||'')).length},pickIds=new Set(all.slice().sort((a,b)=>len(b)-len(a)).slice(0,12).map(b=>b.id));
 const step=Math.max(1,Math.floor(all.length/28));all.forEach((b,i)=>{if(i%step===0)pickIds.add(b.id)});
 const cv=document.createElement('canvas'),bad=[];let n=0;
 for(const id of pickIds){const r=await drawBadge(cv,id,L,true);n++;if(r&&r.clip)bad.push(byId[id].n)}
 clipReport(bad,n);if(!bad.length)$('#ckr').textContent=`Checked ${n} badges for edge clipping: none found.`},150)}
/* ---------- Nuvio view of the preview ---------- */
(()=>{let on=true;try{on=localStorage.getItem('fr_nv')!=='0'}catch(e){}
 const ap=()=>{$('#pvs').classList.toggle('nv',on);$('#nv').setAttribute('aria-pressed',on);$('#nv').classList.toggle('pri',on)};
 $('#nv').onclick=()=>{on=!on;try{localStorage.setItem('fr_nv',on?'1':'0')}catch(e){}ap()};ap()})();
/* ---------- start ---------- */
if(!restore())P.preset('essentials');
refreshSel();markEdited();vals();preview();refreshMake();

/* ═══════════════════════════════════════════════════════════════════════════
   FR-INTEGRATION ADAPTER (Task 594 — Stream Badge "Create a stylish pack").
   Everything above this block is the vendored FR-Badges style-pack maker
   (farizmohd70/FR-Badges, MIT). This block is the ONLY integration glue, and
   it lives INSIDE the IIFE so it can use the page's own guard()/look()/OV
   internals. Task 593 posted the rendered PNGs; Task 594 (owner: "use
   extremely less storage in database … after user presses saves make it save
   in the style section with users saved name") posts the pack's DEFINITION
   instead — look parameters, per-badge text edits and the ordered badge ids —
   and the app renders the images on demand (chip/fr/render.html). A save is
   instant (no drawing loop) and the stored JSON shrinks from megabytes of
   data URIs to a few kilobytes. The Make tab's bottom row is Cancel / Save
   (the owner: "instead of back option show cancel and save option in bottom
   after make section"); Cancel closes without saving, Save hands the pack to
   the parent. The saved name defaults to PhoeniX (the page's own Pack name
   field, owner-ordered) and the user can change it. Standalone visits (this
   page opened directly) get an honest message instead — the pack store lives
   in the Stream Badge app. */
if(window.parent!==window){(()=>{
 const canx=$('#canx'),sbx=$('#sbx'),zr=$('#zr');
 if(!canx||!sbx)return;
 const cancel=()=>{try{window.parent.postMessage({type:'fr-studio-cancel'},'*')}catch(e){}};
 canx.addEventListener('click',cancel);
 /* FR-INTEGRATION (Task 597, owner: "add cancel options beside of next and after pressing
    next show cancel beside of back"): every tab's bottom row carries its own Cancel
    ([data-cancel] rows in stylepack.html) — all of them close the studio without saving. */
 document.querySelectorAll('[data-cancel]').forEach(n=>n.addEventListener('click',cancel));
 /* FR-INTEGRATION (Task 603, owner: "only show the imported and created in stream badge
    with rename, delete and edit options"): Edit on a My-stylish-pack row re-opens THIS
    editor for an EXISTING pack. The parent posts the pack's own definition the moment
    this frame has loaded; the handshake applies the saved look (the ics select stores
    booleans back as its own '1'/'0'), the per-badge text edits, the picked badges and
    the pack name — so the editor shows exactly what was saved, and the parent's
    saveFrPack keys on the same session to update THAT pack in place. A partial or
    foreign message is ignored; a half definition just keeps the editor's current state. */
 addEventListener('message',e=>{
  const d=e.data||{};
  if(!d||d.type!=='fr-pack-edit'||!d.def||typeof d.def!=='object')return;
  try{
   const lk=d.def.look||{};
   LOOK.forEach(k=>{const x=lk[k];if(x===undefined||x===null||x==='')return;if(k==='ics')set(k,(x===true||x==='1')?'1':'0');else set(k,x)});
   if(d.def.ov&&typeof d.def.ov==='object'){OV={};for(const[i,x]of Object.entries(d.def.ov))if(byId[i]&&x&&typeof x==='object')OV[i]={...(typeof x.m==='string'?{m:x.m.slice(0,30)}:{}),...(typeof x.s==='string'?{s:x.s.slice(0,30)}:{}),...(+x.k>=50&&+x.k<=130&&+x.k!==100?{k:+x.k}:{}),...(x.i==='0'?{i:'0'}:{})}}
   if(Array.isArray(d.def.ids)){const ok=d.def.ids.filter(i=>byId[i]);if(ok.length)P.commit(()=>{P.S.sel=new Set(ok)},'all')}
   if(d.name&&$('#pn'))set('pn',String(d.name).replace(/[<>]/g,'').trim().slice(0,40)||'PhoeniX');
   update();refreshSel();markEdited();refreshMake();save()
  }catch(err){}
 });
 sbx.addEventListener('click',async()=>{
  if(!guard())return;
  sbx.disabled=true;running=true;
  if(zr){zr.hidden=false;zr.className='pr no';zr.textContent='Saving the pack…'}
  try{
   const ids=P.ordered().filter(b=>!b._com).map(b=>b.id);
   const o={};LOOK.forEach(k=>o[k]=v(k));
   const name=($('#pn')&&$('#pn').value.trim())||'PhoeniX';
   window.parent.postMessage({type:'fr-pack-save',name,def:{look:o,ov:OV,ids,isz:+v('isz')}},'*');
   if(zr){zr.className='pr ok';zr.textContent='Saved "'+name+'" ('+ids.length+' badges). It now sits beside B/W in the Style tab.'}
  }catch(e){
   if(zr){zr.className='pr bad';zr.textContent='Could not save the pack: '+(e.message||e)}
  }
  running=false;sbx.disabled=false;
 });
})()}else{(()=>{
 const canx=$('#canx'),sbx=$('#sbx');if(!canx||!sbx)return;
 canx.addEventListener('click',()=>toast('Opened directly — Cancel applies inside the Stream Badge app.'));
 sbx.addEventListener('click',()=>toast('Opened directly — Save applies inside the Stream Badge app.'));
})()}
})();


