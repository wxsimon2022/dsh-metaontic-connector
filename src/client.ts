// DSH native plugin-bundle configuration slot. Credential values are write-only.
declare const window:any
const PACKAGE='dsh-metaontic-connector',REF='METAONTIC_CONNECTOR_API_KEY'
window.__ModuleLoader__.load({id:PACKAGE,factory:(require:any)=>{
 const React=require('react'),h=React.createElement
 return {inject:['slots','remote'],apply(ctx:any){
  const credentials=ctx.remote?.credentials
  function Page(props:any){
    const [info,setInfo]=React.useState(null),[key,setKey]=React.useState(''),[busy,setBusy]=React.useState(false),[status,setStatus]=React.useState('')
    async function refresh(){try{if(!credentials?.describe)throw Error();const v=await credentials.describe([REF]);setInfo(v[REF]);setStatus('')}catch{setStatus('当前 DSH 版本无法访问凭据设置。')}}
    React.useEffect(()=>{void refresh()},[])
    async function save(e:any){e?.preventDefault();if(!key.trim()||busy||!credentials?.set)return;setBusy(true);try{await credentials.set(REF,key.trim());setKey('');await refresh();setStatus('配置已保存；可在对话中测试连接。')}catch{setStatus('保存失败，请检查宿主凭据权限。')}finally{setBusy(false)}}
    async function clear(){if(busy||!credentials?.unset)return;setBusy(true);try{await credentials.unset(REF);setKey('');await refresh();setStatus('已移除保存在 DSH 的密钥；环境变量可能仍存在。')}catch{setStatus('清除失败')}finally{setBusy(false)}}
    if(props?.view==='summary')return h('span',null,info?.configured?'已配置':'未配置')
    return h('form',{onSubmit:save,style:{padding:'12px',display:'grid',gap:'10px'}},h('h3',null,'MetaOntic AI 连接器'),h('label',null,'API Key',h('input',{type:'password',autoComplete:'new-password',spellCheck:false,value:key,onChange:(e:any)=>setKey(e.target.value),placeholder:info?.configured?'已配置，留空保持原值':'输入 API Key',disabled:busy||!info?.writable,style:{display:'block',width:'100%',marginTop:'6px'}})),h('div',null,h('button',{type:'submit',disabled:busy||!key.trim()||!info?.writable},'保存'),h('button',{type:'button',disabled:busy||!info?.writable||!info?.configured,onClick:clear,style:{marginLeft:'10px'}},'清除保存的密钥')),h('p',{role:'status'},status||'密钥由 DSH 本地凭据提供方保存，不回显。连接检查不调用生成模型。'))
  }
  ctx.effect(()=>ctx.slots.inject('plugins.bundle.config',()=>ctx.slots.register({name:'plugins.bundle.config',key:PACKAGE},Page)),PACKAGE+': configuration')
 }}
}})
export {}
