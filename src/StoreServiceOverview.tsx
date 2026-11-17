import {useEffect,useRef,useState} from 'react'
import {Alert,App,Checkbox,Pagination,Switch,Tag} from 'antd'
import {RefreshCw,Search} from 'lucide-react'
import type {Ctx} from './Admin'
import type {Page,ServiceItem} from './types'
import {api} from './api'
import {ActionButton,SelectInput,TextInput} from './components/AdminControls'
import ResponsiveTable from './components/ResponsiveTable'
import './store-service-overview.css'

interface BranchService extends ServiceItem {storeId:string;storeName:string;storeEnabled:boolean;version:number}
interface ServicePage extends Page<BranchService> {enabledTotal:number;disabledTotal:number}
const identity=(item:BranchService)=>`${item.storeId}:${item.id}`
const empty:ServicePage={items:[],total:0,page:1,pageSize:20,enabledTotal:0,disabledTotal:0}

export default function StoreServiceOverview({ctx}:{ctx:Ctx}){
  const {modal}=App.useApp()
  const [data,setData]=useState<ServicePage>(empty),[search,setSearch]=useState(''),[query,setQuery]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(1),[size,setSize]=useState(20)
  const [selected,setSelected]=useState<string[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0)
  const sequence=useRef(0),active=useRef(true),saving=useRef(false)
  const canWrite=ctx.can('services:write')
  useEffect(()=>{active.current=true;return()=>{active.current=false;sequence.current++}},[])
  useEffect(()=>{
    const current=++sequence.current
    setLoading(true);setError('');setSelected([])
    const params=new URLSearchParams({search:query,enabled:status,page:String(page),pageSize:String(size)})
    api<ServicePage>(`/api/admin/services?${params}`).then(result=>{
      if(current===sequence.current){setData(result);if(result.page&&result.page!==page)setPage(result.page)}
    }).catch(cause=>{if(current===sequence.current){setData(empty);setError((cause as Error).message)}})
      .finally(()=>{if(current===sequence.current)setLoading(false)})
  },[query,status,page,size,revision])

  async function change(items:BranchService[],enabled:boolean){
    if(!canWrite||saving.current||!items.length)return
    saving.current=true;setBusy(true);setError('')
    try{
      const body={enabled,items:items.map(({id,storeId,version})=>({id,storeId,version}))}
      if(items.length===1){const item=items[0];await api(`/api/admin/stores/${encodeURIComponent(item.storeId)}/services/${encodeURIComponent(item.id)}/status`,{method:'PUT',body:JSON.stringify({enabled,version:item.version})})}
      else await api('/api/admin/services/status',{method:'PUT',body:JSON.stringify(body)})
      if(active.current){setSelected([]);setRevision(value=>value+1);ctx.notify(`已${enabled?'上架':'下架'} ${items.length} 个门店品项，所属门店和其他资料保持不变。`)}
    }catch(cause){if(active.current)setError((cause as Error).message)}
    finally{saving.current=false;if(active.current)setBusy(false)}
  }
  function confirmBatch(enabled:boolean){
    const items=data.items.filter(item=>selected.includes(identity(item))&&item.enabled!==enabled)
    if(!items.length)return
    modal.confirm({title:`批量${enabled?'上架':'下架'} ${items.length} 个门店品项？`,content:`涉及 ${new Set(items.map(item=>item.storeId)).size} 家门店。操作保存后同步客户展示和新预约，不删除资料或改变历史预约。`,okText:`确认${enabled?'上架':'下架'}`,cancelText:'返回',onOk:()=>change(items,enabled)})
  }
  const available=data.items.filter(item=>item.brandEnabled!==false)
  const picked=data.items.filter(item=>selected.includes(identity(item)))
  return <section className='ops-card service-overview' aria-label='全部门店品项管理'>
    <div className='card-heading'><div><h3>全部门店品项</h3><p>总部统一管理各店品项，门店按授权维护本店。</p></div><div className='button-row'><ActionButton aria-label='刷新全部门店品项' className='a-secondary' disabled={busy||loading} onClick={()=>setRevision(value=>value+1)}><RefreshCw size={16}/>刷新</ActionButton></div></div>
    <form className='service-overview-filters' onSubmit={event=>{event.preventDefault();setPage(1);setQuery(search.trim())}}>
      <TextInput aria-label='搜索全部门店品项' maxLength={80} value={search} placeholder='项目名称、分类或编号' disabled={busy} onChange={event=>setSearch(event.target.value)}/>
      <SelectInput aria-label='品项上下架状态' value={status} disabled={busy} onChange={event=>{setPage(1);setStatus(event.target.value)}}><option value=''>全部上下架状态</option><option value='true'>已上架</option><option value='false'>未上架</option></SelectInput>
      <ActionButton type='submit' className='a-secondary' disabled={busy}><Search size={16}/>搜索</ActionButton>
      <span className='service-overview-count'>共 {data.total} 个品项 · 已上架 {data.enabledTotal} · 未上架 {data.disabledTotal}</span>
    </form>
    {error&&<Alert type='error' showIcon title={error} action={<ActionButton disabled={busy||loading} onClick={()=>setRevision(value=>value+1)}>重新加载</ActionButton>}/>}
    {canWrite?<div className='service-overview-bulk'><span>已选 {selected.length} 项（当前页）</span><div className='button-row'><ActionButton className='a-secondary' disabled={busy||loading||!picked.some(item=>!item.enabled&&item.brandEnabled!==false)} onClick={()=>confirmBatch(true)}>批量上架</ActionButton><ActionButton className='a-secondary' disabled={busy||loading||!picked.some(item=>item.enabled)} onClick={()=>confirmBatch(false)}>批量下架</ActionButton></div></div>:<p className='field-note'>当前总部岗位仅可查看全部门店品项；操作开关需要“门店项目维护”权限。</p>}
    <div className='service-overview-list' aria-busy={loading}>
      <ResponsiveTable className='ops-table'><thead><tr>{canWrite&&<th><Checkbox aria-label='选择当前页可操作品项' disabled={busy||loading||!available.length} checked={!!available.length&&available.every(item=>selected.includes(identity(item)))} indeterminate={selected.length>0&&!available.every(item=>selected.includes(identity(item)))} onChange={event=>setSelected(event.target.checked?available.map(identity):[])}/></th>}<th>门店</th><th>项目</th><th>状态</th><th>操作</th></tr></thead><tbody>
        {!loading&&data.items.map(item=><tr key={identity(item)} data-service-key={identity(item)}>
          {canWrite&&<td><Checkbox aria-label={`选择${item.storeName}的${item.name}`} checked={selected.includes(identity(item))} disabled={busy||loading||item.brandEnabled===false} onChange={event=>setSelected(previous=>event.target.checked?[...previous,identity(item)]:previous.filter(key=>key!==identity(item)))}/></td>}
          <td><strong>{item.storeName}</strong>{!item.storeEnabled&&<small>门店已停用</small>}</td>
          <td><strong>{item.name}</strong><small>{item.category} · {item.duration}</small><small>{item.source==='STORE'?'门店独立品项':'引用品牌模板'}</small></td>
          <td><Tag color={item.enabled?'success':'default'}>{item.enabled?'已上架':'未上架'}</Tag>{item.brandEnabled===false&&<small>品牌模板已停用</small>}</td>
          <td><div className='service-overview-actions'>{canWrite&&<Switch aria-label={`${item.storeName}的${item.name}上架状态`} checkedChildren='上架' unCheckedChildren='下架' checked={item.enabled} disabled={busy||loading||(!item.enabled&&item.brandEnabled===false)} onChange={enabled=>{void change([item],enabled)}}/>}<ActionButton className='a-link' disabled={busy} onClick={()=>ctx.setStore(item.storeId)}>进入本店编辑</ActionButton></div></td>
        </tr>)}
      </tbody></ResponsiveTable>
      {loading?<div className='data-empty'>正在读取全部门店品项…</div>:!data.items.length&&!error&&<div className='data-empty'>当前条件下暂无门店品项。</div>}
    </div>
    <div className='service-overview-pagination'><Pagination current={data.page||page} pageSize={size} total={data.total} disabled={busy||loading} responsive showSizeChanger pageSizeOptions={[20,50,100]} showTotal={total=>`共 ${total} 个门店品项`} onChange={(next,nextSize)=>{setPage(nextSize!==size?1:next);setSize(nextSize)}}/></div>
  </section>
}
