import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, readdir, lstat, realpath, link, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { safeId, type Input } from './contracts.js'
export type Status='submitting'|'queued'|'running'|'succeeded'|'delivered'|'failed'|'outcome_unknown'|'delivery_failed'
export interface Task {version:1; taskId:string; account:string; type:'image'|'video'; model:string; requestHash:string; status:Status; createdAt:string; providerTaskId?:string; assetName?:string; errorCode?:string}
export function accountId(key:string){return createHash('sha256').update(key).digest('hex')}
export function requestHash(v:Input){return createHash('sha256').update(JSON.stringify(v)).digest('hex')}
export function rootDir(){return resolve(process.env.METAONTIC_CONNECTOR_HOME || join(process.env.DSH_HOME||join(homedir(),'.dsh'),'plugin-data','metaontic-connector'))}
export class Store {
 constructor(readonly root=rootDir()){}
 dir(account:string){if(!/^[a-f0-9]{64}$/.test(account))throw Error('ACCOUNT_INVALID');return join(this.root,account)}
 path(a:string,id:string){return join(this.dir(a),safeId(id)+'.json')}
 async init(a:string){const d=this.dir(a);await mkdir(d,{recursive:true,mode:0o700});if((await lstat(d)).isSymbolicLink() || await realpath(d)!==join(await realpath(this.root),a))throw Error('STORAGE_UNSAFE')}
 async create(a:string,id:string,input:Input):Promise<Task>{await this.init(a);const t:Task={version:1,taskId:safeId(id),account:a,type:input.type,model:input.model,requestHash:requestHash(input),status:'submitting',createdAt:new Date().toISOString()};const path=this.path(a,id),tmp=join(dirname(path),'.'+randomUUID()+'.tmp');await writeFile(tmp,JSON.stringify(t),{flag:'wx',mode:0o600});try{await link(tmp,path)}finally{await unlink(tmp).catch(()=>{})}return t}
 async get(a:string,id:string):Promise<Task>{await this.init(a);const path=this.path(a,id);if((await lstat(path)).isSymbolicLink())throw Error('STORAGE_UNSAFE');const t=JSON.parse(await readFile(path,'utf8')) as Task;if(t.version!==1||t.account!==a||t.taskId!==id)throw Error('TASK_INVALID');return t}
 async save(t:Task){await this.init(t.account);const p=this.path(t.account,t.taskId),tmp=join(dirname(p),'.'+randomUUID()+'.tmp');await writeFile(tmp,JSON.stringify(t),{flag:'wx',mode:0o600});await rename(tmp,p)}
 async list(a:string,offset=0,limit=20){await this.init(a);const ids=(await readdir(this.dir(a))).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n));const rows:Task[]=[];for(const f of ids){try{rows.push(await this.get(a,f.slice(0,-5)))}catch{/* unreadable/corrupt records not returned */}}return rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(offset,offset+limit)}
 async asset(a:string,id:string){const t=await this.get(a,id);if(t.status!=='delivered'||!t.assetName||!new RegExp('^'+safeId(id)+'\\.(png|jpg|webp|mp4)$').test(t.assetName))throw Error('ASSET_UNAVAILABLE');const p=join(this.dir(a),t.assetName);if((await lstat(p)).isSymbolicLink()||await realpath(p)!==join(await realpath(this.dir(a)),t.assetName))throw Error('STORAGE_UNSAFE');return p}
 async writeAsset(t:Task,bytes:Uint8Array,ext:string){if(!['png','jpg','webp','mp4'].includes(ext))throw Error('ASSET_INVALID');await this.init(t.account);const name=safeId(t.taskId)+'.'+ext;const p=join(this.dir(t.account),name),tmp=join(this.dir(t.account),'.'+randomUUID()+'.tmp');await writeFile(tmp,bytes,{flag:'wx',mode:0o600});await rename(tmp,p);return name}
}
export function publicTask(t:Task){const status=t.status==='submitting'?'outcome_unknown':t.status;return {taskId:t.taskId,type:t.type,model:t.model,status,createdAt:t.createdAt,...(t.assetName?{assetId:t.taskId}:{}),...(t.errorCode?{errorCode:t.errorCode}:{}),...(['queued','running','delivery_failed'].includes(status)?{retryAfterMs:5000}:{})}}
