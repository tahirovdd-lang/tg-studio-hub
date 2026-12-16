import { randomBytes, createHash, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';

const scope = 'https://www.googleapis.com/auth/webmasters.readonly';
const gaScope = 'https://www.googleapis.com/auth/analytics.readonly';
const root = 'https://www.googleapis.com/webmasters/v3';
const domains = {pos:'caseonepos.uz',profi:'profiuz.uz',menu:'menucase.uz'};
const brand = {pos:'(?i)(case[ ._-]*one[ ._-]*pos|caseonepos|кейс[ ._-]*ван)',profi:'(?i)(profi[ ._-]*uz|профи[ ._-]*уз)',menu:'(?i)(menu[ ._-]*case|меню[ ._-]*кейс)'};
const random = () => randomBytes(32).toString('base64url');
const date = (offset, now = new Date()) => {
  const d = new Date(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(now)+'T12:00:00Z');
  d.setUTCDate(d.getUTCDate()-offset);
  return d.toISOString().slice(0,10);
};
const safeEqual = (a,b) => typeof a==='string' && typeof b==='string' && a.length===b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const cookie = (state,age) => 'hub_google_state='+state+'; Max-Age='+age+'; Path=/api/v1/google/callback; HttpOnly; Secure; SameSite=Lax';
const normalized = r => r ? {clicks:r.clicks,impressions:r.impressions,ctr:r.ctr,position:r.position} : null;
export function createGoogleSearch(sqlite,reply,origin,env=process.env,fetcher=fetch) {
  const id=env.GOOGLE_CLIENT_ID, secret=env.GOOGLE_CLIENT_SECRET;
  const configured=Boolean(id && secret && origin.protocol==='https:');
  const redirect=origin.origin+'/api/v1/google/callback';
  const key=secret?createHash('sha256').update('hub-google-token:'+secret).digest():null;
  sqlite.exec('CREATE TABLE IF NOT EXISTS hub_google_auth (id INTEGER PRIMARY KEY CHECK(id=1), encrypted TEXT NOT NULL)');
  sqlite.exec('CREATE TABLE IF NOT EXISTS hub_google_ga4_auth (id INTEGER PRIMARY KEY CHECK(id=1), encrypted TEXT NOT NULL)');
  const pending=new Map();
  let access=null, refreshing=null,gaAccess=null,gaRefreshing=null;
  const table=purpose=>purpose==='ga4'?'hub_google_ga4_auth':'hub_google_auth';
  const saved=(purpose)=>sqlite.prepare('SELECT encrypted FROM '+table(purpose)+' WHERE id=1').get()?.encrypted;
  function store(token,purpose) {
    const iv=randomBytes(12), c=createCipheriv('aes-256-gcm',key,iv);
    const payload=Buffer.concat([c.update(token,'utf8'),c.final()]);
    sqlite.prepare('INSERT INTO '+table(purpose)+'(id,encrypted) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted').run([iv,c.getAuthTag(),payload].map(b=>b.toString('base64url')).join('.'));
  }
  function read(purpose) {
    const [iv,tag,payload]=saved(purpose).split('.').map(x=>Buffer.from(x,'base64url'));
    const c=createDecipheriv('aes-256-gcm',key,iv);c.setAuthTag(tag);
    return Buffer.concat([c.update(payload),c.final()]).toString('utf8');
  }
  async function json(url,opts) {
    const r=await fetcher(url,{...opts,signal:AbortSignal.timeout(12000),redirect:'error'});
    if(!r.ok) throw Object.assign(new Error('Google request failed'),{status:r.status});
    return r.json();
  }
  async function token(params) {
    return json('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:id,client_secret:secret,...params})});
  }
  async function getAccess() {
    if(access && access.until>Date.now()) return access.value;
    if(!refreshing) refreshing=(async()=>{
      const t=await token({grant_type:'refresh_token',refresh_token:read()});
      if(!t.access_token) throw Error('Invalid token');
      if(t.refresh_token) store(t.refresh_token);
      access={value:t.access_token,until:Date.now()+Math.max(0,(Number(t.expires_in)||3600)-60)*1000};
      return access.value;
    })().finally(()=>{refreshing=null});
    return refreshing;
  }
  async function getGa4Access(){
    if(gaAccess && gaAccess.until>Date.now()) return gaAccess.value;
    if(!gaRefreshing)gaRefreshing=(async()=>{
      const t=await token({grant_type:'refresh_token',refresh_token:read('ga4')});
      if(!t.access_token)throw Error('Invalid token');
      if(t.refresh_token)store(t.refresh_token,'ga4');
      gaAccess={value:t.access_token,until:Date.now()+Math.max(0,(Number(t.expires_in)||3600)-60)*1000};
      return gaAccess.value;
    })().finally(()=>{gaRefreshing=null});
    return gaRefreshing;
  }
  function jump(res,location,extra={}) {
    res.writeHead(303,{'Location':location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',...extra});res.end();
  }
  async function callback(req,res,url) {
    const state=url.searchParams.get('state');
    const fromCookie=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('hub_google_state='))?.slice(17);
    const p=pending.get(state);
    if(!configured || !p || p.expires<Date.now() || !safeEqual(state,fromCookie)) return reply(res,400,{error:'Invalid or expired Google authorization. Start again from Hub.'});
    pending.delete(state);
    const ga=p.purpose==='ga4';
    try {
      if(url.searchParams.has('error') || !url.searchParams.get('code')) throw Error('Denied');
      const t=await token({grant_type:'authorization_code',code:url.searchParams.get('code'),redirect_uri:redirect,code_verifier:p.verifier});
      if(!t.refresh_token || !t.access_token || !String(t.scope||'').split(' ').includes(ga?gaScope:scope)) throw Error('Read-only offline permission not granted');
      store(t.refresh_token,p.purpose);
      const cached={value:t.access_token,until:Date.now()+Math.max(0,(Number(t.expires_in)||3600)-60)*1000};
      if(ga)gaAccess=cached;else access=cached;
      return jump(res,ga?'/?ga4=connected':'/?google=connected',{'Set-Cookie':cookie('',0)});
    } catch {return jump(res,ga?'/?ga4=failed':'/?google=failed',{'Set-Cookie':cookie('',0)});}
  }
  async function analytics(days,project,offset=0,totalsOnly=false) {
    const requested=Object.keys(domains).filter(p=>project==='all'||project===p);
    // Search Console uses Pacific dates; allow final reporting to settle.
    const now=new Date(), from=date(days+2+offset,now), to=date(3+offset,now);
    const result={configured,connected:false,from,to,projects:[]};
    if(!configured || !saved()) return result;
    let bearer,sites;
    try {
      bearer=await getAccess();
      sites=(await json(root+'/sites',{headers:{Authorization:'Bearer '+bearer}})).siteEntry||[];
      result.connected=true;
    } catch(e) {
      result.error=e.status===400||e.status===401?'Требуется повторная авторизация Google':'Google недоступен. Повторите обновление.';
      access=null;return result;
    }
    result.projects=await Promise.all(requested.map(async project=>{
      const domain=domains[project];
      const urls=['sc-domain:'+domain,'https://'+domain+'/','https://www.'+domain+'/','http://'+domain+'/'];
      const site=urls.find(u=>sites.some(s=>s.siteUrl===u && s.permissionLevel!=='siteUnverifiedUser'));
      if(!site) return {project,domain,status:'no_access'};
      const query=async options=>json(root+'/sites/'+encodeURIComponent(site)+'/searchAnalytics/query',{method:'POST',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},body:JSON.stringify({startDate:from,endDate:to,type:'web',dataState:'final',...options})});
      try {
        const [totals,queries,brands]=await Promise.all([
          query({rowLimit:1}),
          totalsOnly?Promise.resolve({rows:[]}):query({dimensions:['query'],rowLimit:12}),
          totalsOnly?Promise.resolve({rows:[]}):query({dimensionFilterGroups:[{filters:[{dimension:'query',operator:'includingRegex',expression:brand[project]}]}],rowLimit:1})
        ]);
        return {project,domain,status:'ok',totals:normalized(totals.rows?.[0]),brand:normalized(brands.rows?.[0]),queries:(queries.rows||[]).map(r=>({query:r.keys[0],...normalized(r)}))};
      } catch(e) {return {project,domain,status:e.status===403?'no_access':'error'};}
    }));
    return result;
  }
  return {callback,analytics,getGa4Access,ga4Available:()=>Boolean(configured&&saved('ga4')),async handle(req,res,url) {
    if(req.method!=='GET') return reply(res,405,{error:'Method not allowed'});
    if(url.pathname==='/api/v1/google/start') {
      if(!configured) return reply(res,503,{error:'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Bothost'});
      if(req.headers['sec-fetch-site']==='cross-site') return reply(res,403,{error:'Forbidden origin'});
      for(const [s,p] of pending) if(p.expires<Date.now()) pending.delete(s);
      if(pending.size>=20) return reply(res,429,{error:'Retry later'});
      const state=random(),verifier=random(),purpose=url.searchParams.get('purpose')==='ga4'?'ga4':'search';
      pending.set(state,{verifier,purpose,expires:Date.now()+600000});
      const params=new URLSearchParams({client_id:id,redirect_uri:redirect,response_type:'code',scope:purpose==='ga4'?gaScope:scope,access_type:'offline',prompt:'consent',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});
      return jump(res,'https://accounts.google.com/o/oauth2/v2/auth?'+params,{'Set-Cookie':cookie(state,600)});
    }
    if(url.pathname==='/api/v1/google/analytics') {
      const days=Number(url.searchParams.get('days')||7),project=url.searchParams.get('project')||'all';
      if(![1,7,30].includes(days)||!['all','pos','profi','menu','vintage'].includes(project)) return reply(res,400,{error:'Invalid period or project'});
      return reply(res,200,await analytics(days,project));
    }
    return reply(res,404,{error:'Not found'});
  }};
}
