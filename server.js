const http=require("http"),fs=require("fs"),path=require("path");
const KEY=process.env.FINNHUB_API_KEY,PORT=process.env.PORT||3000,cache={};
async function quote(s){
  if(cache[s]&&Date.now()-cache[s].at<10000)return cache[s].data;
  const r=await fetch(`https://finnhub.io/api/v1/quote?symbol=${s}&token=${KEY}`);
  if(!r.ok)throw new Error("Finnhub "+r.status);
  const data=await r.json();cache[s]={at:Date.now(),data};return data;
}
// Trading bots: practice money only
const FILE=path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH||__dirname,"bots.json"),PASS=process.env.BOT_PASSWORD;
const INFO={trend:["Trend bot","Buys a call or put when SPY or QQQ moves 0.5% on the day"],dip:["Dip bot","Buys a call when SPY or QQQ is down 0.75% or more"],seller:["Premium seller","Sells one SPY put each morning and buys it back"],ants:["Ants bot","Needs 2 of 3 day-trading signals to agree. Risks about 1% per trade, stop 30%, target 60%, up to 2 trades a day, done after a loss"]};
let B={};
try{B=JSON.parse(fs.readFileSync(FILE))}catch(e){if(e.code!=="ENOENT")throw e}
for(const id in INFO)B[id]||={on:false,cash:100000,pos:null,last:"",log:[]};
const save=()=>fs.writeFileSync(FILE,JSON.stringify(B));
function N(x){const t=1/(1+.2316419*Math.abs(x)),p=.39894228*Math.exp(-x*x/2)*t*(.31938153+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));return x>0?1-p:p}
function price(sym,type,k,s,min){
  const v=sym==="SPY"?.16:.22,T=Math.max(960-min,5)/1440/365,d1=(Math.log(s/k)+(.04+v*v/2)*T)/(v*Math.sqrt(T)),d2=d1-v*Math.sqrt(T),D=k*Math.exp(-.04*T);
  return Math.max(.01,type==="C"?s*N(d1)-D*N(d2):D*N(-d2)-s*N(-d1));
}
function et(){const d=new Date(new Date().toLocaleString("en-US",{timeZone:"America/New_York"}));return{date:d.toDateString().slice(4),min:d.getHours()*60+d.getMinutes(),wd:d.getDay()}}
const spread=m=>Math.max(.01,m*.015);
let series={},seriesDate="",pred=null;
function ema(a,n){let e=a[0];for(const x of a)e+=(x-e)*2/(n+1);return e}
function analyze(s,d,min){
  const a=series[s],c=d.c,px=a.map(x=>x.c),open=a.filter(x=>x.min<585),full=open.length>=5&&open[0].min<=573;
  const sig=[["Day change",Math.abs(d.dp)<.2?0:Math.sign(d.dp)],["9 and 21 average trend",px.length<21?null:Math.sign(ema(px,9)-ema(px,21))],
    ["Opening range breakout",!full||min<585?null:c>Math.max(...open.map(x=>x.c))?1:c<Math.min(...open.map(x=>x.c))?-1:0]];
  const score=sig.reduce((t,x)=>t+(x[1]||0),0),v=s==="SPY"?.16:.22,T=Math.max(960-min,5)/1440/365,k=Math.round(c);
  const chance=type=>{const m=price(s,type,k,c,min),be=type==="C"?k+m+spread(m):k-m-spread(m),z=(Math.log(c/be)-v*v*T/2)/(v*Math.sqrt(T));return Math.round(100*N(type==="C"?z:-z))};
  return{sym:s,k,score,lean:score>=2?"Calls":score<=-2?"Puts":"No trade",call:chance("C"),put:chance("P"),signals:sig};
}
async function tick(){
  const t=et();if(t.wd===0||t.wd===6||t.min<570||t.min>=960)return;
  const q={};
  for(const s of["SPY","QQQ"]){const d=await quote(s);if(!d.c||Date.now()/1000-d.t>600)return;q[s]=d} // stale means holiday or early close
  if(seriesDate!==t.date){series={SPY:[],QQQ:[]};seriesDate=t.date}
  for(const s in q){const a=series[s];if(a.length&&a[a.length-1].min===t.min)a[a.length-1].c=q[s].c;else a.push({min:t.min,c:q[s].c})}
  pred={at:Date.now(),list:["SPY","QQQ"].map(s=>analyze(s,q[s],t.min))};
  if(t.min<585)return;
  for(const id in B){
    const b=B[id],p=b.pos,note=x=>{b.log.unshift(`${t.date}: ${x}`);b.log.length=Math.min(b.log.length,30)};
    if(p){
      const m=price(p.sym,p.type,p.k,q[p.sym].c,t.min),out=Math.max(.01,m-p.side*spread(m));
      p.now=out;
      const n=p.qty||1,hit=id==="ants"?out>=p.entry*1.6||out<=p.entry*.7:p.side>0?out>=p.entry*1.5||out<=p.entry*.6:out<=p.entry*.5||out>=p.entry*2;
      if(hit||t.min>=945||p.date!==t.date){
        const gain=(out-p.entry)*100*p.side*n;b.cash+=p.side*out*100*n;b.trades=(b.trades||0)+1;if(gain>0)b.wins=(b.wins||0)+1;else b.lost=t.date;b.pos=null;
        note(`Closed ${p.sym} ${p.k} ${p.type==="C"?"call":"put"} at $${out.toFixed(2)}, ${gain<0?"lost":"made"} $${Math.abs(gain).toFixed(2)}`);
      }
      continue;
    }
    if(!b.on||t.min>=900||(id==="ants"?b.lost===t.date||(b.last===t.date&&b.count>=2):b.last===t.date))continue;
    let sym="SPY",type="C",side=1;
    if(id==="trend"){sym=Math.abs(q.QQQ.dp)>Math.abs(q.SPY.dp)?"QQQ":"SPY";if(Math.abs(q[sym].dp)<.5)continue;type=q[sym].dp>0?"C":"P"}
    if(id==="dip"){sym=q.QQQ.dp<q.SPY.dp?"QQQ":"SPY";if(q[sym].dp>-.75)continue}
    if(id==="ants"){const best=[...pred.list].sort((x,y)=>Math.abs(y.score)-Math.abs(x.score))[0];if(best.lean==="No trade")continue;sym=best.sym;type=best.lean==="Calls"?"C":"P"}
    if(id==="seller"){if(t.min>660)continue;type="P";side=-1}
    const k=side>0?Math.round(q[sym].c):Math.floor(q[sym].c*.997),m=price(sym,type,k,q[sym].c,t.min),entry=Math.max(.01,m+side*spread(m));
    const qty=id==="ants"?Math.min(Math.floor(1000/(entry*30)),Math.floor(5000/(entry*100))):1;
    if(qty<1)continue;
    b.cash-=side*entry*100*qty;b.pos={sym,type,k,side,qty,entry,now:entry,date:t.date};b.count=b.last===t.date?b.count+1:1;b.last=t.date;
    note(`${side>0?"Bought":"Sold"} ${qty} × ${sym} ${k} ${type==="C"?"call":"put"} expiring today at $${entry.toFixed(2)}`);
  }
  save();
}
setInterval(()=>tick().catch(e=>console.error("bots:",e.message)),20000);
const view=()=>Object.entries(B).map(([id,b])=>({id,name:INFO[id][0],rule:INFO[id][1],on:b.on,pos:b.pos,log:b.log.slice(0,5),value:b.cash+(b.pos?b.pos.side*b.pos.now*100*(b.pos.qty||1):0),trades:b.trades||0,wins:b.wins||0}));

