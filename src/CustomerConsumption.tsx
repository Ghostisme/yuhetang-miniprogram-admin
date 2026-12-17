import { useEffect, useRef, useState } from 'react'
import { Alert, Drawer, Modal, Pagination, Tag } from 'antd'
import { Plus, RefreshCw } from 'lucide-react'
import { api, newId } from './api'
import type { Ctx } from './Admin'
import type { Row } from './types'
import { ActionButton, SelectInput, TextArea, TextInput } from './components/AdminControls'
import MemberSourceStatus, { memberSourcePollDelay, memberSourceView, memberSourceEmpty, type MemberSourceInfo, type MemberSourceSync } from './components/MemberSourceStatus'
import { useCompactLayout } from './use-compact-layout'
import './customer-consumption.css'

type Record = { id:string;storeId:string;storeName:string;source:'WALLET'|'LEGACY'|'KU52';projectName:string;paidFen:number;businessAt:string;referenceNo:string;publicNote:string;accountLabel:string;balanceAfterFen:number|null;status:'RECORDED'|'REVERSED'|'VOIDED';version:number }
type Result = MemberSourceInfo & {items:Record[];total:number;pageSize:number;historyComplete?:boolean;scope?:string;stores?:{id:string;name:string}[]}
const money=(fen:number)=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'}).format(fen/100)
const consumptionTime=(value:string)=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const statusNames={RECORDED:'已登记',REVERSED:'已冲正',VOIDED:'已作废'}

