const http=require("http"),fs=require("fs"),path=require("path");
const KEY=process.env.FINNHUB_API_KEY,PORT=process.env.PORT||3000,cache={};
async function quote(s){
  if(cache[s]&&Date.now()-cache[s].at<10000)return cache[s].data;
  const r=await fetch(`https://finnhub.io/api/v1/quote?symbol=${s}&token=${KEY}`);
  if(!r.ok)throw new Error("Finnhub "+r.status);
  const data=await r.json();cache[s]={at:Date.now(),data};return data;
}
http.createServer(async(req,res)=>{
  const u=new URL(req.url,"http://x");
  const send=(code,type,body)=>{res.writeHead(code,{"Content-Type":type});res.end(body)};
  if(u.pathname==="/api/quote"){
    const s=u.searchParams.get("symbol");
    if(!["SPY","QQQ"].includes(s))return send(400,"application/json","{}");
    try{send(200,"application/json",JSON.stringify(await quote(s)))}catch(e){console.error(e.message);send(502,"application/json","{}")}
    return;
  }
  if(u.pathname==="/")return send(200,"text/html; charset=utf-8",fs.readFileSync(path.join(__dirname,"index.html")));
  send(404,"text/plain","Not found");
}).listen(PORT,"0.0.0.0",()=>console.log("Listening on "+PORT));
