import {createContext,useCallback,useContext,useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react'
import {Alert,Image,Modal,Spin} from 'antd'
import {Check,Image as ImageIcon,Images,Upload,X} from 'lucide-react'
import {api} from '../api'
import type {Asset} from '../types'
import {ActionButton,TextInput} from './AdminControls'
import './asset-images.css'

const idle={uploading:false,begin:()=>()=>{}}
const UploadContext=createContext(idle)
export function AssetUploadProvider({children}:{children:ReactNode}){
  const [count,setCount]=useState(0)
  const begin=useCallback(()=>{setCount(n=>n+1);let ended=false;return()=>{if(!ended){ended=true;setCount(n=>Math.max(0,n-1))}}},[])
  const value=useMemo(()=>({uploading:count>0,begin}),[count,begin])
  return <UploadContext.Provider value={value}>{children}</UploadContext.Provider>
}
export const useAssetUploads=()=>useContext(UploadContext)
export const uniqueAssets=(rows:Asset[])=>[...new Map(rows.filter(row=>typeof row.url==='string'&&row.url).map(row=>[row.url,row])).values()]
const ACCEPT='.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'
const MAX_BYTES=5*1024*1024

/** Uploading registers an asset immediately; assigning it to business data still needs Save. */
export function AssetUploadButton({label='上传图片',multiple=false,storeId='',disabled=false,resetKey,onUploaded,onBusyChange}:{label?:string;multiple?:boolean;storeId?:string;disabled?:boolean;resetKey?:string;onUploaded:(assets:Asset[])=>void;onBusyChange?:(busy:boolean)=>void}){
  const input=useRef<HTMLInputElement>(null),mounted=useRef(true),inFlight=useRef(false)
  const current=useRef({storeId,onUploaded,onBusyChange});current.current={storeId,onUploaded,onBusyChange}
  const {begin}=useAssetUploads(),[busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[error,setError]=useState(''),[result,setResult]=useState('')
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{setError('')},[resetKey])
  async function upload(files:File[]){
    if(disabled||inFlight.current||!files.length)return
    if(files.length>20){setError('每次最多选择20张图片，请分批上传。');return}
    const scope=storeId,finish=begin(),uploaded:Asset[]=[],failures:string[]=[]
    inFlight.current=true;setBusy(true);setError('');setResult('');current.current.onBusyChange?.(true)
    try{
      for(const [index,file] of files.entries()){
        if(mounted.current)setProgress(`正在上传 ${index+1} / ${files.length}`)
        try{
          if(!/\.(jpe?g|png|webp)$/i.test(file.name)||(file.type&&!['image/jpeg','image/png','image/webp'].includes(file.type)))throw new Error('仅支持 JPG、PNG、WebP 图片。')
          if(!file.size||file.size>MAX_BYTES)throw new Error('图片不能为空，单张不能超过5MB。')
          const form=new FormData();form.append('file',file);if(scope)form.append('storeId',scope)
          const asset=await api<Asset>('/api/admin/assets',{method:'POST',body:form,timeoutMs:60000,timeoutMessage:'上传超时，请先到图片素材查看是否已入库，避免重复上传。'})
          if(!asset.url)throw new Error('上传未返回图片地址，请到图片素材核对。')
          uploaded.push(asset)
        }catch(cause){failures.push(`${file.name}：${(cause as Error).message}`)}
      }
      if(mounted.current&&current.current.storeId===scope){
        if(uploaded.length){current.current.onUploaded(uploaded);setResult(`${uploaded.length}张图片已上传并加入素材库。`)}
        setError(failures.join('\n'))
      }
    }finally{
      inFlight.current=false;finish()
      if(mounted.current){setBusy(false);setProgress('');current.current.onBusyChange?.(false)}
    }
  }
  return <div className="asset-upload-control">
    <input ref={input} type="file" className="asset-file-input" aria-label={`${label}选择文件`} accept={ACCEPT} multiple={multiple} disabled={disabled||busy} onChange={event=>{const files=Array.from(event.currentTarget.files||[]);event.currentTarget.value='';void upload(files)}}/>
    <ActionButton type="button" className="a-secondary" disabled={disabled||busy} onClick={()=>input.current?.click()}><Upload size={15}/>{busy?progress:label}</ActionButton>
    {result&&<span className="asset-upload-result" role="status">{result}</span>}
    {error&&<Alert className="asset-upload-error" type="error" showIcon title={error}/>}
  </div>
}

export function AssetPicker({open,onClose,onSelect,multiple=false,used=[],selectedValue='',canUpload=false,storeId=''}:{open:boolean;onClose:()=>void;onSelect:(assets:Asset[])=>void;multiple?:boolean;used?:string[];selectedValue?:string;canUpload?:boolean;storeId?:string}){
  const [assets,setAssets]=useState<Asset[]>([]),[selected,setSelected]=useState<string[]>([]),[query,setQuery]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false),[uploading,setUploading]=useState(false)
  useEffect(()=>{
    if(!open)return
    let active=true;setSelected(multiple?[]:selectedValue?[selectedValue]:[]);setQuery('');setError('');setLoading(true)
    api<Asset[]>('/api/admin/assets').then(rows=>{if(active)setAssets(uniqueAssets(rows))}).catch(cause=>{if(active)setError((cause as Error).message)}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[open,multiple,selectedValue,storeId])
  const filtered=assets.filter(asset=>`${asset.title} ${asset.url}`.toLowerCase().includes(query.trim().toLowerCase()))
  const chosen=assets.filter(asset=>selected.includes(asset.url)&&(!multiple||!used.includes(asset.url)))
  return <Modal open={open} centered title={multiple?'从素材库添加图片':'从素材库选择图片'} width={880} className="admin-modal asset-picker-modal" onCancel={onClose} closable={!uploading} maskClosable={!uploading} keyboard={!uploading} destroyOnHidden footer={<div className="asset-picker-footer"><span>{multiple?`已选 ${chosen.length} 张`:'选择后自动回填当前图片'} · 业务资料仍需保存</span><ActionButton type="button" className="a-secondary" disabled={uploading} onClick={onClose}>取消</ActionButton><ActionButton type="button" className="a-primary" disabled={uploading||!chosen.length} onClick={()=>{onSelect(chosen);onClose()}}>{multiple?`添加所选图片（${chosen.length}）`:'使用所选图片'}</ActionButton></div>}>
    <div className="asset-picker-toolbar"><TextInput aria-label="搜索图片素材" placeholder="搜索图片名称或路径" value={query} onChange={event=>setQuery(event.target.value)}/>{canUpload&&<AssetUploadButton label="上传到素材库" multiple={multiple} storeId={storeId} disabled={loading} onBusyChange={setUploading} onUploaded={rows=>{setAssets(old=>uniqueAssets([...rows,...old]));setSelected(old=>multiple?[...new Set([...old,...rows.map(row=>row.url)])]:[rows[0].url]);setQuery('')}}/>}</div>
    <p className="asset-field-note">{multiple?'可选择多张图片。':'请选择一张图片。'}新上传的图片立即入库；取消选择不会删除素材。</p>
    {error&&<Alert type="error" showIcon title={error}/>}
    {loading?<div className="asset-picker-loading"><Spin/></div>:<div className="asset-picker-grid">{filtered.map(asset=>{
      const added=multiple&&used.includes(asset.url),checked=selected.includes(asset.url)
      return <ActionButton layout="card" type="button" role={multiple?'checkbox':'radio'} aria-checked={added||checked} aria-label={asset.title||asset.url} disabled={added||uploading} className={`asset-picker-item${added||checked?' selected':''}`} key={asset.url} onClick={()=>setSelected(old=>multiple?checked?old.filter(url=>url!==asset.url):[...old,asset.url]:[asset.url])}>
        <img src={asset.url} alt="" loading="lazy"/><span title={asset.title||asset.url}>{asset.title||asset.url}</span><small>{added?'已在相册中':checked?'已选择':'点击选择'}{(added||checked)&&<Check size={14}/>}</small>
      </ActionButton>
    })}</div>}
    {!loading&&!filtered.length&&!error&&<p className="asset-picker-loading">{query?'没有找到匹配的图片。':canUpload?'暂无图片，可直接点击“上传到素材库”。':'暂无可用素材，请联系有上传权限的管理员。'}</p>}
  </Modal>
}

export default function ImageField({label,value,onChange,canBrowse=false,canUpload=false,storeId='',disabled=false}:{label:string;value:string;onChange:(url:string)=>void;canBrowse?:boolean;canUpload?:boolean;storeId?:string;disabled?:boolean}){
  const id=useId(),[open,setOpen]=useState(false)
  return <div className="image-field field-wide" role="group" aria-labelledby={id}>
    <span id={id} className="image-field-label">{label}</span>
    <div className="image-field-body"><div className="image-field-preview">{value?<Image src={value} alt={`${label}预览`} width="100%"/>:<ImageIcon size={28}/>}</div>
      <div className="image-field-actions">{canUpload&&<AssetUploadButton label={value?'上传更换图片':'上传图片'} storeId={storeId} disabled={disabled} resetKey={value} onUploaded={rows=>onChange(rows[0].url)}/>}
        <div className="image-field-buttons">{canBrowse&&<ActionButton type="button" className="a-secondary" disabled={disabled} onClick={()=>setOpen(true)}><Images size={15}/>从素材库选择</ActionButton>}{value&&<ActionButton type="button" className="a-link" disabled={disabled} onClick={()=>onChange('')}><X size={15}/>移除当前图片</ActionButton>}</div>
        <p className="asset-field-note">{canUpload?'支持 JPG / PNG / WebP，单张不超过5MB。上传后自动入库并回填，保存资料后生效。':'可选择已有素材或保留原图片；上传新图需要“上传图片素材”权限。'}</p>
      </div>
    </div>
    <details className="image-field-manual"><summary>手动填写图片路径（兼容已有素材）</summary><TextInput aria-label={`${label}图片路径`} value={value||''} disabled={disabled} onChange={event=>onChange(event.target.value)} placeholder="/uploads/... 或 /media/..."/></details>
    <AssetPicker open={open&&!disabled} onClose={()=>setOpen(false)} onSelect={rows=>onChange(rows[0].url)} selectedValue={value} storeId={storeId} canUpload={canUpload}/>
  </div>
}
