import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MediaService} from '../dist/service.js';
import {Store} from '../dist/store.js';
import {Provider,ProviderError,publicIPv4} from '../dist/provider.js';
import {IMAGE_MODEL,VIDEO_MODEL,inputSchema,KEY_REF} from '../dist/contracts.js';
import {apply,askForCharge} from '../dist/index.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';

const image={type:'image',model:IMAGE_MODEL,prompt:'test product',ratio:'1:1',resolution:'1K',referenceAssetIds:[]}
const video={type:'video',model:VIDEO_MODEL,prompt:'test video',ratio:'16:9',resolution:'480p',duration:10,generateAudio:false,referenceAssetIds:[]}
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(32)])
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'mc-'));t.after(()=>rm(root,{recursive:true,force:true}));return new Store(root)}
test('models enforce ratio resolution and duration',()=>{assert.equal(inputSchema.parse(image).type,'image');assert.throws(()=>inputSchema.parse({...video,duration:16}));assert.throws(()=>inputSchema.parse({...image,ratio:'invalid'}));assert.throws(()=>inputSchema.parse({...image,confirmed:true}))});
test('no approval means no network or task',async t=>{const s=new MediaService(async()=>'key',await fixture(t),()=>{throw Error('unexpected network')});assert.deepEqual(await s.submit(image,async()=>false),{status:'not_authorized'});assert.equal((await s.history()).items.length,0)})
test('approved task submits once, survives restart, retries delivery only',async t=>{
 const store=await fixture(t);let submits=0,queries=0,downloads=0
 const fake=()=>({async submit(){submits++;return 'remote-id'},async query(){queries++;return {status:'succeeded',url:'https://example.com/result'}}})
 const dl=async()=>{downloads++;if(downloads===1)throw Error('network');return png}
 const s=new MediaService(async()=>'key',store,fake,dl),id=randomUUID()
 assert.equal((await s.submit(image,async()=>true,id)).status,'queued')
 assert.equal((await s.submit(image,async()=>true,id)).status,'queued')
 assert.equal((await s.get(id)).status,'delivery_failed')
 const restarted=new MediaService(async()=>'key',store,fake,dl)
 assert.equal((await restarted.get(id)).status,'delivered')
 assert.equal((await restarted.get(id)).status,'delivered')
 assert.equal(submits,1);assert.equal(queries,2);assert.equal(downloads,2)
 assert.deepEqual(await readFile((await restarted.asset(id)).path),png)
 await assert.rejects(()=>restarted.submit({...image,prompt:'different'},async()=>true,id),/REQUEST_ID_CONFLICT/)
 assert.equal((await new MediaService(async()=>'other-key',store,fake,dl).history()).items.length,0)
})
test('unknown submit never automatically retries',async t=>{let n=0;const s=new MediaService(async()=>'key',await fixture(t),()=>({async submit(){n++;throw new ProviderError('SUBMIT_OUTCOME_UNKNOWN')}}));const id=randomUUID();assert.equal((await s.submit(image,async()=>true,id)).status,'outcome_unknown');assert.equal((await s.submit(image,async()=>true,id)).status,'outcome_unknown');assert.equal(n,1)})
test('provider image/video requests match documented endpoint, do not leak key',async()=>{
 const observed=[];const p=new Provider('test-key',async(url,opt)=>{observed.push({url,body:JSON.parse(opt.body)});return new Response(JSON.stringify({id:'t'}))})
 await p.submit(image);await p.submit(video,'data:image/png;base64,AAAA')
 assert.equal(observed[0].url,'https://ai.bileego.com/v1/tasks/doubao');assert.equal(observed[0].body.size,'1024x1024');assert.equal(observed[1].body.duration,10);assert.equal(observed[1].body.content[1].role,'first_frame');assert.ok(!JSON.stringify(observed).includes('test-key'))
 for(const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.1.1','192.0.2.1','100.64.0.1','::1'])assert.equal(publicIPv4(ip),false)
})
test('host approval fails closed without real answer',async()=>{
 let q;const answerer={ask:async a=>{q=a;return {answers:[{id:a.questions[0].id,selected:['同意本次付费生成']}]}}}
 const ctx={get:n=>n==='userQuestions'?answerer:{config:{policy:'ask'}}},exec={agent:{session:{}}}
 assert.equal(await askForCharge({},exec,image),false)
 assert.equal(await askForCharge(ctx,exec,image),true)
 assert.match(q.questions[0].question,/可能产生模型费用/)
 assert.equal(await askForCharge({get:n=>n==='approval'?{config:{policy:'never'}}:answerer},exec,image),false)
})
test('DSH adapter registers local entry and native paid action; never injects key literal',()=>{
 const seen=[];const ctx={mcpManager:{register:(name,opts)=>seen.push({name,opts})},credentials:{resolve:async()=>undefined},tools:{register:tool=>{seen.push(tool);return()=>{}}},effect:fn=>fn()}
 apply(ctx);assert.equal(seen[0].opts.transport,'stdio');assert.equal(seen[0].opts.env[KEY_REF],'${credential:'+KEY_REF+'}');assert.equal(seen[0].opts.toolLoading,'on-demand');assert.ok(seen.some(x=>x.name==='metaontic_media_submit'))
})
test('real stdio process negotiates MCP, calls no-charge health, exposes NO paid submit',async t=>{
 const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist/mcp.js',import.meta.url))],env:{[KEY_REF]:''},stderr:'pipe'})
 const client=new Client({name:'smoke',version:'1.0.0'});t.after(()=>client.close())
 await client.connect(transport);const {tools}=await client.listTools();assert.ok(tools.some(x=>x.name==='media_health_check'));assert.ok(!tools.some(x=>/submit/.test(x.name)))
 const result=await client.callTool({name:'media_health_check',arguments:{}})
 assert.equal(JSON.parse(result.content[0].text).configured,false)
})
test('reference injection requires an actual user-origin attachment',async()=>{
 const {readReference}=await import('../dist/index.js');const ref={attachmentId:'img-1',mediaType:'image/png',bytes:png.length}
 const ctx={get:()=>({readImage:async()=>({ref,data:png})})}
 const e={agent:{session:{readEvents:async()=>[{type:'user/message',data:{source:{kind:'user'},role:'user',content:[{type:'image',attachment:ref}]}}]}}}
 assert.deepEqual(await readReference(ctx,e,'img-1'),png);await assert.rejects(()=>readReference(ctx,e,'unknown'),/REFERENCE_UNAVAILABLE/)
})
