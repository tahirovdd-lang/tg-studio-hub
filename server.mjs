// Independent Node.js server for Bothost or a VPS. HTTPS terminates at the hosting proxy.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import worker from './dist/server/index.js';
import { createAcquisition } from './acquisition.mjs';
import { createGoogleSearch } from './google-search.mjs';
import { createWebAnalytics } from './web-analytics.mjs';

const { HUB_ADMIN_USER, HUB_ADMIN_PASSWORD, HUB_INGEST_TOKEN, HUB_PUBLIC_URL,
  HUB_DATA_DIR = './data', HOST = '0.0.0.0' } = process.env;
// Bot-Hosting assigns SERVER_PORT; Bothost and VPS continue to use PORT.
const PORT = process.env.SERVER_PORT || process.env.PORT || '8080';
if (!HUB_ADMIN_USER || HUB_ADMIN_USER.includes(':') || !HUB_ADMIN_PASSWORD ||
    HUB_ADMIN_PASSWORD.length < 16 || !HUB_INGEST_TOKEN || HUB_INGEST_TOKEN.length < 32) {
  throw new Error('Set HUB_ADMIN_USER, HUB_ADMIN_PASSWORD (16+ chars), HUB_INGEST_TOKEN (32+ chars)');
}
const origin = new URL(HUB_PUBLIC_URL || 'http://localhost:' + PORT);
if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost','127.0.0.1'].includes(origin.hostname))) ||
    origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
  throw new Error('HUB_PUBLIC_URL must be an HTTPS origin (HTTP allowed only for local testing)');
}
if (!HUB_PUBLIC_URL && HOST !== '127.0.0.1') throw new Error('Set HUB_PUBLIC_URL to the public HTTPS origin');
process.umask(0o077);
const dataDir = resolve(HUB_DATA_DIR);
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const sqlite = new DatabaseSync(resolve(dataDir, 'hub.sqlite'), { timeout: 5000 });
sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)');
const migration = '0000_hub.sql';
if (!sqlite.prepare('SELECT name FROM schema_migrations WHERE name=?').get(migration)) {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    sqlite.exec(readFileSync(new URL('./drizzle/' + migration, import.meta.url), 'utf8'));
    sqlite.prepare('INSERT INTO schema_migrations(name) VALUES(?)').run(migration);
    sqlite.exec('COMMIT');
  } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}
