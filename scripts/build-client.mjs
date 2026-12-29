import { readFileSync, writeFileSync } from 'node:fs';
const p='dist/client.js',s=readFileSync(p,'utf8');
if(!s.includes('window.__ModuleLoader__.load')) throw Error('Client entry missing');
writeFileSync(p,s.replace(/^export \{\};\s*$/m,''));
