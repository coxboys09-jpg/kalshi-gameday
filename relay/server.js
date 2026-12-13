// Read-only Kalshi market-data relay for the Kalshi Game Day tracker. GET only, public Kalshi data only, no logins, no trading.
// Tracks any number of SPORTS tickers (multivariate parlays, single markets, or whole events). New tickers arrive through an ntfy "request" topic
// that the web page posts to; settled tickers are frozen and dropped after 3 days. /bundle feeds publish.sh.
const http = require("http");
const fs = require("fs");
const API = "https://api.elections.kalshi.com/trade-api/v2";
const DEFAULT_T = "KXMVECROSSCATEGORY-S2026SUTSVBHWFX3YBQWY-7ZOAXSGFP";
const TOPIC = "kgd-jeff-ec3fa90b2650";
const REQ_URL = "https://ntfy.sh/"+TOPIC+"-req/json?poll=1&since=3h";
const STORE = process.env.STORE||(__dirname+"/tickers.json");
const SERIES = ["KXNFLTD","KXNFLFIRSTTD"];
const FROZEN_MS = 3*86400000, INVALID_MS = 3600000;
const H = {}; // market ticker -> [[t, ask]]
const num = v => (v===undefined||v===null||v==="") ? null : Number(v);
let T = {};   // ticker -> {added,seen,status:"pending"|"active"|"settled"|"invalid",kind,title,legs:[{t,ev,side}],etitles:{},err,settledAt,final}
try{ T = JSON.parse(fs.readFileSync(STORE,"utf8")); }catch(e){}
if(!T[DEFAULT_T]) T[DEFAULT_T] = {added:Date.now(),seen:Date.now(),status:"pending"};
const save = () => { try{ fs.writeFileSync(STORE+".tmp",JSON.stringify(T)); fs.renameSync(STORE+".tmp",STORE); }catch(e){ console.error("save",String(e)); } };
const snaps = {}; // ticker -> latest snapshot
let common = { ok:false, ts:0, error:"starting" };
async function get(path){
  const r = await fetch(API+path, {headers:{"accept":"application/json"}, signal: AbortSignal.timeout(10000)});
  if(!r.ok){ const e=new Error(path.slice(0,70)+" -> "+r.status); e.status=r.status; throw e; }
  return r.json();
}
function slim(m){
  return { t:m.ticker, ev:m.event_ticker, title:m.yes_sub_title||m.title,
    bid:num(m.yes_bid_dollars), ask:num(m.yes_ask_dollars), last:num(m.last_price_dollars),
    result:m.result||"", status:m.status||"" };
}
function trend(t, ask, now, mins){
  const h = H[t]; if(!h||ask==null) return null;
  const cut = now - mins*60000; let ref=null;
  for(const [ts,a] of h){ if(ts<=cut) ref=a; else break; }
  if(ref==null) ref = h[0][0] < now-45000 ? h[0][1] : null;
  return ref==null ? null : +(ask-ref).toFixed(4);
}
async function getMarkets(tickers){
  const out=[]; for(let i=0;i<tickers.length;i+=40){ const j=await get("/markets?tickers="+tickers.slice(i,i+40).join(",")+"&limit=100"); out.push(...j.markets); } return out;
}
const evCache = {};
async function getEvent(et){
  if(evCache[et]) return evCache[et];
  const j = await get("/events/"+et); evCache[et] = { cat:j.event.category, title:j.event.title, sub:j.event.sub_title }; return evCache[et];
}
async function resolve(tk){
  const e = T[tk]; e.err = null;
  try{
    let m=null; try{ m=(await get("/markets/"+tk)).market; }catch(x){ if(x.status!==404) throw x; }
    let kind, legs, title;
    if(m && Array.isArray(m.mve_selected_legs) && m.mve_selected_legs.length){
      kind="parlay"; legs=m.mve_selected_legs.map(x=>({t:x.market_ticker,ev:x.event_ticker,side:x.side||"yes"})); title=m.mve_selected_legs.length+"-leg parlay";
    }else if(m){ kind="market"; legs=[{t:m.ticker,ev:m.event_ticker,side:"yes"}]; title=m.yes_sub_title||m.title; }
    else{
      const j=await get("/markets?event_ticker="+tk+"&limit=200");
      if(!j.markets.length) throw new Error("Kalshi doesn't know that ticker. Check the spelling, or paste the full Kalshi link.");
      kind="event"; legs=j.markets.map(x=>({t:x.ticker,ev:x.event_ticker,side:"yes"})); title=tk;
    }
    const evs=[...new Set(legs.map(l=>l.ev))].slice(0,60);
    const info = await Promise.all(evs.map(getEvent));
    const bad = info.findIndex(i=>i.cat!=="Sports");
    if(bad>=0) throw new Error("That ticker isn't a sports market ("+evs[bad]+" is "+info[bad].cat+"). Sports only for now.");
    e.etitles = {}; evs.forEach((x,i)=>e.etitles[x]=info[i].title);
    if(kind==="event"||kind==="market") title = info[0].title + (kind==="market"&&m?" · "+(m.yes_sub_title||""):"");
    Object.assign(e,{kind,legs,title,status:"active",resolvedAt:Date.now()});
  }catch(x){
    if(x.status && x.status>=500 || /fetch failed|timeout|aborted/i.test(String(x))) { e.err=String(x.message||x); return; } // transient: retry next cycle
    e.status="invalid"; e.err=String(x.message||x); e.invalidAt=Date.now();
  }
  save();
}
function isSettledMarket(m){ return m.result==="yes"||m.result==="no"||/^(settled|finalized|determined)$/.test(m.status||""); }
async function pollTicker(tk, now){
  const e=T[tk];
  if(e.status==="pending"){ await resolve(tk); }
  if(e.status==="invalid"){ snaps[tk]={ok:false,ts:now,ticker:tk,error:e.err||"invalid"}; return; }
  if(e.status==="settled"){ if(e.final) snaps[tk]=e.final; return; }
  if(e.status!=="active"){ if(e.err) snaps[tk]={ok:false,ts:now,ticker:tk,error:e.err,retrying:true}; return; }
  let pm=null, ms=[];
  if(e.kind==="parlay"){ const [p,l]=await Promise.all([get("/markets/"+tk), getMarkets(e.legs.map(x=>x.t))]); pm=p.market; ms=l; }
  else if(e.kind==="market"){ ms=await getMarkets([tk]); pm=ms[0]||null; }
  else { ms=(await get("/markets?event_ticker="+tk+"&limit=200")).markets; }
  const by={}; ms.forEach(m=>by[m.ticker]=m);
  const sideOf={}; (e.legs||[]).forEach(l=>sideOf[l.t]=l.side);
  const legs=[];
  for(const m of ms){
    const s=slim(m); const h=H[s.t]||(H[s.t]=[]);
    if(s.ask!=null){ h.push([now,s.ask]); while(h.length&&h[0][0]<now-40*60000) h.shift(); }
    s.d5=trend(s.t,s.ask,now,5); s.d15=trend(s.t,s.ask,now,15);
    s.side=sideOf[s.t]||"yes"; s.etitle=(e.etitles||{})[s.ev]||""; s.close=m.close_time||"";
    legs.push(s);
  }
  if(e.kind==="parlay"&&e.legs){ // keep the original leg order
    const ord={}; e.legs.forEach((l,i)=>ord[l.t]=i); legs.sort((a,b)=>ord[a.t]-ord[b.t]);
  }
  const parlay = pm ? slim(pm) : null; if(parlay) parlay.legsDone=null;
  const snap={ ok:true, ts:now, ticker:tk, kind:e.kind, title:e.title, legs, parlay };
  snaps[tk]=snap;
  const done = e.kind==="parlay" ? !!(pm && isSettledMarket(pm)) : (legs.length>0 && legs.every(isSettledMarket));
  if(done){ e.status="settled"; e.settledAt=now; snap.settled=true; e.final=snap; save(); }
}
async function pollReq(){
  try{
    const r = await fetch(REQ_URL,{signal:AbortSignal.timeout(10000)}); if(!r.ok) return;
    const txt = await r.text(); const now=Date.now(); let ch=false;
    for(const line of txt.split("\n")){
      if(!line.trim()) continue; let m; try{ m=JSON.parse(line) }catch(e){ continue }
      if(m.event!=="message"||seenMsg.has(m.id)) continue; seenMsg.add(m.id);
      const tk=String(m.message||"").trim().toUpperCase();
      if(!/^[A-Z0-9][A-Z0-9._-]{5,119}$/.test(tk)) continue;
      if(!T[tk]){ T[tk]={added:now,seen:now,status:"pending"}; ch=true; console.log(new Date().toISOString(),"new ticker",tk); }
      else { T[tk].seen=now; if(T[tk].status==="invalid"){ T[tk].status="pending"; ch=true; } }
    }
    if(ch) save();
  }catch(e){ console.error(new Date().toISOString(),"req",String(e)); }
}
const seenMsg = new Set();
function dayCodes(){
  const d=new Date(), f=n=>new Date(d.getTime()+n*86400000).toLocaleDateString("en-US",{timeZone:"America/Chicago",year:"2-digit",month:"short",day:"2-digit"}); // "Dec 13, 26"
  const code=s=>{const m=/^(\w{3}) (\d\d), (\d\d)$/.exec(s);return m?m[3]+m[1].toUpperCase()+m[2]:null};
  const set=new Set([code(f(0))]);
  for(const tk in T){ const e=T[tk]; if(e.status==="active") for(const l of e.legs||[]){ const m=/^KXNFL[A-Z]*-(\d\d[A-Z]{3}\d\d)/.exec(l.ev||""); if(m) set.add(m[1]); } }
  return set;
}
async function poll(){
  const now = Date.now();
  try{
    for(const tk of Object.keys(T)){ // housekeeping
      const e=T[tk];
      if(e.status==="settled"&&now-e.settledAt>FROZEN_MS){ delete T[tk]; delete snaps[tk]; save(); }
      else if(e.status==="invalid"&&now-e.invalidAt>INVALID_MS&&tk!==DEFAULT_T){ delete T[tk]; delete snaps[tk]; save(); }
    }
    const act = Object.keys(T);
    await Promise.all(act.map(tk=>pollTicker(tk,now).catch(x=>{ console.error(new Date().toISOString(),tk.slice(0,30),String(x)); if(snaps[tk]) snaps[tk]={...snaps[tk],stale:true}; })));
    const days=dayCodes(), board=[];
    for(const s of SERIES){
      let cursor="";
      for(let i=0;i<8;i++){
        const j = await get("/markets?series_ticker="+s+"&status=open&limit=1000"+(cursor?"&cursor="+cursor:""));
        for(const m of j.markets){ const d=(m.event_ticker.split("-")[1]||"").slice(0,7); if(days.has(d)) board.push(m); }
        cursor=j.cursor; if(!cursor||!j.markets.length) break;
      }
    }
    const out=[];
    for(const m of board){
      const s=slim(m); const h=H[s.t]||(H[s.t]=[]);
      if(s.ask!=null){ h.push([now,s.ask]); while(h.length&&h[0][0]<now-40*60000) h.shift(); }
      s.d5=trend(s.t,s.ask,now,5); s.d15=trend(s.t,s.ask,now,15);
      if(s.ask!=null&&s.ask>=0.02&&s.ask<=0.65) out.push(s);
    }
    const dflt = snaps[DEFAULT_T];
    common = { ok:true, ts:now, espn:E, parlay:dflt&&dflt.parlay||null, series:SERIES,
      markets: out.concat((dflt&&dflt.legs||[]).filter(l=>!out.some(o=>o.t===l.t))) };
  }catch(e){ common = { ...common, ok:false, error:String(e), errTs:now }; console.error(new Date().toISOString(), String(e)); }
}
function bundle(){
  const tickers={}; for(const tk in snaps) tickers[tk]=snaps[tk];
  return { common, tickers };
}
(async()=>{ await pollReq(); await poll(); setInterval(poll, 15000); setInterval(pollReq, 20000); })();
http.createServer((req,res)=>{
  const h = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,OPTIONS","Cache-Control":"no-store"};
  if(req.method==="OPTIONS"){ res.writeHead(204,h); return res.end(); }
  const u = req.url.split("?")[0];
  if(req.method==="GET" && u==="/kalshi"){ res.writeHead(200,{...h,"Content-Type":"application/json"}); return res.end(JSON.stringify(common)); }
  if(req.method==="GET" && u==="/bundle"){ res.writeHead(200,{...h,"Content-Type":"application/json"}); return res.end(JSON.stringify(bundle())); }
  if(req.method==="GET" && u==="/health"){ res.writeHead(200,{...h,"Content-Type":"text/plain"}); return res.end("ok "+common.ts+" "+Object.keys(T).length+" tickers"); }
  res.writeHead(404,h); res.end("not found");
}).listen(+process.env.PORT||8787,"127.0.0.1",()=>console.log("relay up"));

