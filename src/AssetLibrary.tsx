import {useEffect,useState} from 'react'
import {Alert,Image} from 'antd'
import {Copy,RefreshCw} from 'lucide-react'
import type {Ctx} from './Admin'
import type {Asset} from './types'
import {api} from './api'
import {ActionButton,TextInput} from './components/AdminControls'
import {AssetUploadButton,uniqueAssets,useAssetUploads} from './components/AssetImages'

export default function AssetLibrary({ctx}:{ctx:Ctx}){
  const {uploading}=useAssetUploads()
  const [rows,setRows]=useState<Asset[]>([]),[error,setError]=useState(''),[query,setQuery]=useState(''),[loading,setLoading]=useState(false)
  const storeId=ctx.me.hq?ctx.store:ctx.me.storeId
  async function refresh(){setLoading(true);setError('');try{setRows(uniqueAssets(await api<Asset[]>('/api/admin/assets')))}catch(cause){setError((cause as Error).message)}finally{setLoading(false)}}
  useEffect(()=>{void refresh()},[])
  const shown=rows.filter(row=>(!storeId||!row.storeId||row.storeId===storeId)&&`${row.title} ${row.url}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="ops-card asset-library-page">
    <div className="card-heading"><div><h3>品牌与门店图片素材</h3><p>在门店、项目、产品、调理师或相册中上传的图片都会自动进入这里，可重复选择使用，无需复制路径。</p></div><ActionButton type="button" className="a-secondary" disabled={loading||uploading} onClick={()=>void refresh()}><RefreshCw size={15}/>刷新素材</ActionButton></div>
    <div className="asset-library-tools"><TextInput aria-label="搜索素材" placeholder="搜索图片名称或路径" value={query} onChange={event=>setQuery(event.target.value)}/>{ctx.can('assets:write')&&<AssetUploadButton key={storeId} multiple storeId={storeId} disabled={loading} onUploaded={uploaded=>{setRows(old=>uniqueAssets([...uploaded.map(row=>({...row,storeId})),...old]));ctx.notify('图片已加入素材库，可在业务页面直接选择。')}}/>}<small>{loading?'正在读取…':`共 ${shown.length} 张图片`}</small></div>
    {error&&<Alert type="error" showIcon title={error}/>}
    <Image.PreviewGroup><div className="assets-grid">{shown.map(row=><article className="asset-library-card" key={row.url}><Image src={row.url} alt={row.title} loading="lazy"/><div><strong>{row.title}</strong><small>{row.storeId?ctx.stores.find(store=>store.id===row.storeId)?.name||'门店素材':'品牌公共素材'}</small><ActionButton type="button" className="a-link" onClick={()=>navigator.clipboard.writeText(row.url).then(()=>ctx.notify('图片路径已复制。')).catch(()=>setError('复制失败，请重试。'))}><Copy size={14}/>复制路径（高级）</ActionButton></div></article>)}</div></Image.PreviewGroup>
    {!loading&&!shown.length&&<p className="asset-picker-loading">{query?'没有找到匹配的图片。':'暂无图片，上传后会自动显示在这里。'}</p>}
  </section>
}
