// Writes a relay bundle into the data-branch checkout: kalshi.json (common) and t/<TICKER>.json per ticker. Prints the common ts.
const fs=require("fs"),path=require("path");
const b=JSON.parse(fs.readFileSync(process.argv[2],"utf8")),dir=process.argv[3];
fs.mkdirSync(path.join(dir,"t"),{recursive:true});
fs.writeFileSync(path.join(dir,"kalshi.json.tmp"),JSON.stringify(b.common));fs.renameSync(path.join(dir,"kalshi.json.tmp"),path.join(dir,"kalshi.json"));
const keep=new Set();
for(const k in b.tickers){const f=k+".json";keep.add(f);fs.writeFileSync(path.join(dir,"t",f+".tmp"),JSON.stringify(b.tickers[k]));fs.renameSync(path.join(dir,"t",f+".tmp"),path.join(dir,"t",f))}
for(const f of fs.readdirSync(path.join(dir,"t")))if(!keep.has(f))fs.unlinkSync(path.join(dir,"t",f));
console.log(b.common.ts);
