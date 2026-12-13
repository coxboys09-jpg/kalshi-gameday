// Decides whether the current relay bundle is worth pushing. Usage: node should_push.js <bundle.json> <last_pushed_state.json>
// Prints a short reason and exits 0 to push; exits 1 to skip. Triggers: new ticker, result/status change, 2c+ move in a leg's bid/ask midpoint or
// the main price (parlays: also a 25% relative move), score/game-state change, or a 5-minute heartbeat.
const fs=require("fs");
const HEARTBEAT=5*60*1000, MOVE=0.02;
const b=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
if(!b.common||!b.common.ok){process.exit(1)}
function state(b){
  const s={ts:b.common.ts,tk:{},games:{}};
  const g=(b.common.espn&&b.common.espn.games)||{};
  for(const id in g){const x=g[id];s.games[id]=x.state+"|"+x.away.score+"-"+x.home.score}
  for(const k in b.tickers){const t=b.tickers[k];
    if(!t.ok){s.tk[k]={err:String(t.error||"")};continue}
    const o={legs:{},parlay:null,n:(t.legs||[]).length};
    (t.legs||[]).forEach(l=>{o.legs[l.t]={bid:l.bid??null,ask:l.ask??null,result:l.result||"",status:l.status||""}});
    const p=t.parlay;if(p)o.parlay={bid:p.bid??null,ask:p.ask??null,last:p.last??null,result:p.result||"",status:p.status||"",legsDone:p.legsDone??null};
    o.settled=!!t.settled;s.tk[k]=o}
  return s;
}
const cur=state(b);
let old=null;try{old=JSON.parse(fs.readFileSync(process.argv[3],"utf8"))}catch(e){}
function out(r){fs.writeFileSync(process.argv[3]+".pending",JSON.stringify(cur));console.log(r);process.exit(0)}
if(!old||!old.tk)out("first snapshot");
if(Date.now()-old.ts>=HEARTBEAT)out("heartbeat");
const mv=(a,c)=>(a==null)!==(c==null)||(a!=null&&Math.abs(a-c)>=MOVE-1e-9);
const md=x=>x.bid!=null&&x.ask!=null&&x.ask>0?(x.bid+x.ask)/2:(x.bid??null);
const rel=(a,c)=>a!=null&&c!=null&&Math.max(a,c)>0&&Math.abs(a-c)/Math.max(a,c)>=0.25&&Math.abs(a-c)>=0.0001;
for(const k in cur.tk){const n=cur.tk[k],o=old.tk[k];
  if(!o)out("new ticker "+k.slice(0,40));
  if(n.err!==undefined||o.err!==undefined){if(n.err!==o.err)out("ticker error "+k.slice(0,30));continue}
  if(n.n!==o.n||n.settled!==o.settled)out("ticker changed "+k.slice(0,30));
  for(const t in n.legs){const a=o.legs[t]||{},c=n.legs[t];
    if(!o.legs[t])out("new leg "+t);
    if(a.result!==c.result||a.status!==c.status)out("result "+t);
    if(mv(md(a),md(c)))out("price "+t+" "+a.bid+"/"+a.ask+" -> "+c.bid+"/"+c.ask)}
  const pa=o.parlay,pb=n.parlay;
  if((pa==null)!==(pb==null))out("parlay appeared "+k.slice(0,30));
  if(pa&&pb){
    if(pa.result!==pb.result||pa.status!==pb.status||pa.legsDone!==pb.legsDone)out("parlay result "+k.slice(0,30));
    if(mv(pa.bid,pb.bid)||mv(pa.last,pb.last)||rel(pa.bid,pb.bid)||rel(pa.last,pb.last))out("parlay price "+pa.bid+" -> "+pb.bid)}
}
for(const id in cur.games)if(old.games[id]!==cur.games[id])out("game "+id+" "+(old.games[id]||"")+" -> "+cur.games[id]);
process.exit(1);
