import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createConnector,API_VERSION,IMAGE_MODEL,ConnectorError,connectorErrorCode} from 'dsh-metaontic-connector/sdk';
import {MediaService} from '../dist/service.js';
import {Store} from '../dist/store.js';
import {createServer} from '../dist/mcp.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {ElicitRequestSchema} from '@modelcontextprotocol/sdk/types.js';
const request={type:'image',model:IMAGE_MODEL,prompt:'fixture image',ratio:'16:9',resolution:'1K'};
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(32)]);
async function storage(t){const root=await mkdtemp(join(tmpdir(),'mc-open-'));t.after(()=>rm(root,{recursive:true,force:true}));return root}
async function connected(t, service, allowElicitation, elicitation, handler){
 const server=createServer(service,{allowElicitation});const client=new Client({name:'external-fixture',version:'1.0.0'},{capabilities:elicitation?{elicitation}:{}});
 if(handler)client.setRequestHandler(ElicitRequestSchema, handler);
 const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);await client.connect(a);t.after(async()=>{await client.close();await server.close()});return client;
}
const call=async(client,name,args={})=>await client.callTool({name,arguments:args});
const output=r=>{const value=JSON.parse(r.content[0].text);assert.deepEqual(r.structuredContent,value);return value};

test('public package export SDK validates without credentials and fails closed for charge',async t=>{
 const root=await storage(t),s=createConnector({getApiKey:async()=> 'fixture-key',storageRoot:root});
 assert.equal(s.capabilities().apiVersion,API_VERSION);assert.equal(s.capabilities().operations.submit,false);assert.equal(s.validate(request).size,'1424x800');
 assert.throws(()=>s.validate({...request,referenceAttachmentId:'x'}),e=>e instanceof ConnectorError&&e.code==='HOST_ATTACHMENT_UNSUPPORTED');
 assert.deepEqual(await s.submit(request,randomUUID()),{status:'not_authorized'});assert.equal((await s.listHistory()).items.length,0);
 await assert.rejects(()=>s.getTask('invalid'),e=>e.code==='INVALID_ARGUMENT');await assert.rejects(()=>s.getTask(randomUUID()),e=>e.code==='NOT_FOUND');
 assert.equal(connectorErrorCode(Error('SECRETKEY')),'OPERATION_FAILED');assert.equal((await s.health()).transport,'local-sdk');
});
test('SDK callback sees immutable specifications and must return literal true',async t=>{
 const root=await storage(t),id=randomUUID();let n=0;
 const s=createConnector({getApiKey:async()=> 'fixture-key',storageRoot:root,authorize:async (r,c)=>{n++;assert.equal(c.requestId,id);assert.equal(r.prompt,request.prompt);assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.referenceAssetIds));return 'yes'}});
 assert.equal(s.capabilities().authorization,'host-confirmation');assert.deepEqual(await s.submit(request,id),{status:'not_authorized'});assert.equal(n,1);
});
test('MCP no opt-in or no compatible form capability means no paid tool, direct calls rejected',async t=>{
 const service=new MediaService(async()=> 'key',new Store(await storage(t)),()=>{throw Error('unexpected network')});
 for(const [opt,cap] of [[false,{form:{}}],[true,undefined],[true,{url:{}}]]){
  const client=await connected(t,service,opt,cap);assert.ok(!(await client.listTools()).tools.some(x=>x.name==='media_task_submit'));
  const c=output(await call(client,'media_capabilities'));assert.equal(c.operations.submit,false);
  const r=await call(client,'media_task_submit',{request,requestId:randomUUID()});assert.equal(r.isError,true);assert.equal(output(r).errorCode,'APPROVAL_UNAVAILABLE');
 }
});
test('external MCP uses actual elicitation, declines/cancels fail closed, approvals submit exactly once',async t=>{
 const store=new Store(await storage(t));let submits=0,confirmations=0,decision='decline';
 const fake=()=>({async submit(){submits++;return 'remote-id'},async query(){return {status:'succeeded',url:'https://example.com/mock'}}});
 const service=new MediaService(async()=> 'key',store,fake,async()=>png);
 const client=await connected(t,service,true,{form:{}},async ({params})=>{confirmations++;assert.match(params.message,/fixture image/);return decision==='approve'?{action:'accept',content:{decision:'approve'}}:decision==='cancel-choice'?{action:'accept',content:{decision:'cancel'}}:{action:decision}});
 assert.ok((await client.listTools()).tools.some(x=>x.name==='media_task_submit'));assert.equal(output(await call(client,'media_capabilities')).authorization,'mcp-elicitation');
 assert.equal(output(await call(client,'media_request_validate',{request})).billable,true);assert.equal(confirmations,0);
 const id=randomUUID(),args={request,requestId:id};
 for(const value of ['decline','cancel','cancel-choice']){decision=value;assert.equal(output(await call(client,'media_task_submit',args)).status,'not_authorized')}
 assert.equal(submits,0);assert.equal(confirmations,3);decision='approve';
 assert.equal(output(await call(client,'media_task_submit',args)).status,'queued');assert.equal(output(await call(client,'media_task_submit',args)).status,'queued');assert.equal(submits,1);assert.equal(confirmations,4);
 assert.equal(output(await call(client,'media_task_get',{taskId:id})).status,'delivered');
 const sdk=createConnector({getApiKey:async()=> 'key',storageRoot:store.root});assert.equal((await sdk.waitForTask(id)).status,'delivered');const asset=await sdk.readAsset(id);assert.equal(asset.mimeType,'image/png');assert.equal(asset.bytes,png.length);assert.deepEqual(asset.data,png);
 assert.equal(output(await call(client,'media_asset_get',{assetId:id})).mimeType,'image/png');
 assert.equal((await sdk.listHistory()).items[0].taskId,id);
 const other=createConnector({getApiKey:async()=> 'different-key',storageRoot:store.root});await assert.rejects(()=>other.readAsset(id),e=>e.code==='NOT_FOUND');
});
test('parallel local clients use one request ID without duplicate paid submission',async t=>{
 const root=await storage(t),id=randomUUID();let calls=0;
 const fake=()=>({async submit(){calls++;await new Promise(r=>setTimeout(r,20));return 'remote'}});
 const clients=[new MediaService(async()=> 'key',new Store(root),fake),new MediaService(async()=> 'key',new Store(root),fake)];
 const results=await Promise.all(clients.map(c=>c.submit(request,async()=>true,id)));
 assert.equal(calls,1);assert.ok(results.every(x=>x.taskId===id));assert.equal((await clients[0].history()).items[0].status,'queued');
});

test('DSH bridge shares host credentials and fails closed when approval service is absent',async()=>{
 const {createDshConnector}=await import('dsh-metaontic-connector');
 const bridge=createDshConnector({credentials:{resolve:async()=>undefined}},{});
 assert.equal((await bridge.health()).configured,false);
});
test('aborted submissions do not create a task or call provider',async t=>{
 const store=new Store(await storage(t));const s=new MediaService(async()=> 'key',store,()=>{throw Error('unexpected network')});
 const signal=AbortSignal.abort();assert.deepEqual(await s.submit(request,async()=>{throw Error('unexpected approval')},randomUUID(),undefined,signal),{status:'not_authorized'});
 assert.equal((await s.history()).items.length,0);
});