// ---- ESPN relay (iOS in-app browsers can't fetch ESPN directly). NFL only. ----
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/";
const K2E = {JAC:"JAX",WAS:"WSH"}, E2K = {JAX:"JAC",WSH:"WAS"};
const kk = c => E2K[c]||c;
const lastName = s => (s||"").toLowerCase().replace(/[.'’]/g,"").replace(/\b(jr|sr|ii|iii|iv)\b/g,"").trim().split(/\s+/).pop();
const KEEPCAT = new Set(["receiving","rushing","kickReturns","puntReturns","passing","interceptions","defensive"]);
let E = { at:0, games:{}, sums:{} };
async function espnGet(p){ const r = await fetch(ESPN+p,{headers:{"user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36","accept":"application/json"},signal:AbortSignal.timeout(10000)}); if(!r.ok) throw new Error("espn "+p.slice(0,30)+" "+r.status); return r.json(); }
// every tracked NFL player-TD leg -> {ab (ESPN team abbreviation), last name}, and every game any tracked NFL leg is in
function tracked(g){
  const players=[], gameIds=new Set();
  for(const tk in T){ const e=T[tk]; if(e.status!=="active") continue;
    for(const l of e.legs||[]){
      const parts=l.t.split("-"); if(!/^KXNFL/.test(parts[0])) continue;
      const evc=(l.ev.split("-")[1]||"").slice(7);
      const gm=Object.values(g).find(x=>kk(x.away.ab)+kk(x.home.ab)===evc); if(!gm) continue;
      gameIds.add(gm.id);
      if(!/^KXNFL(FIRST)?TD$/.test(parts[0])) continue;
      const code=parts[2]||""; let best=null;
      for(const t of [gm.away,gm.home]){ if((code.startsWith(kk(t.ab))||code.startsWith(t.ab))&&(!best||t.ab.length>best.ab.length)) best=t; }
      const nm=(snaps[tk]&&snaps[tk].legs||[]).find(x=>x.t===l.t);
      if(best&&nm) players.push({ab:best.ab,last:lastName(String(nm.title||"").replace(/: \d+\+$/,""))});
    } }
  return {players,gameIds};
}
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
    const {players,gameIds} = tracked(g);
    const ids = Object.values(g).filter(x=>x.state!=="pre" && gameIds.has(x.id)).map(x=>x.id);
    await Promise.all(ids.map(async id=>{
      if(E.games[id] && E.games[id].state==="post" && g[id].state==="post" && sums[id]) return; // final already captured
      try{
        const sm = await espnGet("summary?event="+id);
        const tabs = new Set(players.map(p=>p.ab));
        const out = ((sm.boxscore&&sm.boxscore.players)||[]).filter(t=>tabs.has(t.team.abbreviation)).map(t=>{
          const lasts = players.filter(x=>x.ab===t.team.abbreviation).map(x=>x.last);
          return { team:{abbreviation:t.team.abbreviation}, statistics:(t.statistics||[]).filter(c=>KEEPCAT.has(c.name)).map(c=>({name:c.name,labels:c.labels,
            athletes:(c.athletes||[]).filter(a=>lasts.includes(lastName(a.athlete&&a.athlete.displayName))).map(a=>({athlete:{displayName:a.athlete.displayName},stats:a.stats}))})).filter(c=>c.athletes.length) };
        });
        const scoringPlays = (sm.scoringPlays||[]).filter(p=>/touchdown/i.test(((p.type&&p.type.text)||"")+" "+(p.text||""))).map(p=>({type:{text:p.type&&p.type.text},text:p.text,team:{abbreviation:p.team&&p.team.abbreviation}}));
        sums[id] = { boxscore:{players:out}, scoringPlays, at:Date.now() };
      }catch(e){ console.error(new Date().toISOString(), String(e)); }
    }));
    E = { at:Date.now(), games:g, sums };
  }catch(e){ console.error(new Date().toISOString(), String(e)); }
}
pollEspn(); setInterval(pollEspn, 15000);
