// Read-only Kalshi market-data relay for the Kalshi Game Day app. GET only, public Kalshi data only, no logins, no trading.
const http = require("http");
const API = "https://api.elections.kalshi.com/trade-api/v2";
const PARLAY = "KXMVECROSSCATEGORY-S2026SUTSVBHWFX3YBQWY-7ZOAXSGFP";
const LEGS = [
"KXNFLTD-26DEC13ATLCLE-CLEKCONCEPCION1-1","KXNFLTD-26DEC13BUFGB-BUFJCOOK4-1","KXNFLTD-26DEC13BUFGB-GBMGOLDEN0-1",
"KXNFLTD-26DEC13CHIMIA-CHIRODUNZE15-1","KXNFLTD-26DEC13KCCIN-KCJDOWNS2-1","KXNFLTD-26DEC13LARSF-SFMEVANS5-1",
"KXNFLTD-26DEC13NOCAR-CARCHUBBARD30-1","KXNFLTD-26DEC13NYGSEA-SEAABARNER88-1","KXNFLTD-26DEC13TBBAL-TBBIRVING7-1","KXNFLTD-26DEC13TENDET-DETSLAPORTA87-1"];
const SERIES = ["KXNFLTD","KXNFLFIRSTTD"];
const DAY = "26DEC13";
const H = {}; // ticker -> [[t, ask]]
let snap = { ok:false, ts:0, error:"starting" };
const num = v => (v===undefined||v===null||v==="") ? null : Number(v);
async function get(path){
  const r = await fetch(API+path, {headers:{"accept":"application/json"}, signal: AbortSignal.timeout(10000)});
  if(!r.ok) throw new Error(path.slice(0,60)+" -> "+r.status);
  return r.json();
}
function slim(m){
  return { t:m.ticker, ev:m.event_ticker, title:m.yes_sub_title, sub:m.no_sub_title,
    bid:num(m.yes_bid_dollars), ask:num(m.yes_ask_dollars), last:num(m.last_price_dollars), prev:num(m.previous_price_dollars),
    vol:num(m.volume_fp), vol24:num(m.volume_24h_fp), oi:num(m.open_interest_fp), status:m.status, result:m.result||"" };
}
function trend(t, ask, now, mins){
  const h = H[t]; if(!h||ask==null) return null;
  const cut = now - mins*60000; let ref=null;
  for(const [ts,a] of h){ if(ts<=cut) ref=a; else break; }
  if(ref==null) ref = h[0][0] < now-45000 ? h[0][1] : null;
  return ref==null ? null : +(ask-ref).toFixed(4);
}
async function poll(){
  const now = Date.now();
  try{
    const [p, legs] = await Promise.all([
      get("/markets/"+PARLAY),
      get("/markets?tickers="+LEGS.join(",")+"&limit=20")
    ]);
    const board = [];
    for(const s of SERIES){
      let cursor="";
      for(let i=0;i<8;i++){
        const j = await get("/markets?series_ticker="+s+"&status=open&limit=1000"+(cursor?"&cursor="+cursor:""));
        for(const m of j.markets) if(m.event_ticker.includes(DAY)) board.push(m);
        cursor=j.cursor; if(!cursor||!j.markets.length) break;
      }
    }
    const all = new Map();
    for(const m of board) all.set(m.ticker, m);
    for(const m of legs.markets) all.set(m.ticker, m);
    const out = [];
    for(const m of all.values()){
      const s = slim(m);
      const h = H[s.t] || (H[s.t]=[]);
      if(s.ask!=null){ h.push([now,s.ask]); while(h.length && h[0][0] < now-40*60000) h.shift(); }
      s.d5 = trend(s.t,s.ask,now,5); s.d15 = trend(s.t,s.ask,now,15);
      out.push(s);
    }
    const pm = slim(p.market);
    pm.legsDone = null;
    snap = { ok:true, ts:now, parlay:pm, series:SERIES, markets: out.filter(m=> LEGS.includes(m.t) || (m.ask!=null && m.ask>0 && m.ask<=0.40)) };
  }catch(e){ snap = { ...snap, ok:false, error:String(e), errTs:now }; console.error(new Date().toISOString(), String(e)); }
}
poll(); setInterval(poll, 15000);
http.createServer((req,res)=>{
  const h = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,OPTIONS","Cache-Control":"no-store"};
  if(req.method==="OPTIONS"){ res.writeHead(204,h); return res.end(); }
  const u = req.url.split("?")[0];
  if(req.method==="GET" && u==="/kalshi"){ res.writeHead(200,{...h,"Content-Type":"application/json"}); return res.end(JSON.stringify(snap)); }
  if(req.method==="GET" && u==="/health"){ res.writeHead(200,{...h,"Content-Type":"text/plain"}); return res.end("ok "+snap.ts); }
  res.writeHead(404,h); res.end("not found");
}).listen(8787,"127.0.0.1",()=>console.log("relay on 8787"));
