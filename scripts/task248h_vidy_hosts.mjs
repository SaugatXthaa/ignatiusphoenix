import axios from 'axios';
const l=[1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580];
function murmur(e){e>>>=0;e^=e>>>16;e=Math.imul(e,2246822507)>>>0;e^=e>>>13;e=Math.imul(e,3266489909)>>>0;return(e^=e>>>16)>>>0}
function rotl(e,t){e>>>=0;if((t&=31)===0)return e>>>0;return(e<<t|e>>>32-t)>>>0}
function sched(seed,mediaId){const S=Array(61);const fnv=s=>{let t=2166136261;for(let i=0;i<s.length;i++)t=Math.imul(t^s.charCodeAt(i),16777619)>>>0;return murmur(t)};let s=murmur(fnv(seed)^murmur(mediaId>>>0^2654435769))>>>0;for(let e=0;e<8;e++){const slot=s%61;s=rotl(s+2654435769>>>0,7+(7&e));S[slot]=(s^murmur(s))>>>0;s=murmur(s+slot>>>0)}return{S,acc:murmur(2779096485^s)>>>0}}
function ks(sc,len){const out=new Uint8Array(len);let e=0,g=0;const{S}=sc;while(e<len){const d=sc.acc%61,r=0-Number(d in S),i=S[d]>>>0,s2=(i^Math.imul(2654435769,g+1))>>>0,a=sc.acc;let lv=((a^s2)>>>0|(a&s2&r)>>>0)>>>0;lv=(rotl(lv+a>>>0,31&d)^rotl(a,31&Math.imul(d,7)))>>>0;const t=murmur(lv+2654435769>>>0);S[d]=t>>>0;sc.acc=t;const v=t>>>0;out[e++]=255&v;if(e<len)out[e++]=v>>>8&255;if(e<len)out[e++]=v>>>16&255;if(e<len)out[e++]=v>>>24&255;g++}return out}
function dec(p,seed,mediaId){const ct=new Uint8Array(Buffer.from(p.replace(/-/g,'+').replace(/_/g,'/').padEnd(4*Math.ceil(p.length/4),'='),'base64'));const k=ks(sched(seed,mediaId),ct.length);for(let i=0;i<ct.length;i++)ct[i]^=k[i];for(let i=0;i<4;i++)if(ct[i]!==[109,118,109,49][i])throw new Error('bad magic');return JSON.parse(Buffer.from(ct.subarray(4)).toString('utf8'))}
const API='https://api.wecollege.net';
const http=axios.create({timeout:25000,headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36','Referer':'https://vidy.st/'}});
const base={title:'Inception',mediaType:'movie',year:2010,episodeId:1,seasonId:1,tmdbId:27205,imdbId:'tt1375666'};
const out = {};
for (const city of ['seattle','reno','austin']) {
  try {
    const s = await http.get(`${API}/seed`,{params:{mediaId:27205}}).then(r=>r.data.seed);
    const body = await http.get(`${API}/${city}/sources`,{params:{...base,enc:'2',seed:s}}).then(r=>r.data);
    const j = dec(body,s,27205);
    out[city] = j;
    console.log(`[${city}]`, JSON.stringify(j.sources.map(x=>x.url.slice(0,120))));
    console.log(`   subs:`, JSON.stringify(j.subtitles).slice(0,400));
  } catch(e){ console.log(`[${city}] FAIL`, String(e.response?.status||'')+String(e.message).slice(0,80)); }
  await new Promise(r=>setTimeout(r,2500));
}
console.log('JSON_DUMP=' + JSON.stringify(out).slice(0, 3000));