// Match the D1 interface so the hosted Worker and Bothost use the exact same API.
const DB = { prepare(sql) {
  const statement = sqlite.prepare(sql);
  const bound = (...args) => ({
    bind: (...next) => bound(...next),
    all: async () => ({ results: statement.all(...args) }),
    first: async () => statement.get(...args) ?? null,
    run: async () => statement.run(...args)
  });
  return bound();
}};
const digest = s => createHash('sha256').update(s || '').digest();
const adminHash = digest('Basic ' + Buffer.from(HUB_ADMIN_USER + ':' + HUB_ADMIN_PASSWORD).toString('base64'));
const ingestHash = digest('Bearer ' + HUB_INGEST_TOKEN);
const match = (auth, hash) => timingSafeEqual(digest(auth), hash);
const ingestPaths = new Set(['/api/v1/events','/api/v1/reports']);
const common = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' };
function reply(res, status, payload, headers = {}) {
  res.writeHead(status, { ...common, 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(payload));
}
sqlite.exec('CREATE TABLE IF NOT EXISTS hub_ad_notes (id TEXT PRIMARY KEY REFERENCES hub_events(id) ON DELETE CASCADE, comment TEXT NOT NULL)');
const webAnalytics = createWebAnalytics(sqlite, reply);
const googleSearch = createGoogleSearch(sqlite, reply, origin);
const acquisition = createAcquisition(sqlite, reply, origin, process.env, fetch, googleSearch);
const server = http.createServer(async (req, res) => {
  try {
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) return reply(res, 400, {error:'Invalid URL'});
    const url = new URL(req.url, origin);
    if (url.origin !== origin.origin) return reply(res, 400, {error:'Invalid URL'});
    if (req.method === 'GET' && ['/healthz','/health'].includes(url.pathname)) return reply(res, 200, {ok:true});
    const webProject = {'/api/v1/web/caseonepos':'pos','/api/v1/web/profi':'profi','/api/v1/web/vintage':'vintage','/api/v1/web/menu':'menu'}[url.pathname];
    if (webProject) return await webAnalytics.collect(req,res,webProject);
    if (url.pathname === '/api/v1/google/callback' && req.method === 'GET') return await googleSearch.callback(req,res,url);
    const isOwner = match(req.headers.authorization, adminHash);
    const isIngest = req.method === 'POST' && ingestPaths.has(url.pathname) && match(req.headers.authorization, ingestHash);
    if (!isOwner && !isIngest) return reply(res, 401, {error:'Authentication required'}, url.pathname.startsWith('/api/') ? {} : {'WWW-Authenticate':'Basic realm="TG Studio Hub", charset="UTF-8"'});
    if (isOwner && url.pathname.startsWith('/api/v1/google/')) return await googleSearch.handle(req,res,url);
    // Never trust caller-supplied site identity, host or forwarded headers.
    const headers = new Headers();
    for (const name of ['origin','content-type','accept']) {
      if (typeof req.headers[name] === 'string') headers.set(name, req.headers[name]);
    }
    if (isOwner) headers.set('oai-authenticated-user-id', 'hub-owner');
    if (isIngest) headers.set('authorization', 'Bearer ' + HUB_INGEST_TOKEN);
    // Protect browser writes from cross-origin requests and unbounded payloads.
    if (!['GET','HEAD'].includes(req.method) && req.headers['sec-fetch-site'] === 'cross-site') return reply(res, 403, {error:'Forbidden origin'});
    let body;
    if (!['GET','HEAD'].includes(req.method)) {
      const chunks = []; let size = 0;
      if (Number(req.headers['content-length']) > 256000) return reply(res, 413, {error:'Payload too large'});
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 256000) { req.resume(); return reply(res, 413, {error:'Payload too large'}); }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    if (isOwner && (url.pathname==='/api/v1/acquisition'||url.pathname.startsWith('/api/v1/acquisition/'))) return await acquisition.handle(req,res,url,body);
    if (url.pathname === '/api/v1/ad-expenses' && isOwner && req.method === 'POST') {
      if (req.headers.origin !== origin.origin) return reply(res,403,{error:'Forbidden origin'});
      let d; try { d=JSON.parse(body.toString()); } catch { return reply(res,400,{error:'Invalid JSON'}); }
      if (!d || typeof d.id !== 'string' || !/^manual-ad:[0-9a-f-]{36}$/.test(d.id)) return reply(res,400,{error:'Invalid ID'});
      if (d.operation === 'delete') {
        sqlite.prepare("DELETE FROM hub_events WHERE id=? AND type='ad_spend'").run(d.id);
        return reply(res,200,{ok:true});
      }
      if (!['pos','profi','vintage','menu'].includes(d.project) || !['Google','Instagram','Telegram','Yandex','Other'].includes(d.source) || !Number.isSafeInteger(d.amount) || d.amount<=0 || !/^\d{4}-\d{2}-\d{2}$/.test(d.day) || !Number.isFinite(Date.parse(d.day)) || new Date(d.day).toISOString().slice(0,10)!==d.day || d.day>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()) || typeof d.comment!=='string' || d.comment.length>500) return reply(res,400,{error:'Invalid expense'});
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        sqlite.prepare("INSERT INTO hub_events(id,project,type,source,amount,paid,day,created_at) VALUES(?,?,'ad_spend',?,?,0,?,?) ON CONFLICT(id) DO UPDATE SET project=excluded.project,source=excluded.source,amount=excluded.amount,day=excluded.day WHERE hub_events.type='ad_spend'").run(d.id,d.project,d.source,d.amount,d.day,new Date().toISOString());
        sqlite.prepare("INSERT INTO hub_ad_notes(id,comment) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET comment=excluded.comment").run(d.id,d.comment);
        sqlite.exec('COMMIT');
      } catch(e) { sqlite.exec('ROLLBACK'); throw e; }
      return reply(res,200,{ok:true});
    }
    const response = await worker.fetch(new Request(url, {method:req.method, headers, body}), { DB, HUB_INGEST_TOKEN });
    if (response.ok && isOwner && url.pathname === '/api/v1/summary') {
      const data = webAnalytics.enrich(await response.json(), url.searchParams.get('project') || 'all');
      const scope=url.searchParams.get('project')||'all';
      data.adExpenses=sqlite.prepare("SELECT e.id,e.project,e.source,e.amount,e.day,COALESCE(n.comment,'') comment FROM hub_events e LEFT JOIN hub_ad_notes n ON n.id=e.id WHERE e.type='ad_spend' AND e.day>=? AND e.day<=? AND (?='all' OR e.project=?) ORDER BY e.day DESC,e.created_at DESC").all(data.from,data.to,scope,scope);
      return reply(res,response.status,data);
    }
    res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...common });
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) reply(res, 500, {error:'Server request failed'});
    else res.end();
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.listen(Number(PORT), HOST, () => console.log('TG Studio Hub listening on port ' + server.address().port));
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => {
  acquisition.close();
  server.close(() => { sqlite.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
});
