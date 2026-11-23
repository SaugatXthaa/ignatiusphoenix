/* FR Badges: badge editor. Draws a PNG that fits Nuvio (16dp tall, width at most 5.75 times the height). */
(()=>{
const $=s=>document.querySelector(s),H=240,MAXR=5.7,MINR=1.25;
const {FONTS,DEF,PRE,ICO,ICN}=FRD;
let IMG=null;
const draw=(cv,o,img)=>{const r=FRD.draw(cv,o,img);cvW=r.W;return r};
const toast=m=>{const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('show'),2200)};
const GR=(window.CAT?window.CAT.groups:[]).filter(g=>!['oneline','lang-code','lang-name'].includes(g.id)).map(g=>[g.id,g.name]).concat([['community','Other']]);
/* FR-INTEGRATION (Task 594): the Share tab (which owned the badge-name and group fields) is
   removed — the parent app drives the name (the drawn text IS the badge name) and the badge
   keeps its own category. The GR list above dies with the select. */
$('#font').innerHTML=FONTS.map(f=>`<option value="${f}" style="font-family:'${f}'">${f}</option>`).join('');
const pf=p=>({...DEF,...p});
/* FR-INTEGRATION (Task 597, owner: "check and fix most of the labels are not visible … in
   create stylish badge tabs for looks"): the look chips label themselves in the LOOK's own
   text colour — "Text black" (fg #000000) on the transparent-look chip's fixed #4a4e57
   surface measured ratio 1.7 (unreadable); the same class as the studio's Frost/Text black.
   The chip keeps the look's own fg whenever it is readable (same-to-same with the repo) and
   only flips to an auto-contrast colour when it is not. (Helpers live before the builder —
   the map below runs at load.) */
const rlum=h=>{const n=parseInt(h.slice(1),16),f=x=>{x/=255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4)};return .2126*f(n>>16&255)+.7152*f(n>>8&255)+.0722*f(n&255)};
const rcr=(a,b)=>{const x=rlum(a),y=rlum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
function chipFg(q){let bg;
 if(q.tr)bg='#4a4e57';
 else if(q.gd==='none')bg=q.bg1;
 else{const a=parseInt(q.bg1.slice(1),16),b=parseInt(q.bg2.slice(1),16),m=i=>Math.round(((a>>i&255)+(b>>i&255))/2);bg='#'+[m(16),m(8),m(0)].map(x=>x.toString(16).padStart(2,'0')).join('')}
 return rcr(q.fg,bg)<3?(rlum(bg)>0.5?'#14161b':'#ffffff'):q.fg}
$('#pre').innerHTML=PRE.map((p,i)=>{const q=pf(p),bgc=q.tr?'transparent':(q.gd==='none'?q.bg1:`linear-gradient(${q.gd==='h'?'90deg':'180deg'},${q.bg1},${q.bg2})`);return `<button class="b2 sm" data-p="${i}" style="background:${q.tr?'#4a4e57':bgc};opacity:1;color:${chipFg(q)};border:${Math.min(q.bw,3)||1}px solid ${q.bw?q.bc:'transparent'};-webkit-text-stroke:0">${p.n}</button>`}).join('');
const v=id=>{const e=$('#'+id);return e.type==='checkbox'?e.checked:e.value};
const set=(id,x)=>{const e=$('#'+id);if(e.type==='checkbox')e.checked=!!x;else e.value=x};
let cvW=0;
/* tabs */
function tab(t){document.querySelectorAll('.cr-tabs [data-t]').forEach(b=>{const on=b.dataset.t===t;b.classList.toggle('on',on);b.setAttribute('aria-selected',on)});document.querySelectorAll('.cr-p').forEach(p=>p.classList.toggle('on',p.dataset.p===t));
 const bar=$('.cr-tabs');if(bar){const a=bar.querySelector('.on');if(a)bar.scrollLeft=a.offsetLeft-12}
 if(t==='pat')check()}
document.querySelectorAll('.cr-tabs [data-t]').forEach(b=>b.onclick=()=>tab(b.dataset.t));
document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{tab(b.dataset.go);const y=$('.cr-tabs').getBoundingClientRect().top+scrollY-(($('#pvbox')||{}).offsetHeight||0)-12;scrollTo({top:Math.max(0,y),behavior:'smooth'})});
const opts=()=>({txt:v('txt')||' ',sym:v('sym').trim(),font:v('font'),wt:v('wt'),sz:+v('sz'),ls:+v('ls'),fg:v('fg'),cs:v('cs'),bg1:v('bg1'),bg2:v('bg2'),gd:v('gd'),bc:v('bc'),bw:+v('bw'),rd:+v('rd'),px:+v('px'),sh:v('sh'),tr:v('tr'),bgo:+v('bgo'),gl:v('gl'),tow:+v('tow'),toc:v('toc'),t2:v('t2'),s2:+v('s2'),ic:v('ic'),imz:+v('imz'),shs:+v('shs'),gw:+v('gw'),gc:v('gc'),bgr:v('bgr'),bc2:v('bc2')});
let busy=0;
async function render(){
 const o=opts();const my=++busy;
 try{await Promise.all([document.fonts.load(`${o.wt} 40px "${o.font}"`,o.txt),document.fonts.load(`400 40px "${o.font}"`,o.sym||'A')])}catch(e){}
 if(my!==busy)return;
 const cv=$('#cv'),r=draw(cv,o,IMG);
 $('#szv').textContent=o.sz;$('#lsv').textContent=o.ls;$('#bwv').textContent=o.bw;$('#rdv').textContent=o.rd;$('#pxv').textContent=o.px;$('#bgov').textContent=o.bgo+'%';$('#towv').textContent=o.tow;$('#s2v').textContent=o.s2+'%';$('#shsv').textContent=o.shs;$('#gwv').textContent=o.gw;$('#imzv').textContent=o.imz+'%';contrast(o);
 const ratio=r.W/H;
 $('#meta').textContent=`${r.W} × ${H} px, width is ${ratio.toFixed(2)}× the height (Nuvio limit 5.75)`+(r.size<o.sz?'. The text was shrunk to fit.':'');
 cv.style.height='clamp(48px,18vw,96px)';
 MINE_URI=null; // the canvas just redrew — the next check() captures fresh
 check();
}
function flags(p){const m=/^\(\?([a-z]+)\)/.exec(p);let f='',b=p;if(m){b=p.slice(m[0].length);for(const c of m[1])if('ims'.includes(c)&&!f.includes(c))f+=c}return[b,f]}
function rx(p){const[b,f]=flags(p);try{return new RegExp(b,f)}catch(e){try{return new RegExp(b,f+'u')}catch(e2){throw e2}}}
const esc=s=>String(s).replace(/[&<>"]/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[k]));
const PR='https://raw.githubusercontent.com/farizmohd70/FR-Badges/main/Badges/',CRX={};
function catRx(b){if(!(b.id in CRX)){try{CRX[b.id]=rx(b.p)}catch(e){CRX[b.id]=null}}return CRX[b.id]}
/* Task 616 bug-hunt fix ②: the typed-word check used to do heavy sync work
   on EVERY keystroke — $('#cv').toDataURL('image/png') + a full pr.innerHTML
   rebuild with up to lines×9 remote <img> rows — and the DOM height churn
   under a focused field re-triggered the iOS keyboard-pan fight (the exact
   "check the typed words glitches" symptom). The canvas URI is now captured
   ONCE per canvas redraw (render), the keystroke path is debounced 180ms,
   and matched rows reuse image elements via the cached URI. */
let MINE_URI=null,MINE_TIMER=null;
function checkDebounced(){if(MINE_TIMER)clearTimeout(MINE_TIMER);MINE_TIMER=setTimeout(()=>{MINE_TIMER=null;check()},180)}
function check(){const p=$('#pat').value.trim(),pr=$('#pr');
 if(!p){pr.className='pr bad';pr.textContent='Add a regex.';return false}
 let r;try{r=rx(p)}catch(e){pr.className='pr bad';pr.textContent='Not a valid regex: '+e.message;return false}
 const L=$('#tt').value.split('\n').map(s=>s.trim()).filter(Boolean),hit=L.map(l=>r.test(l)),n=hit.filter(Boolean).length;
 pr.className='pr '+(n?'ok':'no');
 const big=$('#pvz')&&$('#pvz').checked,h=big?28:16,mine=MINE_URI||(MINE_URI=$('#cv').toDataURL('image/png')),CAT_=window.CAT;
 const lite=CAT_?new Set(CAT_.lite):new Set(),pool=CAT_?CAT_.badges.filter(b=>lite.has(b.id)):[];
 const card=(l,i)=>{const others=pool.filter(b=>{const x=catRx(b);try{return x&&x.test(l)}catch(e){return false}}).slice(0,8);
  return `<div class="nc ${hit[i]?'y':'n'}"><div class="nct">Stream ${i+1}<span class="nch">${hit[i]?'✓ your badge shows':'✗ no match'}</span></div><div class="ncf">${esc(l)}</div><div class="ncb">${others.map(b=>`<img src="${PR}${b.f}" alt="${esc(b.n)}" style="height:${h}px" onerror="this.remove()">`).join('')}${hit[i]?`<img class="me" src="${mine}" alt="Your badge" style="height:${h}px">`:''}</div></div>`};
 pr.innerHTML=L.length?`<b>${n} of ${L.length} titles match</b>`+(n?'. The badge shows on those.':'. The badge will not show.')+`<div class="ncs">${L.map(card).join('')}</div>`:'Add a title to test.';
 return true}
// Task 616 bug-hunt fix ⑦ + ⑩: single input binding (the old input+change
// pair ran render() twice per select/checkbox/color interaction), and the
// DIDS list is exposed on window (FRDIDS) so the parent's snapshot/apply
// law reads THIS page's field list — the app.js copy is only a fallback.
const DIDS=['t2','s2','ic','imz','shs','gw','gc','bgr','bc2','txt','sym','font','wt','sz','ls','fg','cs','bg1','bg2','gd','bc','bw','rd','px','sh','tr','bgo','gl','tow','toc'];
try{window.FRDIDS=DIDS}catch(e){}
DIDS.forEach(id=>$('#'+id).addEventListener('input',render));
['pat','tt'].forEach(id=>$('#'+id).addEventListener('input',checkDebounced));$('#pvz').addEventListener('change',check);
$('#txt').addEventListener('input',()=>{const n=$('#nm');if(n&&!n.dataset.t){n.value=v('txt').slice(0,40)}});
if($('#nm'))$('#nm').addEventListener('input',()=>{$('#nm').dataset.t=1});
/* start from an existing badge */
const BASEOK=(window.CAT?window.CAT.badges:[]).filter(b=>!['oneline','lang-code','lang-name'].includes(b.g));
const GNAME={};(window.CAT?window.CAT.groups:[]).forEach(g=>GNAME[g.id]=g.name);
function fillBase(){const q=$('#bq').value.trim().toLowerCase();const by={};
 BASEOK.filter(b=>!q||(b.n+' '+b.id).toLowerCase().includes(q)).forEach(b=>(by[b.g]=by[b.g]||[]).push(b));
 $('#base').innerHTML='<option value="">'+(Object.keys(by).length?'Choose a badge...':'Nothing found')+'</option>'+Object.keys(by).map(g=>`<optgroup label="${(GNAME[g]||g).replace(/"/g,'')}">${by[g].map(b=>`<option value="${b.id}">${b.n.replace(/[<&]/g,'')}</option>`).join('')}</optgroup>`).join('')}
$('#bq').oninput=fillBase;fillBase();
/* FR-INTEGRATION (Task 594): the badge search shows EVERY match as a visible list — the same
   presentation the dashboard's Sources search uses — instead of only the compact select.
   Tapping a row starts from that badge, exactly like picking it in the select. */
function startFrom(b){
 $('#pat').value=b.p;set('txt',b.n.slice(0,24));
 render();toast('Regex copied from '+b.n)}
$('#base').onchange=()=>{const b=BASEOK.find(x=>x.id===$('#base').value);if(!b)return;startFrom(b)};
{const bql=$('#bql');
 if(bql){const renderBqList=()=>{const q=$('#bq').value.trim().toLowerCase();
  const hits=q?BASEOK.filter(b=>(b.n+' '+b.id).toLowerCase().includes(q)):[];
  bql.hidden=!q||!hits.length;
  bql.innerHTML=hits.slice(0,40).map(b=>`<button type="button" class="fr-bq" data-id="${b.id}"><span class="fr-bq-n">${esc(b.n)}</span><span class="fr-bq-g">${esc(GNAME[b.g]||b.g)}</span></button>`).join('')+(hits.length>40?`<p class="hint">+ ${hits.length-40} more — keep typing to narrow the list.</p>`:'');
  if(hits.length&&bql.scrollHeight>bql.clientHeight)bql.classList.add('scroll')};
  $('#bq').addEventListener('input',renderBqList);
  bql.addEventListener('click',e=>{const t=e.target.closest('[data-id]');if(!t)return;
   const b=BASEOK.find(x=>x.id===t.dataset.id);if(!b)return;bql.hidden=true;startFrom(b)});}}
$('#pxr').onclick=()=>{set('px',72);render()};
$('#pre').onclick=e=>{const b=e.target.closest('[data-p]');if(!b)return;const p=PRE[+b.dataset.p];const q=pf(p);Object.keys(DEF).forEach(k=>set(k,q[k]));render()};
/* FR-INTEGRATION (Task 594): the drawn-PNG design-code machinery (the tEXt-chunk writer,
   the Download PNG button and the community share lane) retired with the Share tab — the
   Stream Badge app stores the DESIGN itself and renders it on demand. */
/* Task 616 fix ⑩: DIDS lives at the binding block (line ~81) and is exposed on
   window as FRDIDS — this lower copy was the DUPLICATION the bug hunt flagged
   (a field added to one list was silently dropped from the other). */
/* FR-INTEGRATION (Task 594): the Share-tab fields (badge name #nm, group #gp) are gone —
   the parent app owns the name (it follows the drawn text) and the badge keeps its category.
   getAll/setAll therefore carry the regex builder fields only. */
const MIDS=['pat','tt','pw','pwb','pwi','pws'];
const getD=()=>{const o={};DIDS.forEach(k=>o[k]=v(k));return o};
function setD(o){DIDS.forEach(k=>{if(o[k]!==undefined)set(k,o[k])})}
const getAll=()=>{const o=getD();MIDS.forEach(k=>o[k]=v(k));const n=$('#nm');o.nt=n&&n.dataset.t?1:0;return o};
const NEWD={t2:'',s2:70,ic:'',imz:56,shs:35,gw:0,gc:'#ffffff',bgr:0,bc2:'#ffffff'};
function setAll(o){setD({...NEWD,...o});MIDS.forEach(k=>{if(o[k]!==undefined)set(k,o[k])});const n=$('#nm');if(n){if(o.nt)n.dataset.t=1;else delete n.dataset.t}render()}
/* FR-INTEGRATION (Task 594): the drawn-PNG download / community share / robot-check lane is
   removed with the Share tab (the app stores the design and renders it on demand). */


/* icon list, image upload, contrast, swatches */
$('#ic').innerHTML='<option value="">None</option>'+Object.keys(ICN).map(k=>`<option value="${k}">${ICN[k]}</option>`).join('');
function clearImg(){IMG=null;$('#img').value='';$('#imgx').hidden=true;render()}
$('#img').onchange=()=>{const f=$('#img').files[0];if(!f)return;
 if(f.size>3e6){toast('That image is too big. Use one under 3 MB.');$('#img').value='';return}
 const u=URL.createObjectURL(f),im=new Image();im.onload=()=>{IMG=im;$('#imgx').hidden=false;render();URL.revokeObjectURL(u)};im.onerror=()=>{toast('Could not read that image.');$('#img').value='';URL.revokeObjectURL(u)};im.src=u};
$('#imgx').onclick=clearImg;
const lum=h=>{const n=parseInt(h.slice(1),16),f=x=>{x/=255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4)};return .2126*f(n>>16&255)+.7152*f(n>>8&255)+.0722*f(n&255)};
const cr=(a,b)=>{const x=lum(a),y=lum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
function contrast(o){const w=$('#cw');if(!w)return;let t='';
 if(!o.tr&&o.bgo>=60&&(o.txt.trim()||o.t2)){const bgs=o.gd==='none'?[o.bg1]:[o.bg1,o.bg2],worst=Math.min(...bgs.map(b=>cr(o.fg,b)));if(worst<3)t='Low contrast ('+worst.toFixed(1)+' to 1). The text may be hard to read.'}
 w.textContent=t;w.hidden=!t}
{const cs=[];(window.CAT?window.CAT.groups:[]).forEach(g=>{[g.color,g.border].forEach(x=>{if(x&&!cs.includes(x.toLowerCase()))cs.push(x.toLowerCase())})});['#ffffff','#000000'].forEach(x=>{if(!cs.includes(x))cs.push(x)});
 $('#sw').innerHTML=cs.map(x=>`<button type="button" class="swb" data-c="${x}" style="background:${x}" aria-label="${x}"></button>`).join('');
 $('#sw').onclick=e=>{const b=e.target.closest('[data-c]');if(!b)return;set($('#swt').value,b.dataset.c);render();sched()};
 if(window.EyeDropper){$('#eyed').hidden=false;$('#eyed').onclick=()=>{new EyeDropper().open().then(r=>{set($('#swt').value,r.sRGBHex);render();sched()}).catch(()=>{})}}}

/* FR-INTEGRATION (Task 594): the whole Share-tab machinery — the real-size pack preview,
   the community duplicate check and its fetch of the FR community index — is removed with
   the Share tab. */

/* easy regex builder */
const rxEsc=s=>s.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&');
function buildPat(){const ws=v('pw').split(/[,\n]/).map(s=>s.trim()).filter(Boolean);if(!ws.length)return;
 const parts=ws.map(w=>{let e=w.split(/\s+/).map(rxEsc).join(v('pws')?'[ ._-]?':'\\s');if(v('pwb')){if(/^\w/.test(w))e='\\b'+e;if(/\w$/.test(w))e+='\\b'}return e});
 $('#pat').value=(v('pwi')?'(?i)':'')+(parts.length>1?'(?:'+parts.join('|')+')':parts[0]);check();sched()}
['pw','pwb','pwi','pws'].forEach(id=>{$('#'+id).addEventListener('input',buildPat);$('#'+id).addEventListener('change',buildPat)});
/* undo, redo, surprise */
const hist=[],fut=[];let cur=null,hT=0;
const snap=()=>JSON.stringify(getAll());
function btns(){$('#undo').disabled=!hist.length;$('#redo').disabled=!fut.length}
function pushH(){clearTimeout(hT);const s=snap();if(s===cur)return;if(cur!==null){hist.push(cur);if(hist.length>60)hist.shift()}cur=s;fut.length=0;btns();try{localStorage.setItem('fr_cur',s)}catch(e){}}
function sched(){clearTimeout(hT);hT=setTimeout(pushH,450)}
document.querySelector('main').addEventListener('input',sched,true);document.querySelector('main').addEventListener('change',sched,true);
$('#undo').onclick=()=>{pushH();if(!hist.length)return;fut.push(cur);cur=hist.pop();setAll(JSON.parse(cur));btns();try{localStorage.setItem('fr_cur',cur)}catch(e){}};
$('#redo').onclick=()=>{pushH();if(!fut.length)return;hist.push(cur);cur=fut.pop();setAll(JSON.parse(cur));btns();try{localStorage.setItem('fr_cur',cur)}catch(e){}};
const hex=(h,s,l)=>{s/=100;l/=100;const k=n=>(n+h/30)%12,a=s*Math.min(l,1-l),f=n=>l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));return '#'+[f(0),f(8),f(4)].map(x=>Math.round(x*255).toString(16).padStart(2,'0')).join('')};
const pk=a=>a[Math.floor(Math.random()*a.length)];
$('#rnd').onclick=()=>{const h=Math.random()*360,h2=(h+40+Math.random()*100)%360,l1=32+Math.random()*26,l2=16+Math.random()*30,s=65+Math.random()*30,light=l1>52;
 const o={tr:0,bgo:100,tow:0,bg1:hex(h,s,l1),bg2:hex(h2,s,l2),gd:pk(['none','h','v','d','h','v']),fg:light?'#14161b':'#ffffff',bw:pk([0,0,4,6,8]),bc:pk(['#ffffff',light?'#14161b':'#ffffff',hex(h,s,75)]),gl:pk([0,1]),sh:light?0:1,rd:pk([24,60,90,90,120])};
 setD(o);render();pushH()};
