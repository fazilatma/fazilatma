import fs from 'node:fs';import {spawnSync} from 'node:child_process';
const config=JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
if(config.d1_databases?.some(d=>d.binding==='ACCOUNTS')){
 const r=spawnSync(process.platform==='win32'?'npx.cmd':'npx',['wrangler','d1','migrations','apply','ACCOUNTS','--remote','--config','wrangler.jsonc'],{stdio:'inherit',env:{...process.env,CI:'true'}});
 if(r.status!==0)process.exit(r.status||1);
}else console.log('D1 not configured: CSV analysis is available, accounts are disabled.');
