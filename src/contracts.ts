import { z } from 'zod'
export const KEY_REF = 'METAONTIC_CONNECTOR_API_KEY'
export const BASE = 'https://ai.bileego.com'
export const SERVER = 'metaontic-ai'
export const IMAGE_MODEL = 'doubao-seedream-5-5-261028'
export const VIDEO_MODEL = 'doubao-seedance-2-0-mini-260615'
const sizes = {'1:1':['1024x1024','2048x2048'],'4:3':['1152x864','2368x1776'],'3:2':['1248x832','2496x1664'],'16:9':['1424x800','2816x1584'],'3:4':['864x1152','1776x2368'],'2:3':['832x1248','1664x2496'],'9:16':['800x1424','1584x2816']} as const
const id = z.string().uuid()
const common = { prompt:z.string().trim().min(1).max(12000), referenceAssetIds:z.array(id).max(1).default([]), referenceAttachmentId:z.string().min(1).max(300).optional() }
export const inputSchema = z.discriminatedUnion('type',[
 z.object({...common,type:z.literal('image'),model:z.literal(IMAGE_MODEL),ratio:z.enum(['1:1','4:3','3:2','16:9','3:4','2:3','9:16']),resolution:z.enum(['1K','2K'])}).strict(),
 z.object({...common,type:z.literal('video'),model:z.literal(VIDEO_MODEL),ratio:z.enum(['1:1','4:3','16:9','3:4','9:16']),resolution:z.enum(['480p','720p']),duration:z.number().int().min(4).max(15),generateAudio:z.boolean().default(true)}).strict()
])
export type Input = z.infer<typeof inputSchema>
export function imageSize(i: Extract<Input,{type:'image'}>) { return sizes[i.ratio][i.resolution==='1K'?0:1] }
export const models = [{id:IMAGE_MODEL,type:'image',ratios:Object.keys(sizes),resolutions:['1K','2K'],maxReferences:1},{id:VIDEO_MODEL,type:'video',ratios:['1:1','4:3','16:9','3:4','9:16'],resolutions:['480p','720p'],duration:[4,15],maxReferences:1}]
export const safeId = (s: unknown) => id.parse(s)
export const jsonSchema = {type:'object',properties:{type:{type:'string',enum:['image','video']},prompt:{type:'string',minLength:1,maxLength:12000},model:{type:'string',enum:[IMAGE_MODEL,VIDEO_MODEL]},ratio:{type:'string'},resolution:{type:'string'},duration:{type:'integer',minimum:4,maximum:15},generateAudio:{type:'boolean'},referenceAssetIds:{type:'array',items:{type:'string'},maxItems:1},referenceAttachmentId:{type:'string',maxLength:300}},required:['type','prompt','model','ratio','resolution'],additionalProperties:false}
