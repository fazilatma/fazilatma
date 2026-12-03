import fs from 'node:fs';
const file=new URL('../wrangler.jsonc',import.meta.url);
const config=JSON.parse(fs.readFileSync(file,'utf8'));
const id=(process.env.SHEKARCHI_KV_ID||config.kv_namespaces[0].id).trim();
if(!/^[a-f0-9]{32}$/i.test(id)) {
 console.error('Create a Workers KV namespace named shekarchi-seaham-data, then set its Namespace ID as the Build variable SHEKARCHI_KV_ID. No R2 or OptiBid KV is used.');
 process.exit(1);
}
config.kv_namespaces[0].id=id;
fs.writeFileSync(file,JSON.stringify(config,null,2)+'\n');
console.log('Shekarchi KV config prepared.');
