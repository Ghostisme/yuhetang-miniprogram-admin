import {useId,useLayoutEffect,useRef,useState} from 'react'
import {Image} from 'antd'
import {ArrowDown,ArrowUp,Image as ImageIcon,Images,Minus,Plus} from 'lucide-react'
import {ActionButton,TextInput,TextArea} from './AdminControls'
import {AssetPicker,AssetUploadButton} from './AssetImages'
import './image-list-editor.css'

export const imagePaths=(values:string[])=>[...new Set(values.map(value=>value.trim()).filter(Boolean))]

/** New rows and blank pasted lines are draft data; clean them only when saving. */
export default function ImageListEditor({label,value,onChange,canBrowse=false,canUpload=false,storeId='',disabled=false,context='相册',limit}:{label:string;value:string[];onChange:(value:string[])=>void;canBrowse?:boolean;canUpload?:boolean;storeId?:string;disabled?:boolean;context?:string;limit?:number}){
  const inputId=useId(),images=imagePaths(value)
  const editor=useRef<HTMLDivElement>(null),focusRow=useRef<number|null>(null)
  const [open,setOpen]=useState(false),[batch,setBatch]=useState(false)
  useLayoutEffect(()=>{if(focusRow.current!==null){editor.current?.querySelector<HTMLInputElement>(`[data-image-row="${focusRow.current}"] input`)?.focus();focusRow.current=null}},[value])
  function append(urls:string[]){onChange([...value,...urls.filter(url=>!images.includes(url))])}
  function addRow(index=value.length){const next=[...value];next.splice(index,0,'');focusRow.current=index;onChange(next)}
  function move(index:number,direction:number){const next=[...value];[next[index],next[index+direction]]=[next[index+direction],next[index]];onChange(next)}
  return <div ref={editor} className="image-list-editor field-wide" role="group" aria-labelledby={`${inputId}-heading`}>
    <div className="image-list-heading"><span id={`${inputId}-heading`}>{label}</span><small>{images.length}{limit?` / ${limit}`:''} 张图片</small><div className="image-list-tools">
      {canUpload&&<AssetUploadButton multiple storeId={storeId} disabled={disabled} onUploaded={rows=>append(rows.map(row=>row.url))}/>}
      {canBrowse&&<ActionButton type="button" className="a-secondary" disabled={disabled} onClick={()=>setOpen(true)}><Images size={16}/>从素材库添加</ActionButton>}
      <ActionButton type="button" className="a-secondary" disabled={disabled} onClick={()=>addRow()}><Plus size={16}/>添加图片路径</ActionButton>
      <ActionButton type="button" className="a-link" disabled={disabled} aria-expanded={batch} onClick={()=>setBatch(!batch)}>{batch?'收起多行编辑':'多行粘贴'}</ActionButton>
    </div></div>
    <Image.PreviewGroup><div className="image-path-rows">{value.map((url,index)=><div className="image-path-row" data-image-row={index} key={index}>
      <div className="image-row-preview">{url.trim()?<Image src={url.trim()} alt={`${label}第 ${index+1} 张`} width="100%"/>:<ImageIcon size={24}/>}</div>
      <label className="image-row-path"><span>第 {index+1} 张图片</span><TextInput aria-label={`${label}第 ${index+1} 张图片路径`} disabled={disabled} value={url} placeholder="填写图片路径，或从素材库添加" onChange={event=>onChange(value.map((old,i)=>i===index?event.target.value:old))} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing&&event.keyCode!==229){event.preventDefault();addRow(index+1)}}} onPaste={event=>{
        const lines=event.clipboardData.getData('text/plain').split(/\r\n|\r|\n/)
        if(lines.length<2)return
        event.preventDefault()
        const input=event.currentTarget
        lines[0]=url.slice(0,input.selectionStart??0)+lines[0]
        lines[lines.length-1]+=url.slice(input.selectionEnd??url.length)
        const next=[...value];next.splice(index,1,...lines);focusRow.current=index+lines.length-1;onChange(next)
      }}/></label>
      <div className="image-row-actions">
        <ActionButton type="button" className="a-secondary" aria-label={`上移第 ${index+1} 张图片`} title="上移" disabled={disabled||index===0} onClick={()=>move(index,-1)}><ArrowUp size={15}/></ActionButton>
        <ActionButton type="button" className="a-secondary" aria-label={`下移第 ${index+1} 张图片`} title="下移" disabled={disabled||index===value.length-1} onClick={()=>move(index,1)}><ArrowDown size={15}/></ActionButton>
        <ActionButton type="button" className="a-secondary" aria-label={`在第 ${index+1} 张图片后添加`} title="在此后添加图片" disabled={disabled} onClick={()=>addRow(index+1)}><Plus size={15}/></ActionButton>
        <ActionButton type="button" className="a-danger" aria-label={`移除第 ${index+1} 张图片`} title="移除图片" disabled={disabled} onClick={()=>onChange(value.filter((_,i)=>i!==index))}><Minus size={15}/></ActionButton>
      </div>
    </div>)}</div></Image.PreviewGroup>
    {!value.length&&<p className="image-list-empty">暂无{context}图片，可上传图片或从素材库添加。</p>}
    {batch&&<TextArea id={inputId} aria-label={label} rows={3} disabled={disabled} value={value.join('\n')} placeholder="每行填写一张图片路径，可直接回车换行或粘贴多行" onChange={event=>onChange(event.target.value.split(/\r\n|\r|\n/))}/>}
    {limit&&images.length>limit&&<p className="admin-error" role="alert">{label}最多 {limit} 张，请移除多余图片后保存。</p>}
    <p className="image-list-hint">上传后自动进入素材库并加入{context}；可预览、排序或移除引用，不会删除素材。修改后请保存，保存时去除空行和重复图片。</p>
    <AssetPicker open={open&&!disabled} multiple used={images} storeId={storeId} canUpload={canUpload} onClose={()=>setOpen(false)} onSelect={rows=>append(rows.map(row=>row.url))}/>
  </div>
}
