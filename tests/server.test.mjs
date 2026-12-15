import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
const data = mkdtempSync(join(tmpdir(), 'tg-hub-test-'));
const owner = 'Basic ' + Buffer.from('test-owner:test-owner-password-long').toString('base64');
const token = 'test-only-token-not-for-production-123456';
const auth = { authorization: owner };
const bearer = { authorization: 'Bearer '+token };
let child, base;
async function start() {
  child = spawn(process.execPath, ['server.mjs'], {env:{...process.env, PORT:'0', HOST:'127.0.0.1', HUB_DATA_DIR:data, HUB_PUBLIC_URL:'http://localhost:8080', HUB_ADMIN_USER:'test-owner', HUB_ADMIN_PASSWORD:'test-owner-password-long', HUB_INGEST_TOKEN:token}, stdio:['ignore','pipe','inherit']});
  const port = await new Promise((resolve,reject)=>{child.stdout.on('data',c=>{const m=String(c).match(/port (\d+)/);if(m)resolve(m[1])});child.once('exit',c=>reject(Error('server exited '+c)))});
  base = 'http://127.0.0.1:'+port;
}
async function stop(){if(child && child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}}
const req = (path, headers={}, method='GET', body) => fetch(base+path,{method,headers:{...headers,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
test('private dashboard, ingest, state, aggregation and restart persistence',async()=>{
  try {
    await start();
    assert.equal((await req('/healthz')).status,200);
    assert.equal((await req('/')).status,401);
    assert.equal((await req('/api/v1/summary',{'oai-authenticated-user-id':'spoof'})).status,401);
    assert.equal((await req('/api/v1/state',bearer)).status,401);
    assert.match(await (await req('/',auth)).text(),/TG Studio Hub/i);
    let summary=await(await req('/api/v1/summary?days=1',auth)).json();
    assert.equal(summary.received,false);
    const event={id:'test-customer',project:'pos',type:'customer',source:'Google',paid:true};
    for(let i=0;i<2;i++) assert.equal((await req('/api/v1/events',bearer,'POST',event)).status,201);
    assert.equal((await req('/api/v1/events',bearer,'POST',{id:'test-ad',project:'pos',type:'ad_spend',source:'Google',amount:5000})).status,201);
    assert.equal((await req('/api/v1/reports',bearer,'POST',{id:'test-report',project:'pos',agent:'test',report:'test report'})).status,201);
    assert.equal((await req('/api/v1/state',{...auth,origin:'https://invalid.example'},'PUT',{key:'theme',value:'light'})).status,403);
    assert.equal((await req('/api/v1/state',{...auth,origin:'http://localhost:8080'},'PUT',{key:'theme',value:'light'})).status,200);
    const web = (data, origin='https://caseonepos.uz') => fetch(base+'/api/v1/web/caseonepos',{method:'POST',headers:{origin,'Content-Type':'text/plain'},body:JSON.stringify(data)});
    const visit={id:'b037d41e-42f2-4bde-822e-58ff6fcedb55',kind:'visit',source:'Instagram'};
    assert.equal((await web(visit,'https://unrelated.example')).status,403);
    assert.equal((await web({...visit,phone:'test'})).status,400);
    assert.equal((await web({...visit,kind:'customer'})).status,400);
    const collected=await web(visit);
    assert.equal(collected.status,200);
    assert.equal(collected.headers.get('access-control-allow-origin'),'https://caseonepos.uz');
    assert.equal((await web(visit)).status,200);
    assert.equal((await web({id:'b037d41e-42f2-4bde-822e-58ff6fcedb56',kind:'intent',source:'Instagram',action:'phone'})).status,200);
    await stop(); await start();
    summary=await(await req('/api/v1/summary?days=1&project=pos',auth)).json();
    assert.equal(summary.projects.find(x=>x.id==='pos').clients,1);
    assert.equal(summary.projects.find(x=>x.id==='pos').ads,5000);
    assert.equal(summary.sources.Google,1);
    assert.equal(summary.projects.find(x=>x.id==='pos').visits,1);
    assert.equal(summary.projects.find(x=>x.id==='pos').leads,0);
    assert.equal(summary.visitSources.Instagram,1);
    assert.equal(summary.contactIntents.phone,1);
    const other=await(await req('/api/v1/summary?days=1&project=menu',auth)).json();
    assert.equal(other.visitSources.Instagram,0);
    assert.equal(other.contactIntents.phone,0);
    assert.equal(summary.reports.length,1);
    assert.equal((await(await req('/api/v1/state',auth)).json()).state.theme,'light');
  } finally { await stop(); rmSync(data,{recursive:true,force:true}); }
});
