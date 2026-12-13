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
  return { t:m.ticker, ev:m.event_ticker, title:m.yes_sub_title,
    bid:num(m.yes_bid_dollars), ask:num(m.yes_ask_dollars), last:num(m.last_price_dollars),
    result:m.result||"" };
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
    snap = { ok:true, ts:now, espn:E, parlay:pm, series:SERIES, markets: out.filter(m=> LEGS.includes(m.t) || (m.ask!=null && m.ask>=0.02 && m.ask<=0.30)) };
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

// ---- ESPN relay (iOS in-app browsers can't fetch ESPN directly) ----
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/";
const LEGP = [["CLE","KC Concepcion Jr."],["BUF","James Cook III"],["GB","Matthew Golden"],["CHI","Rome Odunze"],["KC","Josh Downs"],["SF","Mike Evans"],["CAR","Chuba Hubbard"],["SEA","AJ Barner"],["TB","Bucky Irving"],["DET","Sam LaPorta"]];
const LEGTEAMS = new Set(LEGP.map(x=>x[0]));
const lastName = s => (s||"").toLowerCase().replace(/[.'’]/g,"").replace(/\b(jr|sr|ii|iii|iv)\b/g,"").trim().split(/\s+/).pop();
const LEGLAST = LEGP.map(x=>[x[0], lastName(x[1])]);
const KEEPCAT = new Set(["receiving","rushing","kickReturns","puntReturns","passing","interceptions","defensive"]);
let E = { at:0, games:{}, sums:{} };
async function espnGet(p){ const r = await fetch(ESPN+p,{headers:{"user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36","accept":"application/json"},signal:AbortSignal.timeout(10000)}); if(!r.ok) throw new Error("espn "+p.slice(0,30)+" "+r.status); return r.json(); }
async function pollEspn(){
  try{
    const sb = await espnGet("scoreboard?limit=100");
    const g = {};
    for(const e of sb.events||[]){
      const c=e.competitions[0]; let home,away; for(const t of c.competitors){ if(t.homeAway==="home") home=t; else away=t; }
      const sit=c.situation||null;
      g[e.id]={id:e.id,date:e.date,state:e.status.type.state,name:e.status.type.name,detail:e.status.type.shortDetail,period:e.status.period,clock:e.status.displayClock,
        home:{id:home.team.id,ab:home.team.abbreviation,score:+home.score||0,logo:home.team.logo},away:{id:away.team.id,ab:away.team.abbreviation,score:+away.score||0,logo:away.team.logo},
        sit:sit?{rz:!!sit.isRedZone,poss:sit.possession,dd:sit.downDistanceText||sit.shortDownDistanceText||"",pt:sit.possessionText||"",last:(sit.lastPlay&&sit.lastPlay.text)||""}:null};
    }
    const sums = {...E.sums};
    const ids = Object.values(g).filter(x=>x.state!=="pre" && (LEGTEAMS.has(x.home.ab)||LEGTEAMS.has(x.away.ab))).map(x=>x.id);
    await Promise.all(ids.map(async id=>{
      if(E.games[id] && E.games[id].state==="post" && g[id].state==="post" && sums[id]) return; // final already captured
      try{
        const sm = await espnGet("summary?event="+id);
        const players = ((sm.boxscore&&sm.boxscore.players)||[]).filter(t=>LEGTEAMS.has(t.team.abbreviation)).map(t=>{
          const lasts = LEGLAST.filter(x=>x[0]===t.team.abbreviation).map(x=>x[1]);
          return { team:{abbreviation:t.team.abbreviation}, statistics:(t.statistics||[]).filter(c=>KEEPCAT.has(c.name)).map(c=>({name:c.name,labels:c.labels,
            athletes:(c.athletes||[]).filter(a=>lasts.includes(lastName(a.athlete&&a.athlete.displayName))).map(a=>({athlete:{displayName:a.athlete.displayName},stats:a.stats}))})).filter(c=>c.athletes.length) };
        });
        const scoringPlays = (sm.scoringPlays||[]).filter(p=>/touchdown/i.test(((p.type&&p.type.text)||"")+" "+(p.text||""))).map(p=>({type:{text:p.type&&p.type.text},text:p.text,team:{abbreviation:p.team&&p.team.abbreviation}}));
        sums[id] = { boxscore:{players}, scoringPlays, at:Date.now() };
      }catch(e){ console.error(new Date().toISOString(), String(e)); }
    }));
    E = { at:Date.now(), games:g, sums };
  }catch(e){ console.error(new Date().toISOString(), String(e)); }
}
pollEspn(); setInterval(pollEspn, 15000);

