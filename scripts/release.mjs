import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const name='dsh-metaontic-connector', registry='https://registry.npmjs.org/';
function version(tag){if(!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag??''))throw Error('Invalid release tag: use vX.Y.Z or X.Y.Z');return tag.replace(/^v/,'')}
function cmp(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2]}
async function metadata(){const r=await fetch(registry+name,{signal:AbortSignal.timeout(15000)});if(r.status===404)return null;if(!r.ok)throw Error('Registry lookup failed: '+r.status);return r.json()}
function artifact(v,dir){const pack=JSON.parse(readFileSync(resolve(dir,'pack.json'),'utf8'))[0];if(pack.name!==name||pack.version!==v||pack.filename!==name+'-'+v+'.tgz')throw Error('Wrong packed artifact');const file=resolve(dir,pack.filename),sri='sha512-'+createHash('sha512').update(readFileSync(file)).digest('base64');if(sri!==pack.integrity)throw Error('Integrity mismatch');const paths=pack.files.map(f=>f.path);for(const p of ['package.json','README.md','cordis.patch.yml','dist/index.js','dist/mcp.js','dist/client.js','icon.svg','docs/RELEASE.md'])if(!paths.includes(p))throw Error('Missing '+p);if(paths.some(p=>!(/^(dist\/|locale\/)/.test(p)||['package.json','README.md','cordis.patch.yml','icon.svg','docs/RELEASE.md'].includes(p))))throw Error('Unexpected package file');return{file,sri}}
const [action,tag,dir]=process.argv.slice(2),v=version(tag)
if(action==='prepare'){const p=JSON.parse(readFileSync('package.json','utf8'));p.version=v;writeFileSync('package.json',JSON.stringify(p,null,2)+'\n');const l=JSON.parse(readFileSync('package-lock.json','utf8'));l.version=v;l.packages[''].version=v;writeFileSync('package-lock.json',JSON.stringify(l,null,2)+'\n')}
else if(action==='preflight'){const m=await metadata();if(!m)throw Error('Package not created on npm yet; owner bootstrap and trusted publisher registration required before a tag-driven release.');if(m.versions?.[v])throw Error('Version already published; do not upload again');const latest=m['dist-tags']?.latest;if(latest&&(!/^\d+\.\d+\.\d+$/.test(latest)||cmp(v,latest)<=0))throw Error('Release must be newer than current latest')}
else if(action==='artifact'){console.log(artifact(v,dir).file)}
else if(action==='plan-latest'){const a=artifact(v,dir),m=await metadata(),pub=m?.versions?.[v];if(!pub||pub.dist?.integrity!==a.sri)throw Error('Public integrity not verified');const latest=m['dist-tags']?.latest;if(latest===v)console.log('current');else if(latest&&/^\d+\.\d+\.\d+$/.test(latest)&&cmp(latest,v)<0)console.log('promote');else throw Error('Unsafe latest change')}
else if(action==='visible'||action==='finalize'){
 const a=artifact(v,dir);let found=false
 for(let i=0;i<120;i++){try{const m=await metadata();const pub=m?.versions?.[v];if(pub){if(pub.dist?.integrity!==a.sri)throw Error('PUBLIC_INTEGRITY_MISMATCH');found=true;if(action==='visible'){console.log('Public npm version and integrity verified');process.exit(0)}if(m['dist-tags']?.latest===v){console.log('Public npm version, integrity and latest verified');process.exit(0)}const latest=m['dist-tags']?.latest;if(latest&&/^\d+\.\d+\.\d+$/.test(latest)&&cmp(latest,v)>0)throw Error('NEWER_LATEST_DO_NOT_ROLL_BACK')}}catch(e){if(e.message==='PUBLIC_INTEGRITY_MISMATCH'||e.message==='NEWER_LATEST_DO_NOT_ROLL_BACK')throw e;console.error('Registry check transiently unavailable')}
 await new Promise(r=>setTimeout(r,10000))}
 throw Error(found?'Public version matches; latest not promoted. Verify before explicitly repairing dist-tag.':'Registry publication not yet visible; rerun finalize only')
}else throw Error('Unknown command')
