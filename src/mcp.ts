#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import {z} from 'zod'
import {KEY_REF,jsonSchema,type Input} from './contracts.js'
import {MediaService} from './service.js'
import {capabilities,connectorErrorCode,packageVersion,validateRequest} from './sdk.js'
import {pathToFileURL} from 'node:url'
const empty=z.object({}).strict()
const id=z.object({taskId:z.string().uuid()}).strict()
const asset=z.object({assetId:z.string().uuid()}).strict()
const page=z.object({offset:z.number().int().min(0).max(10000).default(0),limit:z.number().int().min(1).max(50).default(20)}).strict()
const health=z.object({probe:z.boolean().default(false)}).strict()
const obj=(properties:Record<string,object>,required:string[]=[])=>({type:'object' as const,properties,required,additionalProperties:false})
const externalRequestSchema={...jsonSchema,properties:Object.fromEntries(Object.entries(jsonSchema.properties).filter(([name])=>name!=='referenceAttachmentId'))}
const definitions=[
 {name:'media_capabilities',description:'发现连接器协议版本、模型、授权模式及可用操作。',inputSchema:obj({})},
 {name:'media_request_validate',description:'校验图片或视频请求规格，不调用模型、不产生费用。',inputSchema:obj({request:externalRequestSchema},['request'])},
 {name:'media_health_check',description:'检查本地连接器配置，可选无付费模型列表探测。',inputSchema:obj({probe:{type:'boolean'}})},
 {name:'media_models_list',description:'列出已适配模型及参数，不代表账号已实测。',inputSchema:obj({})},
 {name:'media_task_get',description:'查询已存在的任务、重试取件，不提交生成。',inputSchema:obj({taskId:{type:'string'}},['taskId'])},
 {name:'media_history_list',description:'分页查询当前账户的本地历史。',inputSchema:obj({offset:{type:'integer',minimum:0,maximum:10000},limit:{type:'integer',minimum:1,maximum:50}})},
 {name:'media_asset_get',description:'读取已有本地作品的路径、类型、字节数，不重新生成。',inputSchema:obj({assetId:{type:'string'}},['assetId'])},
]
const submitDefinition={name:'media_task_submit',description:'仅可信启用人工 MCP elicitation 的宿主可使用。实际宿主确认后提交一次付费生成；重试必须复用 requestId。',inputSchema:obj({request:externalRequestSchema,requestId:{type:'string',format:'uuid'}},['request','requestId'])}
export interface McpOptions { allowElicitation?: boolean }
export function createServer(service=new MediaService(async()=>process.env[KEY_REF]), options:McpOptions={}){
 const server=new Server({name:'metaontic-ai',version:packageVersion},{capabilities:{tools:{}}})
 const enabled=()=>{
   const c=server.getClientCapabilities()?.elicitation
   return options.allowElicitation===true && !!c && ('form' in c || Object.keys(c).length===0)
 }
 server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:enabled()?[...definitions,submitDefinition]:definitions}))
 server.setRequestHandler(CallToolRequestSchema,async({params},extra)=>{try{
 const a=params.arguments??{};let value:unknown
 switch(params.name){
  case 'media_capabilities':empty.parse(a);value=capabilities(enabled()?'mcp-elicitation':'none');break
  case 'media_request_validate':value=validateRequest(z.object({request:z.unknown()}).strict().parse(a).request);break
  case 'media_health_check':value=await service.health(health.parse(a).probe);break
  case 'media_models_list':empty.parse(a);value=service.models();break
  case 'media_task_get':value=await service.get(id.parse(a).taskId);break
  case 'media_history_list':{const p=page.parse(a);value=await service.history(p.offset,p.limit);break}
  case 'media_asset_get':value=await service.asset(asset.parse(a).assetId);break
  case 'media_task_submit':{
   if(!enabled())throw Error('APPROVAL_UNAVAILABLE')
   const parsed=z.object({request:z.unknown(),requestId:z.string().uuid()}).strict().parse(a)
   const {request}=validateRequest(parsed.request)
   const consent=async(input:Input)=>{
    if(extra.signal.aborted)return false
    try{
     const message='MetaOntic AI 付费生成确认 / Paid generation approval. 内容及已选参考图将发送到模型服务，费用以渠道为准。\n'+JSON.stringify({requestId:parsed.requestId,request:input},null,2)
     const result=await server.elicitInput({message,requestedSchema:{type:'object',properties:{decision:{type:'string',enum:['approve','cancel'],title:'Confirm this paid request'}},required:['decision']}},{signal:extra.signal,timeout:240000,relatedRequestId:extra.requestId})
     return !extra.signal.aborted&&result.action==='accept'&&result.content?.decision==='approve'
    }catch{return false}
   }
   value=await service.submit(request,consent,parsed.requestId,undefined,extra.signal);break
  }
  default:throw Error('TOOL_NOT_FOUND')
 }
 return {content:[{type:'text',text:JSON.stringify(value)}],...(value&&typeof value==='object'?{structuredContent:value as Record<string,unknown>}:{})}
 }catch(e){const errorCode=connectorErrorCode(e);return {isError:true,content:[{type:'text',text:JSON.stringify({errorCode})}],structuredContent:{errorCode}}}})
 return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await createServer(undefined,{allowElicitation:process.env.METAONTIC_CONNECTOR_MCP_APPROVAL==='interactive'}).connect(new StdioServerTransport())