export default function CustomerConsumption({ctx,customer,onClose}:{ctx:Ctx;customer:Row;onClose:()=>void}){
  const [data,setData]=useState<Result>({items:[],total:0,pageSize:20}),[page,setPage]=useState(1)
  const [store,setStore]=useState(ctx.store),[from,setFrom]=useState(''),[to,setTo]=useState('')
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[creating,setCreating]=useState(false),[voiding,setVoiding]=useState<Record|null>(null)
  const [checkedAt,setCheckedAt]=useState(0),[sourceSubmitting,setSourceSubmitting]=useState(false)
  const [sourceRequesting,setSourceRequesting]=useState(false),[sourceReadError,setSourceReadError]=useState(false)
  const sourceSending=useRef(false)
  const sourceGeneration=useRef(0),reader=useRef<AbortController|null>(null),loadedCustomer=useRef(customer.id)
  const [busy,setBusy]=useState(false),[formError,setFormError]=useState(''),[locked,setLocked]=useState(false),[reason,setReason]=useState('')
  const [inspecting,setInspecting]=useState<Record|null>(null)
  const [form,setForm]=useState({storeId:'',projectName:'',amount:'',businessAt:'',referenceNo:'',publicNote:''})
  const sequence=useRef(0),submission=useRef<{body:object}|null>(null),sending=useRef(false)
  const polling=useRef(false)
  const records=useRef<HTMLDivElement>(null)
  const compact=useCompactLayout('(max-width: 600px)')
  const sourceOnly=data.dataSource==='KU52',localEnabled=data.localMaintenanceEnabled===true
  const sourceScopes=sourceOnly?(data.stores||[]).filter(item=>!ctx.stores.some(store=>store.id===item.id)):[]
  const sourceView=memberSourceView(data),sourceEmpty=memberSourceEmpty(data,'consumption')
  async function load(quiet=false){
    if(quiet&&(polling.current||sourceSending.current))return
    const seq=++sequence.current;reader.current?.abort();reader.current=new AbortController();polling.current=true
    if(!quiet)setLoading(true)
    try{const result=await api<Result>(`/api/admin/customers/${customer.id}/consumption-records?`+new URLSearchParams({storeId:store,from,to,page:String(page)}),{signal:reader.current.signal,cache:'no-store',timeoutMessage:'读取消费记录和同步状态超时，请检查进度后重试。'});if(seq===sequence.current){setData(result);setCheckedAt(Date.now());setSourceReadError(false);setError('')}}
    catch(cause){if(seq===sequence.current){setError((cause as Error).message);setSourceReadError(true)}}finally{if(seq===sequence.current){polling.current=false;setLoading(false)}}
  }
  const pollDelay=memberSourcePollDelay(data)
  useEffect(()=>{sourceSending.current=false;setSourceSubmitting(false);setSourceRequesting(false);setSourceReadError(false);if(records.current)records.current.scrollTop=0;if(loadedCustomer.current!==customer.id){loadedCustomer.current=customer.id;setCheckedAt(0);setData({items:[],total:0,pageSize:20})}else setData(previous=>({...previous,items:[],total:0}));void load();return()=>{sequence.current++;sourceGeneration.current++;reader.current?.abort()}},[customer.id,store,from,to,page])
  useEffect(()=>{const timer=window.setInterval(()=>{if(document.visibilityState!=='hidden')void load(true)},pollDelay);return()=>window.clearInterval(timer)},[customer.id,store,from,to,page,pollDelay])
  async function refreshSource(){
    if(loading||sourceSending.current)return
    const generation=++sourceGeneration.current;sourceSending.current=true;setSourceSubmitting(true)
    sequence.current++;reader.current?.abort();polling.current=false
    try{
      if(sourceOnly&&!sourceView.active){
        setSourceRequesting(true)
        const sync=await api<MemberSourceSync>(`/api/admin/customers/${customer.id}/member-source/refresh`,{method:'POST',timeoutMessage:'查询请求未确认是否接收，请检查进度，不要连续重复提交。'})
        if(generation!==sourceGeneration.current)return
        if(sync?.state)setData(previous=>({...previous,sourceSync:sync}))
        setSourceRequesting(false)
      }
      await load()
    }catch(cause){if(generation===sourceGeneration.current)setError((cause as Error).message)}finally{if(generation===sourceGeneration.current){sourceSending.current=false;setSourceSubmitting(false);setSourceRequesting(false)}}
  }
  function start(){if(!localEnabled)return;submission.current=null;setLocked(false);setFormError('');setForm({storeId:ctx.me.hq?store||String(customer.storeId||''):ctx.me.storeId,projectName:'',amount:'',businessAt:'',referenceNo:'',publicNote:''});setCreating(true)}
  async function save(event:React.FormEvent){
    event.preventDefault();if(sending.current||!localEnabled)return;sending.current=true;setBusy(true);setFormError('')
    try{
      if(!submission.current){
        if(!form.projectName.trim()||!form.referenceNo.trim()||!form.storeId||!form.businessAt)throw new Error('请核对门店、项目、原订单编号与消费时间。')
        submission.current={body:{...form,projectName:form.projectName.trim(),referenceNo:form.referenceNo.trim(),publicNote:form.publicNote.trim(),businessAt:new Date(form.businessAt+'+08:00').toISOString(),requestKey:newId()}}
      }
      setLocked(true)
      await api(`/api/admin/customers/${customer.id}/consumption-records`,{method:'POST',body:JSON.stringify(submission.current.body),timeoutMessage:'提交结果待核对，请先刷新消费记录；重试会沿用原提交标识。'})
      submission.current=null;setLocked(false);setCreating(false);if(page===1)await load();else setPage(1);ctx.notify('历史消费已补录，账户余额保持不变。')
    }catch(cause){setFormError((cause as Error).message)}finally{sending.current=false;setBusy(false)}
  }
  async function cancel(event:React.FormEvent){
    event.preventDefault();if(sending.current||!voiding||!localEnabled)return;sending.current=true;setBusy(true);setFormError('')
    try{await api(`/api/admin/consumption-records/${voiding.id}/void`,{method:'POST',body:JSON.stringify({version:voiding.version,reason:reason.trim()})});setVoiding(null);await load();ctx.notify('历史记录已标记作废，原记录保留，余额保持不变。')}
    catch(cause){setFormError((cause as Error).message)}finally{sending.current=false;setBusy(false)}
  }
  const field=(key:keyof typeof form,value:string)=>setForm(previous=>({...previous,[key]:value}))
  const canVoid=(item:Record)=>item.source==='LEGACY'&&item.status==='RECORDED'&&localEnabled&&ctx.can('wallets:write')
  const startVoid=(item:Record)=>{setInspecting(null);setReason('');setFormError('');setVoiding(item)}
  const detail=data.items.find(item=>item.id===inspecting?.id)||inspecting
  return <Drawer open title={`${customer.name||'客户'} · 消费记录`} size={900} placement='right' rootClassName='customer-consumption-drawer' onClose={()=>{if(!busy)onClose()}} destroyOnHidden>
    <section className='consumption-admin-workspace' aria-label='客户消费记录'>
      <div className='consumption-admin-controls'>
        <div className='consumption-admin-toolbar'><p>{!checkedAt?'正在读取消费记录与同步状态…':sourceOnly?'酷鼠已同步记录 · 日期仅用于筛选':'已登记消费与已核对的历史记录'}</p><div className='button-row'><ActionButton type='button' className='a-secondary' disabled={loading||sourceSubmitting} aria-label='刷新消费记录' onClick={()=>{void refreshSource()}}><RefreshCw size={15}/>{sourceSubmitting?(sourceRequesting?'正在提交…':'正在检查…'):sourceOnly?sourceView.button:'刷新'}</ActionButton>{localEnabled&&ctx.can('wallets:write')&&<ActionButton type='button' className='a-primary' onClick={start}><Plus size={15}/>补录历史消费</ActionButton>}</div></div>
        <MemberSourceStatus info={data} compact checkedAt={checkedAt} requesting={sourceRequesting} readError={sourceReadError}/>
        {localEnabled&&<Alert type='info' showIcon title='历史补录不扣减余额；新消费请在会员余额中登记。'/>}
        <div className='consumption-admin-filters'>{ctx.me.hq&&<label className='admin-field consumption-store-filter'><span>消费门店</span><SelectInput aria-label='消费门店' value={store} onChange={event=>{setStore(event.target.value);setPage(1)}}><option value=''>全部门店</option>{[...ctx.stores,...sourceScopes].map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</SelectInput></label>}<label className='admin-field'><span>开始日期</span><TextInput type='date' value={from} max={to||undefined} onChange={event=>{setFrom(event.target.value);setPage(1)}}/></label><label className='admin-field'><span>结束日期</span><TextInput type='date' value={to} min={from||undefined} onChange={event=>{setTo(event.target.value);setPage(1)}}/></label></div>
        {error&&<Alert className='consumption-load-error' type='error' showIcon title={error}/>}
      </div>
      <div ref={records} className='consumption-admin-records' role='region' aria-label='消费记录表格，可滚动查看' tabIndex={0} aria-busy={loading}>
        <table className='consumption-admin-table' aria-label='消费明细'>
          <colgroup><col className='consumption-column-time'/><col/><col className='consumption-column-amount'/><col className='consumption-column-status'/><col className='consumption-column-actions'/></colgroup>
          <thead><tr><th scope='col'>消费时间</th><th scope='col'>项目 / 门店</th><th scope='col' className='consumption-amount-cell'>消费金额</th><th scope='col'>状态 / 来源</th><th scope='col'>操作</th></tr></thead>
          <tbody>{data.items.map(item=><tr key={item.id} className={`consumption-admin-record is-${item.status.toLowerCase()}`}>
            <td><time dateTime={item.businessAt}>{consumptionTime(item.businessAt)}</time></td>
            <td><strong className='consumption-project'>{item.projectName||'会员消费（项目待核对）'}</strong><span className='consumption-store-name'>{item.storeName||'门店待核对'}</span><span className='consumption-reference' title={item.referenceNo}>凭证：{item.referenceNo||'未提供'}</span></td>
            <td className='consumption-amount-cell'><strong>{money(item.paidFen)}</strong></td>
            <td><div className='consumption-status-tags'><Tag color={item.status==='RECORDED'?'success':'default'}>{statusNames[item.status]}</Tag><span>{item.source==='KU52'?'酷鼠同步':item.source==='LEGACY'?'原系统消费':'会员储值消费'}</span></div></td>
            <td><div className='consumption-row-actions'><ActionButton type='button' className='a-link' onClick={()=>setInspecting(item)}>详情</ActionButton>{canVoid(item)&&<ActionButton type='button' className='a-link' aria-label='作废历史记录' onClick={()=>startVoid(item)}>作废</ActionButton>}</div></td>
          </tr>)}</tbody>
        </table>
        {!data.items.length&&<div className='data-empty consumption-table-empty' role='status'><h3>{loading?'正在加载消费记录…':error?'暂时无法加载消费记录':sourceOnly?sourceEmpty.title:'当前条件下暂无消费记录'}</h3><p>{loading?'请稍候':error?'请重试刷新，原有数据不会因此被清空。':sourceOnly?sourceEmpty.detail:'未显示不代表没有消费，请核对原系统明细是否已迁入。'}</p></div>}
      </div>
      <footer className='consumption-admin-footer'><div><span aria-live='polite'>共 {data.total} 条记录</span><small>在表格内滚动查看</small></div><Pagination current={page} total={data.total} pageSize={data.pageSize} size='small' simple={compact?{readOnly:true}:false} showLessItems showSizeChanger={false} onChange={setPage}/></footer>
    </section>
    <Modal open={!!detail} title='消费记录详情' centered footer={<ActionButton type='button' className='a-secondary' onClick={()=>setInspecting(null)}>关闭详情</ActionButton>} className='admin-modal consumption-detail-modal' destroyOnHidden onCancel={()=>setInspecting(null)}>{detail&&<div className='consumption-detail'>
      <div className='consumption-detail-heading'><Tag color={detail.status==='RECORDED'?'success':'default'}>{statusNames[detail.status]}</Tag><strong>{money(detail.paidFen)}</strong></div>
      <dl><div><dt>消费项目</dt><dd>{detail.projectName||'会员消费（项目待核对）'}</dd></div><div><dt>消费门店</dt><dd>{detail.storeName||'门店待核对'}</dd></div><div><dt>消费时间</dt><dd>{consumptionTime(detail.businessAt)}</dd></div><div><dt>数据来源</dt><dd>{detail.source==='KU52'?'酷鼠同步 · 只读':detail.source==='LEGACY'?'原系统历史补录':'会员储值消费'}</dd></div><div><dt>订单 / 凭证</dt><dd>{detail.referenceNo||'未提供'}</dd></div>{detail.accountLabel&&<div><dt>扣款账户</dt><dd>{detail.accountLabel}</dd></div>}{detail.balanceAfterFen!=null&&<div><dt>消费后余额</dt><dd>{money(detail.balanceAfterFen)}</dd></div>}<div><dt>客户可见说明</dt><dd>{detail.publicNote||'未填写'}</dd></div></dl>
      {detail.status==='REVERSED'&&<Alert type='info' showIcon title='消费已冲正，原流水保留；当前余额请查看会员账户。'/>}
      {canVoid(detail)&&<ActionButton type='button' className='a-danger' onClick={()=>startVoid(detail)}>作废历史记录</ActionButton>}
    </div>}</Modal>
    <Modal open={creating} title='补录历史消费' centered footer={null} className='admin-modal' destroyOnHidden onCancel={()=>{if(!busy){setCreating(false);submission.current=null;setLocked(false);void load()}}}><form className='consumption-admin-form' onSubmit={save}>
      <Alert type='warning' showIcon title='仅补录已核对的原系统订单，不发起支付，不重复扣款。项目、金额、时间和说明将对客户展示。'/>
      <label className='admin-field'><span>消费所属门店</span><SelectInput required disabled={locked||!ctx.me.hq} value={form.storeId||(!ctx.me.hq?ctx.me.storeId:'')} onChange={event=>field('storeId',event.target.value)}><option value=''>请选择门店</option>{ctx.stores.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</SelectInput></label>
      <label className='admin-field'><span>消费项目（客户可见）</span><TextInput required maxLength={120} disabled={locked} value={form.projectName} onChange={event=>field('projectName',event.target.value)}/></label>
      <label className='admin-field'><span>历史消费金额（元）</span><TextInput required inputMode='decimal' maxLength={12} placeholder='0.00' disabled={locked} value={form.amount} onChange={event=>field('amount',event.target.value)}/></label>
      <label className='admin-field'><span>实际消费时间（北京时间）</span><TextInput type='datetime-local' required disabled={locked} value={form.businessAt} onChange={event=>field('businessAt',event.target.value)}/></label>
      <label className='admin-field'><span>原系统订单 / 凭证编号</span><TextInput required maxLength={100} disabled={locked} value={form.referenceNo} onChange={event=>field('referenceNo',event.target.value)}/></label>
      <label className='admin-field'><span>消费说明（客户可见，选填）</span><TextArea maxLength={300} disabled={locked} value={form.publicNote} onChange={event=>field('publicNote',event.target.value)}/></label>
      {formError&&<Alert type='error' showIcon title={formError}/>}<ActionButton className='a-primary' disabled={busy}>{busy?'正在保存…':locked?'使用原提交标识重试':'确认补录'}</ActionButton>
    </form></Modal>
    <Modal open={!!voiding} title='作废历史消费记录' centered footer={null} className='admin-modal' destroyOnHidden onCancel={()=>{if(!busy)setVoiding(null)}}><form className='consumption-admin-form' onSubmit={cancel}><Alert type='warning' showIcon title='原记录保留并向客户标注「已作废」，不会改变任何账户余额。'/><p>{voiding?.projectName} · {voiding&&money(voiding.paidFen)}</p><label className='admin-field'><span>作废原因（内部核对）</span><TextArea required maxLength={300} disabled={busy} value={reason} onChange={event=>setReason(event.target.value)}/></label>{formError&&<Alert type='error' showIcon title={formError}/>}<ActionButton className='a-danger' disabled={busy}>{busy?'正在保存…':'确认作废'}</ActionButton></form></Modal>
  </Drawer>
}
