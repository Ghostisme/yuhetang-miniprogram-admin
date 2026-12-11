import ResponsiveTable from './components/ResponsiveTable'
import {ActionButton,TextInput,SelectInput} from './components/AdminControls'
import {useEffect,useState} from 'react'
import {Select} from 'antd'
import {Download} from 'lucide-react'
import {api} from './api'
import type {Ctx} from './Admin'
import type {Row} from './types'
import ImportExamples from './ImportExamples'
import './data-imports.css'

const kinds:Row={'store-services':'门店品项资料',members:'会员基础资料',therapists:'调理师资料',stores:'门店资料',services:'总部品牌养护品项资料','dianping-customers':'大众点评客户','dianping-orders':'大众点评订单 / 预约记录'}
const endpoint=(kind:string)=>kind.startsWith('dianping-')?'/api/admin/dianping/imports/'+kind.slice(9):'/api/admin/imports/'+kind
const previewLabels:Record<string,string>={steps:'养护步骤',detailImages:'详情图'}

async function downloadTemplate(kind:string){
  const response=await fetch(endpoint(kind)+'/template',{headers:{Authorization:'Bearer '+sessionStorage.getItem('yht-admin-token')}})
  if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.message||'模板下载失败。')}
  const url=URL.createObjectURL(await response.blob()),link=document.createElement('a')
  link.href=url;link.download=`裕和堂-${kinds[kind]}-模板.xlsx`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export default function DataImports({ctx}:{ctx:Ctx}){
  const available=Object.keys(kinds).filter(key=>key==='store-services'?ctx.can('services:write'):ctx.me.hq&&ctx.can('imports:write'))
  const [choice,setKind]=useState(ctx.me.hq&&ctx.can('imports:write')?'members':'store-services'),[preview,setPreview]=useState<Row|null>(null),[error,setError]=useState(''),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false)
  const [mode,setMode]=useState('SELECTED'),[targets,setTargets]=useState<string[]>(ctx.me.hq?(ctx.store?[ctx.store]:[]):[ctx.me.storeId])
  const kind=available.includes(choice)?choice:available[0]||'',branch=kind==='store-services',dianping=kind.startsWith('dianping-'),service=branch||kind==='services'
  const branches=ctx.stores.filter(store=>ctx.me.hq||store.id===ctx.me.storeId)
  function invalidate(){setPreview(null);setError('')}
  useEffect(()=>{setTargets(ctx.me.hq?(ctx.store?[ctx.store]:[]):[ctx.me.storeId]);setPreview(null);setError('')},[ctx.store,ctx.me.hq,ctx.me.storeId])
  const step=preview?.committed?3:preview?.valid?2:file?1:0
  async function upload(commit:boolean){
    if(!file||busy)return
    setBusy(true);setError('')
    try{
      const form=new FormData();form.append('file',file)
      if(branch){form.append('mode',mode);if(mode==='SELECTED')for(const id of targets)form.append('storeIds',id);if(commit)form.append('previewToken',preview?.previewToken||'')}
      const result=await api<Row>(`${endpoint(kind)}?commit=${commit}`,{method:'POST',body:form})
      setPreview({...result,committed:commit})
      if(commit){if(kind==='stores')await ctx.refreshStores();ctx.notify(branch?`门店品项导入完成：${result.storeCount} 家门店，新增 ${result.created}、更新 ${result.updated}、跳过 ${result.skipped} 项。`:dianping?`点评资料导入完成：新增 ${result.created}、更新 ${result.updated}、跳过 ${result.skipped} 条。`:`导入完成，共处理 ${result.imported} 条。`)}
    }catch(e){setError((e as Error).message);setPreview(null)}finally{setBusy(false)}
  }
  if(!kind)return <div className="admin-note">当前账号没有资料导入权限。</div>
  return <section className="ops-card data-imports">
    <div className="card-heading"><div><h3>资料导入</h3><p>选择资料类型与门店，下载模板、填表预检，再确认写入。</p></div></div>
    <ol className="import-workflow" aria-label="资料导入流程">{['选择模板与看示例','填写资料并预检','核对后确认导入','完成并检查数据'].map((label,index)=><li key={label} aria-current={step===index?'step':undefined}><span>{index+1}</span>{label}</li>)}</ol>
    <div className="admin-note">{branch?'按“门店＋品项 ID”增量新增或更新，确认导入后直接保存到所选门店。保留已有价格等扩展资料，不改变门店管理方式。':kind==='services'?'按品项 ID 更新总部品牌草稿，需在“品牌与内容”核对并发布。独立门店请使用“门店品项资料”。':dianping?'先在“扩展与配置 → 大众点评数据接入”完成门店与品项映射。客户按完整手机号建立本店档案；已有会员资料和私有跟进保留。订单导入后到“预约管理 → 大众点评订单”查看，确认预约时再占用时段。':'本类资料仅总部可导入。会员按原档案编号或联系电话匹配，调理师按资料编号匹配。'}</div>
    <div className="button-row import-upload-controls">
      <SelectInput aria-label="导入资料类型" disabled={busy} value={kind} onChange={e=>{setKind(e.target.value);invalidate();setFile(null)}}>{available.map(key=><option key={key} value={key}>{kinds[key]}</option>)}</SelectInput>
      <ActionButton type="button" className="a-secondary" disabled={busy} onClick={()=>downloadTemplate(kind).catch(e=>setError(e.message))}><Download size={14}/>下载空白模板</ActionButton>
      <TextInput key={kind} aria-label="导入文件" type="file" accept=".xlsx" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]||null);setPreview(null);setError('')}}/>
      <ActionButton className="a-secondary" disabled={!file||busy||(branch&&mode==='SELECTED'&&!targets.length)} onClick={()=>void upload(false)}>{busy?'处理中…':'预检文件'}</ActionButton>
    </div>
    {branch&&<div className="import-destinations">
      {ctx.me.hq&&<label className="admin-field"><span>门店指定方式</span><SelectInput aria-label="门店指定方式" disabled={busy} value={mode} onChange={event=>{setMode(event.target.value);invalidate()}}><option value="SELECTED">同一份资料导入选定门店</option><option value="FILE">按表格 storeId 列分别导入</option></SelectInput></label>}
      {mode==='SELECTED'?<><label className="admin-field import-target-stores"><span>目标门店{ctx.me.hq?`（已选 ${targets.length} 家）`:'（仅限本店）'}</span><Select mode="multiple" aria-label="导入目标门店" placeholder="选择一家或多家门店" value={targets} disabled={busy||!ctx.me.hq} options={branches.map(store=>({value:store.id,label:store.name}))} onChange={values=>{setTargets(values);invalidate()}}/></label>
        {ctx.me.hq&&<div className="button-row"><ActionButton className="a-secondary" disabled={busy} onClick={()=>{setTargets(branches.map(store=>store.id));invalidate()}}>选择全部 {branches.length} 家门店</ActionButton><ActionButton className="a-link" disabled={busy||!targets.length} onClick={()=>{setTargets([]);invalidate()}}>清空门店</ActionButton></div>}
        <p className="field-note">原八列养护品项模板可直接使用；新模板的 storeId 列请留空。确认后每家选中门店分别新增或更新，不会清空其他品项。</p></>:<p className="field-note">表格每行填写实际 storeId，可一次导入不同门店的不同资料。同一品项 ID 可在不同门店使用；门店编号可在下方说明中复制。</p>}
    </div>}
    {kind==='dianping-orders'&&<p className="field-note">每行对应一个订单明细，externalLineId 留空按 main 处理。金额单位为元，支持两位小数；createdAt、updatedAt 填 yyyy-MM-dd HH:mm:ss（北京时间）。状态可填待付款、已付款、已预约、已核销、已取消、已退款。没有预约时间时，bookingDate、startTime 同时留空。</p>}
    {kind==='dianping-customers'&&<p className="field-note">externalShopId 填点评门店编号，externalCustomerId 可留空，name 为客户称呼，phone 须为完整手机号。导入不会绑定客户微信身份。</p>}
    {service&&<p className="field-note">只改步骤或详情图：填写已有品项的 id 和相应新列（按表格分店时另填 storeId），其余旧列留空。steps 一行一步，detailImages 一行一个素材路径，同一单元格内按 Alt+Enter 换行。新列留空保留原值，填写【清空】移除原值。</p>}
    {error&&<div className="admin-error" role="alert">{error}</div>}
    {preview&&<div className="import-result">
      <h3>{preview.committed?'资料导入完成':preview.valid?'资料预检通过':'存在问题，请修改后重试'}</h3>
      <p>{branch?`文件 ${preview.total} 行 · ${preview.storeCount} 家门店 · 处理 ${preview.operations} 项 · 新增 ${preview.created} · 更新 ${preview.updated} · 跳过 ${preview.skipped}`:<>读取 {preview.total} 条 · 已导入 {preview.imported||0} 条{dianping&&` · 新增 ${preview.created} · 更新 ${preview.updated} · 跳过 ${preview.skipped}`}</>}</p>
      {preview.servicesSavedAsDraft&&<p className="field-note">总部品牌品项保存为草稿，请到“品牌与内容”核对并发布。要写入各门店，请改选“门店品项资料”。</p>}
      {branch&&preview.committed&&<p className="field-note">已保存到门店，无需发布总部草稿。可到“品牌与内容”切换对应门店核对；前台重新进入页面后读取最新资料。</p>}
      {preview.batchId&&<p className="field-note">导入批次：{preview.batchId}</p>}
      {preview.errors?.map((message:string,i:number)=><p className="admin-error" key={i}>{message}</p>)}
      {preview.reviewCount>0&&<div className="admin-note" role="status">有 {preview.reviewCount} 条历史号码需人工核实：保留原始号码，不自动绑定微信、不合并余额。导入后请在客户档案中使用“会员匹配与关联”。</div>}
      {preview.warnings?.map((message:string,i:number)=><p className="field-note" key={'warning-'+i}>{message}</p>)}
      {preview.rows?.length>0&&<div className="table-scroll"><ResponsiveTable className="ops-table"><thead><tr>{Object.keys(preview.rows[0]).map(key=><th key={key}>{service?(previewLabels[key]||key):key}</th>)}</tr></thead><tbody>{preview.rows.map((row:Row,i:number)=><tr key={i}>{Object.keys(preview.rows[0]).map(key=><td key={key}>{service&&previewLabels[key]?<span className="import-service-content">{Array.isArray(row[key])?(row[key].join('\n')||'【清空】'):(row[key]||'留空，不覆盖')}</span>:String(row[key]??'')}</td>)}</tr>)}</tbody></ResponsiveTable></div>}
      {branch&&preview.operations>50&&<p className="field-note">仅展示前50项；确认导入会处理全部 {preview.operations} 项。</p>}
      {preview.valid&&!preview.committed&&<ActionButton className="a-primary" disabled={busy} onClick={()=>window.confirm(branch?`确认将文件导入 ${preview.storeCount} 家门店？新增 ${preview.created} 项、更新 ${preview.updated} 项、跳过 ${preview.skipped} 项。已有价格与其他未列入表格的资料保留。`:`确认导入这份${kinds[kind]}文件？系统会重新校验整份文件后写入。`)&&void upload(true)}>确认执行导入</ActionButton>}
    </div>}
    <ImportExamples key={kind} ctx={ctx} kind={kind}/>
  </section>
}
