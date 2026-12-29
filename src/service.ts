import {randomUUID} from 'node:crypto'
import {readFile,stat} from 'node:fs/promises'
import {inputSchema,models,safeId,type Input} from './contracts.js'
import {Store,accountId,publicTask,requestHash,type Task} from './store.js'
import {Provider,ProviderError,download,mediaType} from './provider.js'
export type Consent=(input:Input)=>Promise<boolean>
export class MediaService {
 constructor(private readonly getKey:()=>Promise<string|undefined>,readonly store=new Store(),private readonly makeProvider=(key:string)=>new Provider(key),private readonly fetchAsset=download){}
 async key(){const k=(await this.getKey())?.trim();if(!k)throw Error('CONFIG_MISSING');return k}
 async health(probe=false){const k=(await this.getKey())?.trim();return {transport:'local-stdio',...(k&&probe?await this.makeProvider(k).health():{configured:!!k,authenticated:'untested'})}}
 models(){return {models,evidence:'adapter-contract; actual availability depends on account'}}
 async submit(raw:unknown,approve:Consent,id:string=randomUUID(),uploaded?:Uint8Array,signal?:AbortSignal){
   const input=inputSchema.parse(raw), key=await this.key(),account=accountId(key)
   const taskId=safeId(id)
   let previous:Task|undefined
   try{previous=await this.store.get(account,taskId)}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
   if(previous){if(previous.requestHash!==requestHash(input))throw Error('REQUEST_ID_CONFLICT');return publicTask(previous)}
   let reference:string|undefined
   if(input.referenceAttachmentId&&input.referenceAssetIds.length)throw Error('REFERENCE_CONFLICT')
   if(input.referenceAttachmentId){if(!uploaded||uploaded.length>8*1024*1024)throw Error('REFERENCE_UNAVAILABLE');const {mime}=mediaType(uploaded,'image');reference='data:'+mime+';base64,'+Buffer.from(uploaded).toString('base64')}
   if(uploaded&&!input.referenceAttachmentId)throw Error('REFERENCE_CONFLICT')
   if(input.referenceAssetIds.length){const f=await this.store.asset(account,input.referenceAssetIds[0]!);const max=12*1024*1024;if((await stat(f)).size>max)throw Error('REFERENCE_TOO_LARGE');const bytes=await readFile(f);if(bytes.length>max)throw Error('REFERENCE_TOO_LARGE');const {mime}=mediaType(bytes,'image');reference='data:'+mime+';base64,'+bytes.toString('base64')}
   if(signal?.aborted||!await approve(input)||signal?.aborted)return {status:'not_authorized'}
   if(await this.key()!==key)throw Error('CREDENTIAL_CHANGED')
   if(signal?.aborted)return {status:'not_authorized'}
   let t:Task
   try{t=await this.store.create(account,taskId,input)}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;const old=await this.store.get(account,taskId);if(old.requestHash!==requestHash(input))throw Error('REQUEST_ID_CONFLICT');return publicTask(old)}
   if(signal?.aborted){t.status='failed';t.errorCode='REQUEST_CANCELLED';await this.store.save(t);return publicTask(t)}
   try{t.providerTaskId=await this.makeProvider(key).submit(input,reference);t.status='queued'}catch(e){t.status=e instanceof ProviderError&&e.rejected?'failed':'outcome_unknown';t.errorCode=e instanceof ProviderError?e.code:'SUBMIT_OUTCOME_UNKNOWN'}
   await this.store.save(t);return publicTask(t)
 }
 private flights=new Map<string,Promise<ReturnType<typeof publicTask>>>()
 async get(taskId:string){const key=await this.key(),a=accountId(key),id=safeId(taskId),f=a+id
   const pending=this.flights.get(f);if(pending)return pending
   const op=this.query(key,a,id);this.flights.set(f,op)
   try{return await op}finally{this.flights.delete(f)}
 }
 async query(key:string,a:string,id:string){
   const t=await this.store.get(a,id)
   if(['delivered','failed','outcome_unknown','submitting'].includes(t.status))return publicTask(t)
   if(!t.providerTaskId)throw Error('TASK_ID_UNAVAILABLE')
   const result=await this.makeProvider(key).query(t.type,t.providerTaskId)
   if(result.status==='failed'){t.status='failed';t.errorCode='UPSTREAM_FAILED'}
   else if(result.status==='running'){t.status='running'}
   else {try{if(!result.url)throw Error('ASSET_MISSING');const bytes=await this.fetchAsset(result.url,(t.type==='image'?24:48)*1024*1024);const {ext}=mediaType(bytes,t.type);t.assetName=await this.store.writeAsset(t,bytes,ext);t.status='delivered';delete t.errorCode}catch{t.status='delivery_failed';t.errorCode='DELIVERY_FAILED'}}
   await this.store.save(t);return publicTask(t)
 }
 async history(offset=0,limit=20){const a=accountId(await this.key());return {items:(await this.store.list(a,offset,limit)).map(publicTask),offset,limit}}
 async asset(id:string){const path=await this.store.asset(accountId(await this.key()),id);const {size}=await stat(path);const mime=path.endsWith('.mp4')?'video/mp4':path.endsWith('.png')?'image/png':path.endsWith('.webp')?'image/webp':'image/jpeg';return {assetId:id,path,mimeType:mime,bytes:size,presentation:'local_file_only; host display not verified'}}
 async readAsset(id:string){const asset=await this.asset(id);const max=(asset.mimeType==='video/mp4'?48:24)*1024*1024;if(asset.bytes>max)throw Error('ASSET_TOO_LARGE');const data=await readFile(asset.path);if(data.length>max)throw Error('ASSET_TOO_LARGE');mediaType(data,asset.mimeType==='video/mp4'?'video':'image');return {...asset,data}}
}
