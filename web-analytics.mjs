// Public, limited browser telemetry. It is not an authenticated conversion API.
const origins = new Map(Object.entries({'caseonepos.uz':'pos','profiuz.uz':'profi','vintage-room.uz':'vintage','menucase.uz':'menu'}).flatMap(([host,id])=>[['https://'+host,id],['https://www.'+host,id]]));
const sources = ['Google','Instagram','Telegram','Yandex','Direct','QR / referral','Other','Unknown'];
const actions = ['phone','email','instagram','consultation'];
const dayKey = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function createWebAnalytics(sqlite, reply) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS hub_web_intents (
    id TEXT PRIMARY KEY, project TEXT NOT NULL, source TEXT NOT NULL,
    action TEXT NOT NULL, day TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS hub_web_intents_day_project ON hub_web_intents(day,project);`);
  let windowStart=Date.now(), count=0;
  const cors = origin => ({'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'});
  async function collect(req,res,project='pos') {
    const origin=req.headers.origin;
    if (origins.get(origin)!==project) return reply(res,403,{error:'Origin not allowed'});
    const headers=cors(origin);
    if(req.method==='OPTIONS') { res.writeHead(204,headers);return res.end(); }
    if(req.method!=='POST') return reply(res,405,{error:'Method not allowed'},headers);
    if(!/^text\/plain(?:;|$)/i.test(req.headers['content-type']||''))return reply(res,415,{error:'Unsupported media type'},headers);
    if (Date.now()-windowStart>=60000) { windowStart=Date.now();count=0; }
    if (++count>360) return reply(res,429,{error:'Rate limited'},headers);
    if(Number(req.headers['content-length'])>1024)return reply(res,413,{error:'Payload too large'},headers);
    const chunks=[];let n=0;
    for await(const chunk of req){n+=chunk.length;if(n>1024)return reply(res,413,{error:'Payload too large'},headers);chunks.push(chunk);}
    let d;try{d=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return reply(res,400,{error:'Invalid JSON'},headers)}
    // Diagnostic probe exercises SQLite writes in a rolled-back transaction; it never changes statistics.
    if(d && d.kind==='check' && Object.keys(d).length===1){
      sqlite.exec('SAVEPOINT web_analytics_check');
      try { sqlite.prepare("INSERT INTO hub_events(id,project,type,source,amount,paid,day,created_at) VALUES(?,'pos','visit','Unknown',0,0,?,?)").run('diagnostic:'+Date.now()+':'+Math.random(),dayKey(),new Date().toISOString()); }
      finally { sqlite.exec('ROLLBACK TO web_analytics_check; RELEASE web_analytics_check'); }
      console.log('[web-analytics] CaseonePOS diagnostics: database write check passed (rolled back)');
      return reply(res,200,{ok:true,diagnostic:true,database:'ok',counted:false},headers);
    }
    if(!d||!uuid.test(d.id)||!sources.includes(d.source)||!['visit','intent'].includes(d.kind)||
      (d.kind==='intent'&&!actions.includes(d.action))||
      Object.keys(d).some(k=>!['id','source','kind','action'].includes(k)))return reply(res,400,{error:'Invalid event'},headers);
    const now=new Date().toISOString(), day=dayKey(), id='web:'+project+':'+d.id;
    if(d.kind==='visit')sqlite.prepare("INSERT INTO hub_events(id,project,type,source,amount,paid,day,created_at) VALUES(?,?,'visit',?,0,0,?,?) ON CONFLICT(id) DO NOTHING").run(id,project,d.source,day,now);
    else sqlite.prepare("INSERT INTO hub_web_intents(id,project,source,action,day,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING").run(id,project,d.source,d.action,day,now);
    console.log('[web-analytics] '+project+' accepted '+d.kind);
    return reply(res,200,{ok:true},headers);
  }
  function enrich(data,selected) {
    if(!data?.from||!data?.to||!Array.isArray(data.projects))return data;
    const filter=selected==='all'?'':' AND project=?',args=selected==='all'?[data.from,data.to]:[data.from,data.to,selected];
    const visitSources=Object.fromEntries(sources.map(s=>[s,0]));
    for(const row of sqlite.prepare("SELECT source,COUNT(*) n FROM hub_events WHERE day>=? AND day<=? AND type='visit'"+filter+" GROUP BY source").all(...args))visitSources[sources.includes(row.source)?row.source:'Other']+=row.n;
    const contactIntents=Object.fromEntries(actions.map(a=>[a,0]));
    for(const row of sqlite.prepare("SELECT action,COUNT(*) n FROM hub_web_intents WHERE day>=? AND day<=?"+filter+" GROUP BY action").all(...args))if(actions.includes(row.action))contactIntents[row.action]=row.n;
    const intentTotal=Object.values(contactIntents).reduce((a,b)=>a+b,0);
    return {...data,visitSources,contactIntents,received:data.received||intentTotal>0};
  }
  return {collect,enrich};
}
