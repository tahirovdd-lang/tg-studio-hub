import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const assets={};for(const [name,mime] of [['index.html','text/html; charset=utf-8'],['app.js','text/javascript; charset=utf-8'],['style.css','text/css; charset=utf-8']])assets['/'+name]=[mime,readFileSync('dist/'+name,'utf8')];
mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
writeFileSync('dist/server/index.js','const ASSETS='+JSON.stringify(assets)+';\n'+readFileSync('worker/handler.js','utf8'));
writeFileSync('dist/.openai/hosting.json',readFileSync('.openai/hosting.json','utf8'));
