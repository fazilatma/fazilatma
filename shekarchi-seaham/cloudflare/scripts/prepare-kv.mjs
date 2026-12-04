import fs from 'node:fs';
const file=new URL('../wrangler.jsonc',import.meta.url);
const config=JSON.parse(fs.readFileSync(file,'utf8'));
const id=(process.env.SHEKARCHI_KV_ID||'').trim();
if(!id) {
 delete config.kv_namespaces;
 console.log('Deploying bundled-data edition: no KV or R2 required.');
} else {
 if(!/^[a-f0-9]{32}$/i.test(id)) {
  console.error('Invalid SHEKARCHI_KV_ID. Remove this optional Build variable to deploy without storage, or provide a real 32-character hexadecimal Namespace ID.');
  process.exit(1);
 }
 config.kv_namespaces=[{binding:'DATA',id}];
 console.log('Optional Shekarchi KV binding configured.');
}
fs.writeFileSync(file,JSON.stringify(config,null,2)+'\n');
