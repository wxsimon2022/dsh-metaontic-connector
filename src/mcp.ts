#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import {z} from 'zod'
import {KEY_REF} from './contracts.js'
import {MediaService} from './service.js'
import {ProviderError} from './provider.js'
import {pathToFileURL} from 'node:url'
const empty=z.object({}).strict()
const id=z.object({taskId:z.string().uuid()}).strict()
const asset=z.object({assetId:z.string().uuid()}).strict()
const page=z.object({offset:z.number().int().min(0).max(10000).default(0),limit:z.number().int().min(1).max(50).default(20)}).strict()
const health=z.object({probe:z.boolean().default(false)}).strict()
const obj=(properties:Record<string,object>,required:string[]=[])=>({type:'object' as const,properties,required,additionalProperties:false})
const definitions=[
 {name:'media_health_check',description:'检查本地连接器配置，可选无付费模型列表探测。',inputSchema:obj({probe:{type:'boolean'}})},
 {name:'media_models_list',description:'列出已适配模型及参数，不代表账号已实测。',inputSchema:obj({})},
 {name:'media_task_get',description:'查询已存在的任务、重试取件，不提交生成。',inputSchema:obj({taskId:{type:'string'}},['taskId'])},
 {name:'media_history_list',description:'分页查询当前账户的本地历史。',inputSchema:obj({offset:{type:'integer',minimum:0,maximum:10000},limit:{type:'integer',minimum:1,maximum:50}})},
 {name:'media_asset_get',description:'读取已有本地作品的路径元数据，不自动显示、不重新生成。',inputSchema:obj({assetId:{type:'string'}},['assetId'])},
]
export function createServer(service=new MediaService(async()=>process.env[KEY_REF])){
 const server=new Server({name:'metaontic-ai',version:'0.1.0'},{capabilities:{tools:{}}})
 server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:definitions}))
 server.setRequestHandler(CallToolRequestSchema,async({params})=>{try{
 const a=params.arguments??{};let value:unknown
 switch(params.name){
  case 'media_health_check':value=await service.health(health.parse(a).probe);break
  case 'media_models_list':empty.parse(a);value=service.models();break
  case 'media_task_get':value=await service.get(id.parse(a).taskId);break
  case 'media_history_list':{const p=page.parse(a);value=await service.history(p.offset,p.limit);break}
  case 'media_asset_get':value=await service.asset(asset.parse(a).assetId);break
  default:throw Error('TOOL_NOT_FOUND')
 }
 return {content:[{type:'text',text:JSON.stringify(value)}]}
 }catch(e){const message=e instanceof ProviderError?e.code:e instanceof z.ZodError?'INVALID_ARGUMENT':e instanceof Error&&/^[A-Z_]+$/.test(e.message)?e.message:'OPERATION_FAILED';return {isError:true,content:[{type:'text',text:JSON.stringify({errorCode:message})}]}}})
 return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await createServer().connect(new StdioServerTransport())