/* saved badges (this browser only) */
const DK='fr_drafts',drafts=()=>{try{return JSON.parse(localStorage.getItem(DK)||'[]')}catch(e){return[]}};
const putD=l=>{try{localStorage.setItem(DK,JSON.stringify(l.slice(0,30)));return true}catch(e){toast('Could not save in this browser');return false}};
function thumb(){const c=document.createElement('canvas'),k=56/H;c.height=56;c.width=Math.max(1,Math.round($('#cv').width*k));c.getContext('2d').drawImage($('#cv'),0,0,c.width,c.height);return c.toDataURL('image/png')}
function mine(){const l=drafts();$('#minebox').hidden=!l.length;
 $('#mine').innerHTML=l.map(d=>`<div class="mc"><div class="mi"><img src="${d.t}" alt=""></div><div class="mn2">${esc(d.n)}</div><div class="bar"><button class="b2 sm pri" data-o="${d.id}">Open</button><button class="b2 sm" data-x="${d.id}">Delete</button></div></div>`).join('');
 $('#mine').querySelectorAll('[data-o]').forEach(b=>b.onclick=()=>{const d=drafts().find(x=>x.id===b.dataset.o);if(d){clearImg();setAll(d.s);pushH();toast('Opened. Keep editing.')}});
 $('#mine').querySelectorAll('[data-x]').forEach(b=>b.onclick=()=>{putD(drafts().filter(x=>x.id!==b.dataset.x));mine()})}
$('#savem').onclick=()=>{const s=getAll(),l=drafts();l.unshift({id:Date.now().toString(36),n:(v('txt').trim()||'Badge').slice(0,40),t:thumb(),s});if(putD(l)){mine();toast('Saved to My saved badges (Looks tab).')}};
mine();
/* keep the last design when the page is closed */
try{const s=localStorage.getItem('fr_cur');if(s)setAll(JSON.parse(s))}catch(e){}
/* FR-INTEGRATION (Task 594): the ?remix= community lane reached the removed Share-tab fields — retired with it. */
/* FR-INTEGRATION (Task 594): the parent Stream Badge app drives Save/Cancel and reads the
   design over the same-origin DOM. The uploaded image is the one thing the DOM cannot carry,
   so the decoded pixels are exposed as a PNG data URI (the caller applies its own size gate). */
if(window.parent!==window){window.FRDESIGNIMG=function(){if(!IMG)return null;try{const c=document.createElement('canvas');c.width=IMG.naturalWidth||IMG.width;c.height=IMG.naturalHeight||IMG.height;c.getContext('2d').drawImage(IMG,0,0);return c.toDataURL('image/png')}catch(e){return null}}}
render().then(()=>{cur=snap();btns()});
})();