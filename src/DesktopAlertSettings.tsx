import {useEffect,useState} from 'react'
import {Alert,Switch} from 'antd'
import {Bell,Play,RefreshCw,Save,ShieldCheck,Volume2} from 'lucide-react'
import type {Ctx} from './Admin'
import {api,displayTime} from './api'
import {ActionButton,SelectInput,TextArea,TextInput} from './components/AdminControls'
import {alertEvents,defaultDesktopAlerts,desktopAdmin,validDesktopAlerts,type DesktopAlertSettings as Settings} from './desktop-alert-settings'
import {activateAudio,audioReady,pcAudioSupported,playNotificationAudio,speechSupported} from './notification-audio'
import {inboxChanged} from './use-admin-notifications'
import './desktop-alerts.css'

export function DesktopAudioGate({settings}:{settings:Settings}){
  const [ready,setReady]=useState(audioReady()),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    const update=()=>setReady(audioReady()),failed=()=>setError('声音或语音未能播放，请检查网站声音权限，并在 PC 消息提醒页试播。')
    window.addEventListener('yht-audio-state-changed',update);window.addEventListener('yht-audio-playback-failed',failed)
    return()=>{window.removeEventListener('yht-audio-state-changed',update);window.removeEventListener('yht-audio-playback-failed',failed)}
  },[])
  if(!pcAudioSupported()||!settings.enabled||settings.volume===0||(!settings.soundEnabled&&!settings.speechEnabled))return null
  async function enable(){setBusy(true);setError('');try{await activateAudio();await playNotificationAudio({...settings,events:['appointment.created']})}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  return <aside className={`desktop-audio-gate ${ready?'is-ready':''}`} aria-label="本机消息声音">
    <Volume2 size={19}/><div><strong>{ready?'本页声音已启用':'点击启用本机消息声音'}</strong><span>{error||(!speechSupported()&&settings.speechEnabled?'当前浏览器不支持语音播报，仍可播放提示音。':ready?'保持后台、浏览器和电脑开启；请勿静音本网站。':'浏览器要求先点击一次。此操作只启用本页声音，不修改全局配置。')}</span></div>
    <ActionButton className="a-secondary" disabled={busy} onClick={()=>void enable()}>{busy?'正在试播…':ready?'再次试播':'启用本机声音'}</ActionButton>
  </aside>
}