http.createServer(async(req,res)=>{
  const u=new URL(req.url,"http://x");
  const send=(code,type,body)=>{res.writeHead(code,{"Content-Type":type});res.end(body)};
  if(u.pathname==="/api/quote"){
    const s=u.searchParams.get("symbol");
    if(!["SPY","QQQ"].includes(s))return send(400,"application/json","{}");
    try{send(200,"application/json",JSON.stringify(await quote(s)))}catch(e){console.error(e.message);send(502,"application/json","{}")}
    return;
  }
  if(u.pathname==="/api/predict")return send(200,"application/json",JSON.stringify(pred&&Date.now()-pred.at<120000?pred.list:null));
  if(u.pathname==="/api/bots"){
    if(req.method==="POST"){
      if(!PASS||req.headers["x-bot-password"]!==PASS)return send(403,"application/json","{}");
      const b=B[u.searchParams.get("id")];if(!b)return send(400,"application/json","{}");
      b.on=!b.on;save();
    }
    return send(200,"application/json",JSON.stringify(view()));
  }
  if(u.pathname==="/")return send(200,"text/html; charset=utf-8",fs.readFileSync(path.join(__dirname,"index.html")));
  send(404,"text/plain","Not found");
}).listen(PORT,"0.0.0.0",()=>console.log("Listening on "+PORT));
