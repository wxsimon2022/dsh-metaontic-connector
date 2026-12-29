import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { request as httpsRequest } from 'node:https'
import { BASE,imageSize,type Input } from './contracts.js'
export class ProviderError extends Error {constructor(readonly code:string,readonly rejected=false){super(code)}}
const done=new Set(['succeeded','success','completed','complete','done','finished'])
const failed=new Set(['failed','failure','error','cancelled','canceled','expired'])
const pending=new Set(['queued','pending','running','processing','submitted','in_progress','created'])
function remoteId(v:unknown){if(typeof v!=='string'||v.length<1||v.length>512||v==='.'||v==='..')throw new ProviderError('SUBMIT_OUTCOME_UNKNOWN');return v}
export function mediaType(bytes:Uint8Array,expected:'image'|'video'){
 const b=Buffer.from(bytes)
 if(expected==='image'){
 if(b.length>24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {ext:'png',mime:'image/png'}
 if(b.length>4&&b[0]===255&&b[1]===216&&b[2]===255&&b[b.length-2]===255&&b[b.length-1]===217)return {ext:'jpg',mime:'image/jpeg'}
 if(b.length>16&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return {ext:'webp',mime:'image/webp'}
 }else if(b.length>24&&b.toString('ascii',4,8)==='ftyp'&&b.includes(Buffer.from('moov'))&&b.includes(Buffer.from('mdat')))return {ext:'mp4',mime:'video/mp4'}
 throw new ProviderError('ASSET_INVALID')
}
// Restrict provider-supplied result URLs to HTTPS and public IPv4; pin DNS to prevent rebinding.
// No headers or credentials are forwarded and redirects are never followed.
export function publicIPv4(ip:string){if(isIP(ip)!==4)return false;const [a=0,b=0,c=0]=ip.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&[168,0].includes(b)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113)}
export async function download(url:string,max:number):Promise<Uint8Array>{
 const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!u.hostname.includes('.')||isIP(u.hostname))throw new ProviderError('ASSET_URL_INVALID')
 const records=await lookup(u.hostname,{all:true,family:4});if(!records.length||records.some(x=>!publicIPv4(x.address)))throw new ProviderError('ASSET_URL_INVALID')
 const ip=records[0]!.address
 return new Promise((resolve,reject)=>{const req=httpsRequest({hostname:ip,servername:u.hostname,path:u.pathname+u.search,headers:{Host:u.hostname},method:'GET',signal:AbortSignal.timeout(25000)},res=>{
   if(res.statusCode!==200||Number(res.headers['content-length'])>max){res.destroy();reject(new ProviderError('DELIVERY_FAILED'));return}
   let size=0;const chunks:Buffer[]=[];res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>max){res.destroy(new ProviderError('ASSET_TOO_LARGE'));return}chunks.push(chunk)});res.on('end',()=>resolve(Buffer.concat(chunks)));res.on('error',reject)
 });req.on('error',reject);req.end()})
}
type Fetch = typeof fetch
export class Provider {
 constructor(private readonly key:string,private readonly fetcher:Fetch=fetch){}
 async call(path:string,body?:object):Promise<any>{
  let r:Response;try{r=await this.fetcher(BASE+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+this.key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(25000)})}catch{throw new ProviderError(body?'SUBMIT_OUTCOME_UNKNOWN':'NETWORK_ERROR')}
  if(!r.ok){let reject=[400,401,403,404,413,415,422].includes(r.status);throw new ProviderError(r.status===401||r.status===403?'AUTH_FAILED':reject?'PROVIDER_REJECTED':body?'SUBMIT_OUTCOME_UNKNOWN':'QUERY_FAILED',reject)}
  try{const data=await r.json();if(!data||typeof data!=='object'||data.error)throw Error();return data}catch{throw new ProviderError(body?'SUBMIT_OUTCOME_UNKNOWN':'QUERY_FAILED')}
 }
 async health(){try{await this.call('/v1/models');return {configured:true,authenticated:true}}catch(e){return {configured:true,authenticated:false,errorCode:e instanceof ProviderError?e.code:'NETWORK_ERROR'}}}
 async submit(i:Input,reference?:string){
  if(i.type==='image'){const data=await this.call('/v1/tasks/doubao',{model:i.model,prompt:i.prompt,size:imageSize(i),n:1,response_format:'url',watermark:false,...(reference?{image:[reference]}:{})});return remoteId(data.task_id||data.id)}
  const data=await this.call('/doubao/api/v3/contents/generations/tasks',{model:i.model,content:[{type:'text',text:i.prompt},...(reference?[{type:'image_url',image_url:{url:reference},role:'first_frame'}]:[])],duration:i.duration,ratio:i.ratio,resolution:i.resolution,generate_audio:i.generateAudio,watermark:false});return remoteId(data.id||data.task_id)
 }
 async query(type:'image'|'video',id:string):Promise<{status:'running'|'failed'|'succeeded';url?:string}>{
  const path=(type==='image'?'/v1/tasks/':'/doubao/api/v3/contents/generations/tasks/')+encodeURIComponent(remoteId(id))
  const data=await this.call(path);const status=String(data.status??'').toLowerCase()
  if(failed.has(status))return {status:'failed'}
  if(pending.has(status))return {status:'running'}
  if(!done.has(status))throw new ProviderError('UNKNOWN_TASK_STATUS')
  if(type==='image'){const a=await this.call(path+'/artifacts');return {status:'succeeded',url:Array.isArray(a.artifacts)?a.artifacts.find((x:any)=>/image/i.test(x?.type)&&typeof x.content_url==='string')?.content_url:undefined}}
  return {status:'succeeded',url:typeof data.content?.video_url==='string'?data.content.video_url:typeof data.video_url==='string'?data.video_url:undefined}
 }
}
