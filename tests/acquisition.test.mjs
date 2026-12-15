import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createAcquisition} from '../acquisition.mjs';
test('aggregate data, absent providers, confirmed requests and scheduled storage',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../drizzle/0000_hub.sql',import.meta.url),'utf8'));
 db.exec('CREATE TABLE hub_web_intents(id TEXT,project TEXT,source TEXT,action TEXT,day TEXT,created_at TEXT)');
 const origin=new URL('https://hub.example.com');
 const reply=(r,status,data)=>Object.assign(r,{status,data});
 let calls=[];
 const fetcher=async(url,opts)=>{
  calls.push(url);
  if(url.includes('supabase')){const b=JSON.parse(opts.body);assert.equal(b.p_token,'test');return Response.json({from:b.p_from,to:b.p_to,registrations:4,clients:3,specialists:1,orders:2,completedOrders:1,sources:{Google:2,Unknown:2}})}
  if(url.includes('menucase')){const q=new URL(url).searchParams;return Response.json({from:q.get('from'),to:q.get('to'),registrations:2,approved:1,activeTotal:3,pendingTotal:1,unknownRegistrationDate:2,sources:{Telegram:2}})}
  if(url.includes('telegram'))return Response.json({ok:true,result:123});
  throw Error('unexpected request');
 };
 const a=createAcquisition(db,reply,origin,{PROFI_HUB_TOKEN:'test',PROFI_SUPABASE_ANON_KEY:'anon',MENUCASE_HUB_TOKEN:'test',HUB_TELEGRAM_PROFI_CHAT:'@profi',HUB_TELEGRAM_PROFI_TOKEN:'123:token'},fetcher);
 try {
  const url=new URL('/api/v1/acquisition?days=7&project=all',origin);let res={};
  await a.handle({method:'GET',headers:{}},res,url);
  assert.equal(res.status,200);const p=id=>res.data.projects.find(x=>x.id===id);
  assert.equal(p('profi').registration.registrations,4);assert.equal(p('menu').registration.approved,1);assert.equal(p('profi').telegram.members,123);assert.equal(p('profi').telegram.netChange,null);assert.equal(p('pos').ga4.status,'not_configured');
  assert.equal(db.prepare('SELECT members FROM hub_telegram_daily').get().members,123);
  const id='manual-confirm:'+crypto.randomUUID(),body=Buffer.from(JSON.stringify({project:'pos',id,type:'lead',source:'Telegram',day:res.data.to}));
  let denied={};await a.handle({method:'POST',headers:{origin:'https://external.example'}},denied,new URL('/api/v1/acquisition/confirm',origin),body);assert.equal(denied.status,403);
  for(let i=0;i<2;i++){let ok={};await a.handle({method:'POST',headers:{origin:origin.origin}},ok,new URL('/api/v1/acquisition/confirm',origin),body);assert.equal(ok.status,200)}
  assert.equal(db.prepare("SELECT COUNT(*) n FROM hub_events WHERE type='lead'").get().n,1);
  const ai={};await a.handle({method:'POST',headers:{origin:origin.origin}},ai,new URL('/api/v1/acquisition/ai',origin),Buffer.from('{}'));assert.equal(ai.status,503);
 }finally{a.close();db.close()}
});
