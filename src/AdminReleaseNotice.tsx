import {useEffect,useState} from 'react'
import {App,Button} from 'antd'
import {RefreshCw} from 'lucide-react'
import {currentAdminRelease,fetchAdminRelease,releaseRefreshUrl} from './admin-release'
import './admin-release.css'

type Notice={version?:string;resourceError?:boolean}

export default function AdminReleaseNotice(){
  const {modal}=App.useApp()
  const [notice,setNotice]=useState<Notice|null>(null)
  useEffect(()=>{
    if(!import.meta.env.PROD)return
    let disposed=false,inflight=false,controller:AbortController|undefined
    const check=async()=>{
      if(disposed||inflight||document.visibilityState==='hidden')return
      inflight=true
      controller=new AbortController()
      const timeout=window.setTimeout(()=>controller?.abort(),8000)
      try{
        const release=await fetchAdminRelease(controller.signal)
        if(!disposed&&release)setNotice(previous=>release.version===currentAdminRelease.version
          ?previous?.resourceError?{resourceError:true}:null
          :{version:release.version,resourceError:previous?.resourceError})
      }catch{/* Offline/timeouts must not interrupt work or trigger a refresh. */}
      finally{window.clearTimeout(timeout);inflight=false}
    }
    const onReturn=()=>{void check()}
    const onPreloadError=(event:Event)=>{
      event.preventDefault()
      setNotice(previous=>({...previous,resourceError:true}))
      void check()
    }
    const interval=window.setInterval(onReturn,60000)
    window.addEventListener('focus',onReturn)
    window.addEventListener('online',onReturn)
    document.addEventListener('visibilitychange',onReturn)
    window.addEventListener('vite:preloadError',onPreloadError)
    void check()
    return()=>{
      disposed=true;controller?.abort();window.clearInterval(interval)
      window.removeEventListener('focus',onReturn)
      window.removeEventListener('online',onReturn)
      document.removeEventListener('visibilitychange',onReturn)
      window.removeEventListener('vite:preloadError',onPreloadError)
    }
  },[])
  if(!notice)return null
  const refresh=()=>modal.confirm({
    title:'刷新管理后台？',
    content:'请先保存当前填写的内容。刷新会重新加载页面，未保存的输入将丢失；不会清除登录信息或已保存的业务数据。',
    okText:'已保存，刷新更新',cancelText:'稍后再说',autoFocusButton:'cancel',
    onOk:()=>{window.location.replace(releaseRefreshUrl(notice.version))},
  })
  return <aside className="admin-release-notice" role="status" aria-live="polite" aria-label="管理后台更新提示">
    <div><strong>{notice.version?'管理后台有新版本':'页面资源未能加载'}</strong>
      <p>{notice.version?'当前页面仍在使用旧版本。请先保存内容，再刷新更新。':'网络或版本变化可能影响当前页面。请先保存内容，再刷新重试。'}</p>
    </div>
    <Button type="primary" icon={<RefreshCw size={15}/>} onClick={refresh}>刷新更新</Button>
  </aside>
}
