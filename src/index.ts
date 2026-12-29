import {fileURLToPath} from 'node:url'
import { randomUUID } from 'node:crypto'
import {z} from 'zod'
import {KEY_REF,SERVER,jsonSchema,inputSchema,type Input} from './contracts.js'
import {MediaService} from './service.js'
import {ProviderError} from './provider.js'
import {rootDir} from './store.js'
import {createConnector} from './sdk.js'
export const name='metaontic-connector'
export const inject=['mcpManager','credentials','tools']
type Context = any
const empty={type:'object',properties:{},additionalProperties:false}
export async function askForCharge(ctx:Context,exec:Context,input:Input):Promise<boolean>{
 if(!exec?.agent||exec.signal?.aborted)return false
 try{
  const questions=exec.agent.ctx?.get?.('userQuestions')??ctx.get?.('userQuestions')
  const approval=exec.agent.ctx?.get?.('approval')??ctx.get?.('approval')
  if(!approval||!questions?.ask)return false
  const policy=approval.overrideOf?.(exec.agent.session)??approval.config?.policy
  if(policy==='never')return false
  const qid=randomUUID(),yes='同意本次付费生成',no='取消'
  const specifications=[input.model,input.ratio,input.resolution,input.type==='video'?input.duration+' 秒':'1 张',(input.referenceAssetIds.length||input.referenceAttachmentId)?'会上传已选参考图至 MetaOntic AI':'无参考图上传'].join('，')
  const timer=AbortSignal.timeout(270000),signal=exec.signal?AbortSignal.any([exec.signal,timer]):timer
  const result=await questions.ask({agent:exec.agent,signal,...(exec.callId?{wait:{callId:exec.callId}}:{}),questions:[{id:qid,header:'生成确认',question:'本次可能产生模型费用（具体以渠道计费为准）。'+specifications+'。创作内容：'+input.prompt, multiSelect:false,options:[{label:yes},{label:no}]}]})
  const answer=result?.answers?.find((x:any)=>x.id===qid)
  return !signal.aborted&&!answer?.custom&&Array.isArray(answer?.selected)&&answer.selected.length===1&&answer.selected[0]===yes
 }catch{return false}
}
// Public DSH bridge for another trusted plugin's current tool execution.
export function createDshConnector(ctx:Context,exec:Context){
 return createConnector({getApiKey:async()=>{const value=await ctx.credentials.resolve(KEY_REF);return value?.value},storageRoot:rootDir(),authorize:async input=>askForCharge(ctx,exec,input)})
}
export function apply(ctx:Context){
 const env={METAONTIC_CONNECTOR_MCP_APPROVAL:'disabled',METAONTIC_CONNECTOR_HOME:rootDir(),[KEY_REF]:'${credential:'+KEY_REF+'}'}
 // Official DSH MCP manager owns lifecycle and reconnection. Exact local entry is bundled.
 ctx.mcpManager.register(SERVER,{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp.js',import.meta.url))],env,toolLoading:'on-demand',toolCallTimeoutMs:60000})
 const service=new MediaService(async()=>{const value=await ctx.credentials.resolve(KEY_REF);return value?.value})
 const add=(name:string,description:string,parameters:object,execute:(args:any,exec:any)=>Promise<unknown>)=>{
   ctx.effect(()=>ctx.tools.register({name,description,parameters,output:{schema:{type:'object',additionalProperties:true},render:(_args:unknown,value:unknown)=>[{type:'text',text:JSON.stringify(value)}]},timeoutMs:300000,async execute(args:any,exec:any){try{return await execute(args,exec)}catch(e){return {errorCode:e instanceof z.ZodError?'INVALID_ARGUMENT':e instanceof ProviderError?e.code:e instanceof Error&&/^[A-Z_]+$/.test(e.message)?e.message:'OPERATION_FAILED'}}}}),name)
 }
 add('metaontic_media_references','列出当前会话用户实际上传的图片附件 ID；仅显示元数据，不联网。',empty,async (_a,e)=>({images:(await references(ctx,e)).map(ref=>({attachmentId:ref.attachmentId,mediaType:ref.mediaType,bytes:ref.bytes}))}))
 // Never expose billable submit over the ungated MCP transport. Native tool asks host directly.
 add('metaontic_connector_health','只读检查 MetaOntic AI 本地配置，可选探测连接。',{...empty,properties:{probe:{type:'boolean'}}},async a=>service.health(a?.probe===true))
 add('metaontic_media_submit','生成图片或视频。必须先确定规格；工具内会弹出实际宿主审批，未批准不提交。requestId 使用本次唯一 UUID；同一次重试必须复用。', {type:'object',properties:{request:{...jsonSchema},requestId:{type:'string'}},required:['request','requestId'],additionalProperties:false},async (a,e)=>{
   const {request,requestId}=z.object({request:inputSchema,requestId:z.string().uuid()}).strict().parse(a)
   const bytes=request.referenceAttachmentId?await readReference(ctx,e,request.referenceAttachmentId):undefined
   return service.submit(request,i=>askForCharge(ctx,e,i),requestId,bytes,e?.signal)
 })
}

const IMAGE_TYPES=new Set(['image/png','image/jpeg','image/webp'])
async function references(ctx:Context,exec:Context):Promise<any[]>{
 const session=exec?.agent?.session, attachments=exec?.agent?.ctx?.get?.('attachments')??ctx.get?.('attachments');
 if(!session?.readEvents||!attachments?.readImage)return []
 const events=await session.readEvents(),refs=new Map<string,any>()
 if(!Array.isArray(events))return []
 for(const event of events){
   if(event?.type!=='user/message'||event.data?.source?.kind!=='user'||event.data.role!=='user'||!Array.isArray(event.data.content))continue
   for(const part of event.data.content){const r=part?.attachment;if(part?.type==='image'&&typeof r?.attachmentId==='string'&&r.attachmentId.length<=300&&IMAGE_TYPES.has(r.mediaType)&&Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=8*1024*1024)refs.set(r.attachmentId,r)}
 }
 return [...refs.values()].slice(-50)
}
export async function readReference(ctx:Context,exec:Context,id:string){
 const r=(await references(ctx,exec)).find(x=>x.attachmentId===id)
 if(!r||exec.signal?.aborted)throw Error('REFERENCE_UNAVAILABLE')
 const attachments=exec.agent.ctx?.get?.('attachments')??ctx.get?.('attachments')
 const image=await attachments.readImage(r,exec.signal)
 if(exec.signal?.aborted||!(image?.data instanceof Uint8Array)||image.ref?.attachmentId!==id||image.ref?.mediaType!==r.mediaType||image.data.byteLength!==r.bytes)throw Error('REFERENCE_INVALID')
 return image.data as Uint8Array
}
