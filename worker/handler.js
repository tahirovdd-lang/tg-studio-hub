const projectsDefault=['pos','profi','vintage','menu'];
const sourceNames=['Google','Instagram','Telegram','Yandex','Direct','QR / referral','Other','Unknown'];
const types=['visit','customer','lead','ad_spend'];
const stateKeys=new Set(['projects','integrations','automations','history','chat','reports','theme']);
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const dayKey=(d=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Samarkand',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
function validDay(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s}
const empty=id=>({id,visits:0,clients:0,leads:0,ads:0,paid:0});
const owner=req=>Boolean(req.headers.get('oai-authenticated-user-id'));
async function body(req){const raw=await req.text();if(raw.length>250000)throw new Error('Too large');return JSON.parse(raw)}
function sameOrigin(req){const o=req.headers.get('origin');return !o||o===new URL(req.url).origin}
async function projectIds(db){const row=await db.prepare("SELECT value FROM hub_state WHERE key='projects'").first();if(!row)return projectsDefault;try{const p=JSON.parse(row.value);return [...new Set([...projectsDefault,...p.map(x=>x.id).filter(x=>typeof x==='string')])]}catch{return projectsDefault}}
function aggregate(x,r){x.visits+=Number(r.visits||0);x.clients+=Number(r.clients||0);x.leads+=Number(r.leads||0);x.ads+=Number(r.ads||0);x.paid+=Number(r.paid||0)}
async function summary(db,url){
 const today=dayKey(),days=Math.max(1,Math.min(90,Number(url.searchParams.get('days'))||7));
 const from=url.searchParams.get('from')||dayKey(new Date(Date.now()-(days-1)*864e5)),to=url.searchParams.get('to')||today,selected=url.searchParams.get('project')||'all';
 if(!validDay(from)||!validDay(to)||from>to||Date.parse(to)-Date.parse(from)>90*864e5)return json({error:'Invalid date range'},400);
 const ids=await projectIds(db);if(selected!=='all'&&!ids.includes(selected))return json({error:'Unknown project'},400);
 const ps=ids.map(empty),daily={},sources=Object.fromEntries(sourceNames.map(s=>[s,0]));
 const filter=selected==='all'?'':' AND project=?';
 const args=selected==='all'?[from,to]:[from,to,selected];
 const rows=(await db.prepare("SELECT day,project,SUM(type='visit') visits,SUM(type='customer') clients,SUM(type='lead') leads,SUM(CASE WHEN type='ad_spend' THEN amount ELSE 0 END) ads,SUM(CASE WHEN type='customer' THEN paid ELSE 0 END) paid FROM hub_events WHERE day>=? AND day<=?"+filter+" GROUP BY day,project").bind(...args).all()).results||[];
 for(const r of rows){const p=ps.find(x=>x.id===r.project);if(!p)continue;daily[r.day]??={};daily[r.day][r.project]=empty(r.project);aggregate(p,r);aggregate(daily[r.day][r.project],r)}
 const sourcesRows=(await db.prepare("SELECT source,COUNT(*) AS n FROM hub_events WHERE day>=? AND day<=? AND type='customer'"+filter+" GROUP BY source").bind(...args).all()).results||[];
 for(const r of sourcesRows)sources[sourceNames.includes(r.source)?r.source:'Other']+=Number(r.n);
 const reportSql=selected==='all'?'SELECT * FROM hub_reports ORDER BY created_at DESC LIMIT 100':'SELECT * FROM hub_reports WHERE project=? ORDER BY created_at DESC LIMIT 100';
 const reportStmt=db.prepare(reportSql);const reports=(await (selected==='all'?reportStmt:reportStmt.bind(selected)).all()).results||[];
 return json({projects:ps,sources,daily,from,to,reports,mode:'live',received:rows.length>0});
}
async function handler(req,env){
 const url=new URL(req.url),path=url.pathname;
 if(!path.startsWith('/api/')){if(req.method!=='GET')return json({error:'Method not allowed'},405);const asset=ASSETS[path==='/'?'/index.html':path];if(!asset)return new Response('Not found',{status:404});return new Response(asset[1],{headers:{'Content-Type':asset[0],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'}})}
 if(!env.DB)return json({error:'Database not available'},503);
 // Site dispatch enforces the private audience (owner only); cookie-based writes are checked for same origin.
 if(!sameOrigin(req))return json({error:'Forbidden origin'},403);
 if(path==='/api/v1/summary'&&req.method==='GET'){if(!owner(req))return json({error:'Owner authentication required'},401);return summary(env.DB,url)}
 if(path==='/api/v1/state'&&req.method==='GET'){if(!owner(req))return json({error:'Owner authentication required'},401);const rows=(await env.DB.prepare('SELECT key,value FROM hub_state').all()).results||[];const state={};for(const row of rows)if(stateKeys.has(row.key))try{state[row.key]=JSON.parse(row.value)}catch{}return json({state})}
 if(path==='/api/v1/state'&&req.method==='PUT'){if(!owner(req))return json({error:'Owner authentication required'},401);const d=await body(req);if(!d||!stateKeys.has(d.key)||d.value===undefined)return json({error:'Invalid state key'},400);if(d.key==='projects'&&(!Array.isArray(d.value)||d.value.length>100||d.value.some(p=>!p||!/^[-a-z0-9_]{1,100}$/.test(p.id)||typeof p.name!=='string'||p.name.length>100||typeof p.url!=='string'||!p.url.startsWith('https://')||!/^#[0-9a-fA-F]{6}$/.test(p.color))))return json({error:'Invalid projects'},400);await env.DB.prepare("INSERT INTO hub_state(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(d.key,JSON.stringify(d.value),new Date().toISOString()).run();return json({ok:true})}
 if(req.method==='POST'&&['/api/v1/events','/api/v1/reports'].includes(path)){
  // External requests must pass the private host's service authentication AND a dedicated ingest secret.
  const external=env.HUB_INGEST_TOKEN&&req.headers.get('authorization')==='Bearer '+env.HUB_INGEST_TOKEN;
  if(!owner(req)&&!external)return json({error:'Ingest authentication required'},401);
  const d=await body(req);if(!d||typeof d.id!=='string'||!d.id||d.id.length>120||!(await projectIds(env.DB)).includes(d.project))return json({error:'Invalid id or project'},400);
  if(path.endsWith('/events')){
   if(!types.includes(d.type)||!sourceNames.includes(d.source)||d.type==='ad_spend'&&(!Number.isSafeInteger(d.amount)||d.amount<0))return json({error:'Invalid event'},400);
   if(d.day!==undefined&&!validDay(d.day))return json({error:'Invalid date'},400);const day=d.day||dayKey();
   if(day>dayKey())return json({error:'Future date'},400);
   await env.DB.prepare('INSERT INTO hub_events(id,project,type,source,amount,paid,day,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(d.id,d.project,d.type,d.source,d.type==='ad_spend'?d.amount:0,d.type==='customer'&&d.paid===true?1:0,day,new Date().toISOString()).run();
  }else{
   if(typeof d.agent!=='string'||!d.agent||d.agent.length>100||typeof d.report!=='string'||d.report.length>16000)return json({error:'Invalid report'},400);
   await env.DB.prepare('INSERT INTO hub_reports(id,project,agent,report,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(d.id,d.project,d.agent,d.report,new Date().toISOString()).run();
  }
  return json({ok:true},201)
 }
 return json({error:'Not found'},404)
}
export default {async fetch(req,env){try{return await handler(req,env)}catch(e){console.error('TG Hub request failed',String(e?.message||e));return json({error:'Server request failed'},500)}}};