export default function DesktopAlertSettings({ctx}:{ctx:Ctx}){
  const [draft,setDraft]=useState<Settings|null>(null),[saved,setSaved]=useState<Settings|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState('')
  const permitted=desktopAdmin(ctx.me)
  async function load(){setBusy('load');setError('');try{const result=await api<Settings>('/api/admin/desktop-notifications');if(!validDesktopAlerts(result))throw new Error('服务器返回的 PC 提醒配置不完整。');setDraft(result);setSaved(result)}catch(e){setError((e as Error).message)}finally{setBusy('')}}
  useEffect(()=>{if(permitted)void load()},[ctx.me.id,permitted])
  if(!permitted)return <Alert type="warning" showIcon title="仅系统超管可配置 PC 消息提醒"/>
  async function save(){if(!draft||!validDesktopAlerts(draft))return;setBusy('save');setError('');try{const next=await api<Settings>('/api/admin/desktop-notifications',{method:'PUT',body:JSON.stringify(draft)});if(!validDesktopAlerts(next))throw new Error('保存结果不完整，请重新加载核实。');setDraft(next);setSaved(next);inboxChanged();ctx.notify('PC 提醒配置已保存，各在线账号下次检查消息时生效。')}catch(e){setError((e as Error).message)}finally{setBusy('')}}
  async function test(){if(!draft)return;setBusy('test');setError('');try{await activateAudio();await playNotificationAudio({...draft,enabled:true,events:['appointment.created']});ctx.notify('试播结束；没有保存配置或发送真实预约消息。')}catch(e){setError((e as Error).message)}finally{setBusy('')}}
  function patch<K extends keyof Settings>(key:K,value:Settings[K]){setDraft(current=>current?{...current,[key]:value}:current)}
  const dirty=JSON.stringify(draft)!==JSON.stringify(saved)
  return <div className="desktop-alert-settings">
    {error&&<Alert type="error" showIcon title={error}/>}
    <section className="ops-card">
      <div className="card-heading"><div><h3>PC 消息提醒配置</h3><p>超管统一配置；各账号仍只接收原有权限范围内的消息。</p></div><ShieldCheck size={23}/></div>
      <Alert type="info" showIcon title="统一设置电脑提醒" description="在这里配置电脑弹窗、提示音和语音。门店微信、短信接收方式可在消息中心设置。"/>
      {!draft?<p className="field-note">{busy==='load'?'正在读取配置…':'配置未加载，请重新加载。'}</p>:<>
        <div className="desktop-alert-master"><div><strong>开启 PC 消息提醒</strong><p>全局总开关，保存后对有消息权限的在线后台账号生效。</p></div><Switch aria-label="开启 PC 消息提醒" checked={draft.enabled} disabled={!!busy} onChange={value=>patch('enabled',value)}/></div>
        <div className="desktop-alert-grid">
          <section className="desktop-alert-panel"><h4><Bell size={18}/>提醒方式</h4>
            {([['desktopEnabled','桌面弹窗'],['soundEnabled','提示音'],['speechEnabled','语音播报']] as const).map(([key,label])=><label className="toggle-field" key={key}><Switch aria-label={label} checked={draft[key]} disabled={!!busy} onChange={value=>patch(key,value)}/><span>{label}</span></label>)}
            <p className="field-note">桌面弹窗还需每台电脑授予浏览器通知权限；声音无需授予桌面弹窗权限，但必须在本页点击启用。</p>
            <label className="admin-field"><span>提示音类型</span><SelectInput aria-label="提示音类型" value={draft.sound} disabled={!!busy} onChange={e=>patch('sound',e.target.value as Settings['sound'])}><option value="dingdong">柔和叮咚</option><option value="soft-alarm">轻柔闹钟</option></SelectInput></label>
            <label className="admin-field"><span>播放音量 <output>{draft.volume}%</output></span><input aria-label="播放音量" type="range" min="0" max="100" step="1" value={draft.volume} disabled={!!busy} onChange={e=>patch('volume',Number(e.target.value))}/></label>
          </section>
          <section className="desktop-alert-panel"><h4><Volume2 size={18}/>语音与触发事件</h4>
            <label className="admin-field"><span>语音播报内容</span><TextArea aria-label="语音播报内容" rows={3} maxLength={180} value={draft.speechText} disabled={!!busy} onChange={e=>patch('speechText',e.target.value)}/></label>
            <p className="field-note">先响提示音，再播报文字。最多 180 字，不含换行；可用 {'{消息类型}'} 自动替换事件名称，不拼入顾客姓名或电话。</p>
            <fieldset className="desktop-alert-events"><legend>声音与语音触发事件</legend>{alertEvents.map(([code,label])=><label key={code}><TextInput type="checkbox" checked={draft.events.includes(code)} disabled={!!busy} onChange={e=>patch('events',e.target.checked?[...draft.events,code]:draft.events.filter(item=>item!==code))}/><span>{label}</span></label>)}</fieldset>
            {!validDesktopAlerts(draft)&&<p className="configuration-issue">请至少选择一种触发事件，并填写 1—180 字、无换行的播报内容。</p>}
          </section>
        </div>
        <div className="desktop-alert-preview"><strong>默认播报示例</strong><p>{defaultDesktopAlerts.speechText}</p><small>试播使用当前草稿；即使全局总开关关闭，也可试播，不会保存配置。</small></div>
        <div className="button-row"><ActionButton className="a-primary" disabled={!!busy||!dirty||!validDesktopAlerts(draft)} onClick={()=>void save()}><Save size={16}/>{busy==='save'?'正在保存…':'保存 PC 提醒配置'}</ActionButton><ActionButton className="a-secondary" disabled={!!busy||!validDesktopAlerts(draft)||draft.volume===0||(!draft.soundEnabled&&!draft.speechEnabled)||!pcAudioSupported()} onClick={()=>void test()}><Play size={16}/>{busy==='test'?'正在试播…':'启用并试播（不保存）'}</ActionButton></div>
        <p className="field-note">{dirty?'有未保存的修改。':saved?.savedAt?`最近保存：${displayTime(saved.savedAt)}`:'当前为系统默认配置。'}语音音色由电脑的中文语音设置决定。</p>
      </>}
      <ActionButton className="a-link" disabled={!!busy} onClick={()=>void load()}><RefreshCw size={15}/>重新加载配置（放弃未保存修改）</ActionButton>
    </section>
    <div className="admin-note">新消息到达时提醒，同一轮多条消息合并为一次声音提醒，同账号多标签页只响一次。每次重新打开后台，请点击启用本机声音，并保持电脑开机、后台页面在线。</div>
  </div>
}
