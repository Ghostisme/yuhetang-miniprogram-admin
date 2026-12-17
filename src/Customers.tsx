import ResponsiveTable from './components/ResponsiveTable'
import { useEffect, useRef, useState } from 'react'
import { Alert, Modal, Pagination, Switch, Tag } from 'antd'
import { Download, Plus, RefreshCw, Search, UserRound } from 'lucide-react'
import { api, displayTime, newId } from './api'
import type { Ctx } from './Admin'
import type { Page, Row } from './types'
import { ActionButton, SelectInput, TextArea, TextInput } from './components/AdminControls'
import './customers.css'
import MemberWallets from './MemberWallets'
import CustomerConsumption from './CustomerConsumption'
import MemberMatching from './MemberMatching'

const labels: Record<string,string> = { MINIPROGRAM:'小程序', DIANPING:'大众点评', WECHAT:'微信', PHONE:'电话', WALKIN:'到店', IMPORT:'资料导入' }
const phoneLabels: Record<string,string> = { PROVIDED:'有联系电话', NO_PHONE:'确认无手机号', UNKNOWN:'尚未核实' }
const phoneState=(customer:Row)=>customer.phoneStatus||(customer.phone?'PROVIDED':'UNKNOWN')
export default function Customers({ ctx, onExport }: { ctx: Ctx; onExport: () => Promise<void> }) {
  const [data,setData]=useState<Page<Row>>({items:[],total:0}),[page,setPage]=useState(1)
  const [loading,setLoading]=useState(true)
  const [filters,setFilters]=useState({search:'',member:'',source:'',phoneStatus:''}),[search,setSearch]=useState('')
  const [edit,setEdit]=useState<Row|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [phone,setPhone]=useState(''),[shared,setShared]=useState<Row|null>(null),[revealed,setRevealed]=useState<Record<string,string>>({})
  const version=useRef(0)
  const [walletCustomer,setWalletCustomer]=useState<Row|null>(null)
  const [consumptionCustomer,setConsumptionCustomer]=useState<Row|null>(null)
  const [matchingCustomer,setMatchingCustomer]=useState<Row|null>(null)
  async function refresh(){
    const current=++version.current
    setLoading(true)
    try {
      const next=await api<Page<Row>>('/api/admin/customers?'+new URLSearchParams({...filters,storeId:ctx.store,page:String(page)}))
      if(current===version.current){
        // Database-backed responses may use 0/1; JSX must receive a boolean to hide member-only fields.
        setData({...next,items:next.items.map(customer=>({...customer,memberVerified:customer.memberVerified===true||customer.memberVerified===1}))})
        setError('')
      }
    }
    catch(cause){if(current===version.current)setError((cause as Error).message)}
    finally{if(current===version.current)setLoading(false)}
  }
  useEffect(()=>{setData({items:[],total:0});setRevealed({});setEdit(null);setWalletCustomer(null);setConsumptionCustomer(null);setMatchingCustomer(null);void refresh();return()=>{version.current++}},[ctx.store,page,filters])
  const canMaster=ctx.me.hq&&ctx.can('customers:master')
  const canContact=canMaster&&ctx.can('appointments:phone')
  async function openEditor(customer:Row){
    setError('')
    const current=version.current
    try{
      let fullPhone=''
      if(canContact&&phoneState(customer)==='PROVIDED')fullPhone=revealed[customer.id]||(await api<{phone:string}>(`/api/admin/customers/${customer.id}/phone`)).phone
      if(current===version.current)setEdit({...customer,phoneInput:fullPhone,phoneStatus:phoneState(customer),contactNote:customer.contactNote||''})
    }catch(cause){if(current===version.current)setError((cause as Error).message)}
  }
  function create(){setError('');setEdit({name:'',phoneInput:'',phoneStatus:'UNKNOWN',contactNote:'',storeId:ctx.store||'',originalStoreId:'',memberVerified:false,memberGrade:'',sharedNote:'',requestKey:newId()})}
  async function save(event:React.FormEvent){
    event.preventDefault();if(!edit||busy)return;setBusy(true)
    try {
      const master={name:edit.name,memberVerified:!!edit.memberVerified,memberGrade:edit.memberGrade||'',originalStoreId:edit.originalStoreId||'',sharedNote:edit.sharedNote||''}
      const contact={phone:edit.phoneStatus==='PROVIDED'?edit.phoneInput:'',phoneStatus:edit.phoneStatus,contactNote:edit.contactNote||''}
      await api('/api/admin/customers'+(edit.id?'/'+edit.id:''),{method:edit.id?'PUT':'POST',body:JSON.stringify(edit.id?{storeId:edit.storeId||'',privateNote:edit.privateNote||'',...(canMaster?master:{}),...(canContact?contact:{})}:{...master,...contact,storeId:edit.storeId,requestKey:edit.requestKey})})
      setEdit(null);setRevealed({});await refresh();ctx.notify(edit.id?'客户资料与会员标识已保存。':'客户档案已建立，可按客户编号管理会员卡与余额。')
    }
    catch(cause){setError((cause as Error).message)}finally{setBusy(false)}
  }
  async function reveal(customer:Row){
    try { const result=await api<{phone:string}>(`/api/admin/customers/${customer.id}/phone`);setRevealed(previous=>({...previous,[customer.id]:result.phone})) }
    catch(cause){setError((cause as Error).message)}
  }
  const updateFilter=(key:'member'|'source'|'phoneStatus',value:string)=>{setPage(1);setFilters(previous=>({...previous,[key]:value}))}
  const hasFilters=!!(filters.member||filters.source||filters.phoneStatus)
  return <>
    <section className='ops-card customer-directory'>
      <div className='card-heading'><div><h3>客户档案</h3><p>支持无手机号客户建档，会员卡与余额按独立客户编号关联。微信登录和联系电话授权分别核实。</p></div><div className='button-row'>{canMaster&&ctx.can('customers:write')&&<ActionButton type='button' className='a-primary' onClick={create}><Plus size={14}/>新增客户</ActionButton>}<ActionButton type='button' className='a-secondary' aria-label='刷新客户档案' onClick={()=>{void refresh()}}><RefreshCw size={14}/>刷新</ActionButton>{ctx.me.hq&&ctx.can('customers:export')&&<ActionButton type='button' className='a-secondary' onClick={()=>{void onExport().catch(cause=>setError(cause.message))}}><Download size={14}/>导出</ActionButton>}</div></div>
      {error&&<Alert type='error' title={error} showIcon closable onClose={()=>setError('')}/>}
      <form className='customer-filters' onSubmit={event=>{event.preventDefault();setPage(1);setFilters(previous=>({...previous,search:search.trim()}))}}>
        <TextInput aria-label='搜索客户' value={search} onChange={event=>setSearch(event.target.value)} placeholder='姓名 / 电话 / 客户编号 / 会员号 / 完整卡号' maxLength={80}/>
        <SelectInput aria-label='会员状态' value={filters.member} onChange={event=>updateFilter('member',event.target.value)}><option value=''>全部会员状态</option><option value='MEMBER'>会员</option><option value='NON_MEMBER'>非会员</option></SelectInput>
        <SelectInput aria-label='客户来源' value={filters.source} onChange={event=>updateFilter('source',event.target.value)}><option value=''>全部客户来源</option>{Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</SelectInput>
        <SelectInput aria-label='联系电话状态' value={filters.phoneStatus} onChange={event=>updateFilter('phoneStatus',event.target.value)}><option value=''>全部联系电话状态</option>{Object.entries(phoneLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</SelectInput>
        <ActionButton className='a-secondary'><Search size={14}/>搜索</ActionButton><span className='customer-count'>共 {data.total} 条档案</span>
      </form>
      {data.items.length?<div className='table-scroll'><ResponsiveTable className='ops-table'><thead><tr><th>姓名 / 联系电话</th><th>接待关联门店</th><th>会员状态</th><th>客户来源</th><th>登录与资料状态</th><th>操作</th></tr></thead><tbody>{data.items.map(customer=><tr key={customer.id+(customer.storeId||'')}>
        <td><strong>{customer.name||'待完善称呼'}</strong>{customer.registeredName&&customer.registeredName!==customer.name&&<small>小程序称呼：{customer.registeredName}</small>}<small>{phoneState(customer)==='PROVIDED'?(revealed[customer.id]||customer.phone):phoneLabels[phoneState(customer)]}</small>{customer.customerNumber&&<small className='customer-number'>客户编号：{customer.customerNumber}</small>}{customer.contactNote&&<small className='customer-note'>{customer.contactNote}</small>}{!customer.registrationOnly&&phoneState(customer)==='PROVIDED'&&ctx.can('appointments:phone')&&!revealed[customer.id]&&<ActionButton type='button' className='a-link' onClick={()=>{void reveal(customer)}}>查看完整电话</ActionButton>}</td>
        <td>{ctx.stores.find(store=>store.id===customer.storeId)?.name||'暂未关联门店'}{customer.privateNote&&<small className='customer-note'>{customer.privateNote}</small>}</td>
        <td><Tag color={customer.memberVerified?'gold':customer.memberLinkStatus==='REVIEW_REQUIRED'||customer.memberSourcePending?'warning':'default'}>{customer.memberVerified?'会员':customer.memberLinkStatus==='REVIEW_REQUIRED'?'会员关联待核实':customer.memberSourcePending?'酷鼠会员待核对':'非会员'}</Tag>{!!customer.memberVerified&&<><small>{customer.memberGrade}</small><small>会员归属：{customer.memberStoreName||'待总部确认'}</small></>}{!!customer.matchReview&&!customer.registrationOnly&&<Tag color='warning'>历史号码待核实</Tag>}</td>
        <td>{(customer.sources||[customer.source]).filter(Boolean).map((source:string)=><Tag key={source} color={source==='DIANPING'?'orange':source==='MINIPROGRAM'?'green':'default'}>{labels[source]||source}</Tag>)}</td>
        <td>{customer.firstLoginAt?<><Tag color={customer.phoneVerified?'success':'default'}>{customer.phoneVerified?'微信手机号已授权':phoneState(customer)==='NO_PHONE'?'无手机号 · 未关联自助会员账户':'待完善手机号'}</Tag>{customer.memberLinkStatus==='REVIEW_REQUIRED'&&<small>已授权，等待总部核实会员关联</small>}<small>首次 {displayTime(customer.firstLoginAt)}</small><small>最近 {displayTime(customer.lastLoginAt)}</small></>:<small>尚未关联微信登录</small>}</td>
        <td><div className='customer-row-actions'>{!customer.registrationOnly&&ctx.can('customers:write')&&(customer.storeId||canMaster)?<ActionButton type='button' className='a-link' onClick={()=>{void openEditor(customer)}}>维护档案</ActionButton>:<span className='customer-muted'>{customer.memberLinkStatus==='REVIEW_REQUIRED'?'请在原会员档案中核实关联':customer.registrationOnly?'等待客户完善资料':'只读'}</span>}{!customer.registrationOnly&&canContact&&ctx.can('customers:write')&&<ActionButton type='button' className='a-link' onClick={()=>setMatchingCustomer(customer)}>会员匹配与关联</ActionButton>}{!customer.registrationOnly&&ctx.can('wallets:read')&&<><ActionButton type='button' className='a-link' onClick={()=>setWalletCustomer(customer)}>会员余额</ActionButton><ActionButton type='button' className='a-link' onClick={()=>setConsumptionCustomer(customer)}>消费记录</ActionButton></>}</div></td>
      </tr>)}</tbody></ResponsiveTable></div>:<div className='data-empty'><UserRound size={30} strokeWidth={1.2}/><p>{loading?'正在查找客户档案…':error?'暂时无法读取客户档案':'当前条件下暂无客户档案'}</p>
        {!!filters.search&&!loading&&!error&&<><p>这里检索本系统的客户档案，不实时搜索酷鼠。{filters.member==='MEMBER'?'“会员”仅显示已核实的档案。':''}{ctx.me.hq&&ctx.store?'也可在右上角切换到「全部门店」后查找。':''}</p>
          {hasFilters&&<ActionButton type='button' className='a-secondary' onClick={()=>{setPage(1);setFilters({...filters,member:'',source:'',phoneStatus:''})}}>保留关键词，清除列表筛选</ActionButton>}</>}
      </div>}
      <Pagination current={page} total={data.total} pageSize={30} showSizeChanger={false} onChange={setPage}/>
    </section>
    {ctx.can('customers:shared')&&<section className='ops-card shared-lookup'><h3>品牌基础档案 · 精确检索</h3><p>须由总部开启，只查询本系统的基础档案，不查询酷鼠储值卡或余额。</p><div className='button-row'><TextInput aria-label='基础档案精确手机号' value={phone} onChange={event=>{setPhone(event.target.value);setShared(null)}} inputMode='tel' placeholder='完整 11 位手机号（可含 +86 或空格）' maxLength={100}/><ActionButton className='a-secondary' onClick={()=>{setShared(null);void api('/api/admin/customers/shared-lookup',{method:'POST',body:JSON.stringify({phone})}).then(setShared).catch(cause=>setError(cause.message))}}>精确查询（留痕）</ActionButton></div>{shared&&<pre>{JSON.stringify(shared,null,2)}</pre>}</section>}
    {walletCustomer&&<MemberWallets key={walletCustomer.id+ctx.store} ctx={ctx} customer={walletCustomer} onClose={()=>{setWalletCustomer(null);void refresh()}}/>}
    {consumptionCustomer&&<CustomerConsumption key={consumptionCustomer.id+ctx.store} ctx={ctx} customer={consumptionCustomer} onClose={()=>setConsumptionCustomer(null)}/>}
    {matchingCustomer&&canContact&&ctx.can('customers:write')&&<MemberMatching key={matchingCustomer.id} ctx={ctx} customer={matchingCustomer} onClose={()=>setMatchingCustomer(null)} onLinked={()=>{setRevealed({});void refresh()}}/>}
    <Modal title={edit?.id?'客户资料与会员标识':'新增客户档案'} open={!!edit} centered width={600} className='admin-modal' onCancel={()=>{if(!busy)setEdit(null)}} footer={null} destroyOnHidden>
      {edit&&<form className='customer-edit' onSubmit={save}>
        {edit.id&&<p>{edit.name} · {phoneLabels[phoneState(edit)]} · {ctx.stores.find(store=>store.id===edit.storeId)?.name||'暂未关联门店'}</p>}
        {!edit.id&&<label className='admin-field'><span>接待关联门店</span><SelectInput required aria-label='接待关联门店' value={edit.storeId} onChange={event=>setEdit({...edit,storeId:event.target.value})}><option value=''>请选择门店</option>{ctx.stores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</SelectInput></label>}
        {(canContact||!edit.id)&&<>
          <label className='admin-field'><span>联系电话状态</span><SelectInput aria-label='档案联系电话状态' value={edit.phoneStatus} onChange={event=>setEdit({...edit,phoneStatus:event.target.value,phoneInput:event.target.value==='PROVIDED'?edit.phoneInput:''})}>{Object.entries(phoneLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</SelectInput></label>
          {edit.phoneStatus==='PROVIDED'&&<label className='admin-field'><span>联系电话</span><TextInput required aria-label='客户联系电话' inputMode='tel' maxLength={20} placeholder='大陆手机号或 +国家码国际号码' value={edit.phoneInput} onChange={event=>setEdit({...edit,phoneInput:event.target.value})}/></label>}
          <label className='admin-field'><span>联系资料核实说明</span><TextArea aria-label='联系资料核实说明' maxLength={300} placeholder='例如：客户确认无手机号，线下凭会员卡核对身份' value={edit.contactNote||''} onChange={event=>setEdit({...edit,contactNote:event.target.value})}/></label>
          <p className='customer-muted'>无手机号也可保留会员身份、卡与余额。补录电话后客户编号保持不变；后台录入的电话不代表微信授权。</p>
        </>}
        {canMaster&&<><label className='admin-field'><span>客户姓名 / 称呼</span><TextInput required maxLength={40} value={edit.name} onChange={event=>setEdit({...edit,name:event.target.value})}/></label><label className='toggle-field'><Switch aria-label='会员标识' checked={!!edit.memberVerified} onChange={value=>setEdit({...edit,memberVerified:value})}/><span>{edit.memberVerified?'会员':'非会员'}</span></label>{edit.memberVerified&&<label className='admin-field'><span>会员等级</span><TextInput maxLength={60} value={edit.memberGrade||''} onChange={event=>setEdit({...edit,memberGrade:event.target.value})}/></label>}{edit.memberVerified&&<label className='admin-field'><span>会员归属门店</span><SelectInput aria-label='会员归属门店' value={edit.originalStoreId||''} onChange={event=>setEdit({...edit,originalStoreId:event.target.value})}><option value=''>待核实归属门店</option>{ctx.stores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</SelectInput><small>跨店预约保留会员归属；接待、项目及名额使用到店门店的数据。</small></label>}<label className='admin-field'><span>品牌共享接待提示</span><TextArea maxLength={300} value={edit.sharedNote||''} onChange={event=>setEdit({...edit,sharedNote:event.target.value})}/></label></>}
        {edit.id&&edit.storeId&&<label className='admin-field'><span>本店私有跟进</span><TextArea value={edit.privateNote||''} maxLength={1000} onChange={event=>setEdit({...edit,privateNote:event.target.value})}/></label>}
        <p className='customer-muted'>来源由登录、预约及导入记录自动累积。</p>{error&&<Alert type='error' title={error} showIcon/>}<ActionButton className='a-primary' disabled={busy}>{busy?'正在保存…':'保存档案'}</ActionButton>
      </form>}
    </Modal>
  </>
}
