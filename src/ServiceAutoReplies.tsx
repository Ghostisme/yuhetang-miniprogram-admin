import {useEffect,useState} from 'react'
import {Alert,App,Switch,Tag} from 'antd'
import {ArrowDown,ArrowUp,Copy,Languages,MessageCircle,Plus,RefreshCw,Save,Trash2} from 'lucide-react'
import type {Ctx} from './Admin'
import {api,copyText,displayTime,newId} from './api'
import {ActionButton,SelectInput,TextArea,TextInput} from './components/AdminControls'
import {planBookingReplyPresets,type ServiceReplyRule as Rule} from './service-reply-presets'
import './service-auto-replies.css'

type Block={enabled:boolean;content:string}
type Config={enabled:boolean;welcome:Block;fallback:Block;rules:Rule[];balance:{mode:'QUERY'|'CONTACT';content:string}}
type Draft=Omit<Config,'rules'>&{rules:(Rule&{wordsText:string})[]}
type State={revision:number;config:Config;savedAt:string;serviceAppId:string;callbackConfigured:boolean;callbackUrl:string;secureMode:boolean;recent:{triggerType:string;ruleName:string;replied:boolean;createdAt:string}[]}
type Preview={ruleName:string;content:string;systemCommand:boolean;willReply:boolean;simulated:boolean}
const base='/api/admin/service-replies'
const toDraft=(config:Config):Draft=>({...structuredClone(config),rules:config.rules.map(rule=>({...rule,wordsText:rule.keywords.join('\n')}))})
const payload=(draft:Draft):Config=>({...draft,rules:draft.rules.map(({wordsText,...rule})=>({...rule,keywords:wordsText.split(/\r?\n/).map(word=>word.trim()).filter(Boolean)}))})
const bytes=(value:string)=>new TextEncoder().encode(value).length
const triggerNames:Record<string,string>={TEXT:'客户文字',MENU:'点击菜单',SUBSCRIBE:'关注服务号',UNSUBSCRIBE:'取消关注',SYSTEM:'会员指令',EVENT:'系统事件',OTHER:'其他事件'}

export default function ServiceAutoReplies({ctx}:{ctx:Ctx}){
  const {modal}=App.useApp()
  const [saved,setSaved]=useState<State|null>(null),[draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(''),[error,setError]=useState('')
  const [preview,setPreview]=useState<Preview|null>(null),[testType,setTestType]=useState('TEXT'),[testText,setTestText]=useState(''),[testKey,setTestKey]=useState('')
  const editable=ctx.me.hq&&ctx.can('service-replies:write'),dirty=!!draft&&!!saved&&JSON.stringify(payload(draft))!==JSON.stringify(saved.config)
  function adopt(state:State){setSaved(state);setDraft(toDraft(state.config));setPreview(null)}
  async function load(){setBusy('load');setError('');try{adopt(await api<State>(base))}catch(cause){setError((cause as Error).message)}finally{setBusy('')}}
  useEffect(()=>{void load()},[])
  useEffect(()=>{if(!dirty)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty])
  function edit(change:Partial<Draft>){setDraft(current=>current?{...current,...change}:current);setPreview(null)}
  function patch(id:string,change:Partial<Draft['rules'][number]>){if(draft)edit({rules:draft.rules.map(rule=>rule.id===id?{...rule,...change}:rule)})}
  function move(id:string,offset:number){if(!draft)return;const rules=[...draft.rules],index=rules.findIndex(rule=>rule.id===id);if(index+offset<0||index+offset>=rules.length)return;[rules[index],rules[index+offset]]=[rules[index+offset],rules[index]];edit({rules})}
  function remove(id:string){modal.confirm({title:'移除自动回复规则？',content:'移除后仍需保存配置才会影响客户收到的回复。',okText:'移除',cancelText:'保留',onOk:()=>draft&&edit({rules:draft.rules.filter(rule=>rule.id!==id)})})}
  function add(){if(draft)edit({rules:[...draft.rules,{id:newId(),name:'新回复规则',enabled:true,kind:'KEYWORD',match:'EXACT',keywords:[],wordsText:'',content:''}]})}
  function addBookingPresets(){
    if(!draft||!editable||busy)return
    const plan=planBookingReplyPresets(payload(draft).rules)
    if(plan.exceedsLimit){modal.warning({title:'预约模板未添加',content:`本次需要补充 ${plan.requiredSlots} 条规则，合计会超过 50 条上限。请先整理不再使用的规则，现有草稿未改动。`,okText:'知道了'});return}
    if(!plan.additions.length){ctx.notify('已有相同编号或关键词的预约规则，未重复添加；原有文案和开关保持不变。');return}
    modal.confirm({title:'添加英文／日文预约回复草稿？',content:<>
      <p>将补充：{plan.additions.map(rule=>rule.name).join('、')}。按客户消息中的预约关键词回复对应语言，不判断客户国籍。</p>
      <p>模板按“线上预约尚未开放，请直接联系门店确认预约、改约或取消”编写。请按实际服务状态核对，并补充门店联系信息。</p>
      {plan.skipped.length>0&&<p>已跳过相同编号或关键词的规则：{plan.skipped.join('、')}，不会覆盖或重新启用。</p>}
      <p>仅追加到当前草稿末尾，不保存、不改变总开关，不修改中文、余额、消费记录或已有回复。核对、测试后仍需点击“保存回复配置”。</p>
    </>,okText:'加入草稿',cancelText:'取消',onOk:()=>{
      setDraft(current=>current?{...current,rules:[...current.rules,...planBookingReplyPresets(payload(current).rules).additions.map(rule=>({...rule,wordsText:rule.keywords.join('\n')}))]}:current)
      setPreview(null);ctx.notify('已补充外语预约回复草稿，请核对、测试并保存回复配置。')
    }})
  }
  async function save(){if(!draft||!saved)return;setBusy('save');setError('');try{adopt(await api<State>(base,{method:'PUT',body:JSON.stringify({revision:saved.revision,config:payload(draft)})}));ctx.notify('服务号自动回复已保存，后续收到的消息按新规则处理。')}catch(cause){setError((cause as Error).message)}finally{setBusy('')}}
  function confirmSave(){modal.confirm({title:'保存并应用这份回复配置？',content:`保存后，新收到的服务号消息立即按此配置处理。会员余额将${draft?.balance.mode==='CONTACT'?'回复咨询门店文案':'按原有绑定校验查询'}。不会群发消息，不会修改菜单，绑定、解绑仍由系统处理。`,okText:'确认保存',cancelText:'继续编辑',onOk:save})}
  async function test(){if(!draft)return;setBusy('test');setError('');setPreview(null);try{setPreview(await api<Preview>(base+'/preview',{method:'POST',body:JSON.stringify({config:payload(draft),type:testType,text:testText,eventKey:testKey})}))}catch(cause){setError((cause as Error).message)}finally{setBusy('')}}
  function refresh(){if(dirty)modal.confirm({title:'重新加载并放弃未保存修改？',okText:'重新加载',cancelText:'继续编辑',onOk:load});else void load()}
  const valid=!!draft&&[draft.welcome,draft.fallback,...draft.rules].every(block=>(!block.enabled||!!block.content.trim())&&bytes(block.content)<=2000)&&draft.rules.every(rule=>rule.name.trim()&&rule.wordsText.trim())&&(draft.balance.mode!=='CONTACT'||!!draft.balance.content.trim())&&bytes(draft.balance.content)<=2000
  const block=(key:'welcome'|'fallback',title:string,description:string)=>draft&&<section className="ops-card sar-block">
    <div className="card-heading"><div><h3>{title}</h3><p>{description}</p></div><Switch aria-label={`启用${title}`} checked={draft[key].enabled} disabled={!editable||!!busy} onChange={enabled=>edit({[key]:{...draft[key],enabled}})}/></div>
    <TextArea aria-label={`${title}内容`} rows={4} disabled={!editable||!!busy} value={draft[key].content} onChange={event=>edit({[key]:{...draft[key],content:event.target.value}})}/><small className={bytes(draft[key].content)>2000?'sar-invalid':'field-note'}>{bytes(draft[key].content)} / 2000 字节 · 支持换行与文字链接</small>
  </section>
  return <div className="service-auto-replies">
    {error&&<Alert type="error" showIcon title={error}/>}
    <section className="ops-card sar-account">
      <div className="card-heading"><div><h3><MessageCircle size={20}/>服务号自动回复</h3><p>配置由新后台保存，服务号收到客户消息后自动回复。与小程序客服、店长通知及菜单发布相互独立。</p></div><div className="button-row"><ActionButton disabled={!!busy} onClick={refresh}><RefreshCw size={15}/>重新加载</ActionButton>{editable&&<ActionButton className="a-primary" disabled={!!busy||!dirty||!valid} onClick={confirmSave}><Save size={15}/>{busy==='save'?'正在保存…':'保存回复配置'}</ActionButton>}</div></div>
      {!saved&&<p>{busy?'正在读取配置…':'暂未读取到配置，请重试。'}</p>}
      {saved&&draft&&<>
        <div className="sar-status"><span>服务号 AppID：<code>{saved.serviceAppId||'未配置'}</code></span><Tag color={saved.callbackConfigured?'success':'warning'}>{saved.callbackConfigured?'本机回调参数已配置':'本机回调参数待配置'}</Tag><Tag color={saved.config.enabled?'success':'default'}>{saved.config.enabled?'当前：自动回复已开启':'当前：普通自动回复关闭'}</Tag></div>
        <label className="sar-master"><Switch aria-label="启用服务号自动回复" checked={draft.enabled} disabled={!editable||!!busy} onChange={enabled=>edit({enabled})}/><span><strong>启用服务号自动回复</strong><small>控制欢迎语、关键词和未匹配文字。会员余额按下方独立设置处理，绑定、解绑不受此开关影响。</small></span></label>
        <Alert type="info" showIcon title="微信消息接收 URL 须指向新后台" description="若还指向酷鼠（ku52.cn），新后台收不到消息，仅保存回复规则不会生效。"/>
        <details className="sar-connection"><summary>查看回调地址与接入步骤</summary><p>在服务号开发配置中核对 URL，使用服务器现有的 Token、EncodingAESKey 与{saved.secureMode?'安全模式':'当前兼容模式'}；不要改动小程序消息推送地址。</p><div className="sar-callback"><code>{saved.callbackUrl||'请先配置服务器 PUBLIC_URL'}</code>{saved.callbackUrl&&<ActionButton aria-label="复制服务号回调地址" onClick={()=>copyText(saved.callbackUrl).then(()=>ctx.notify('回调地址已复制。')).catch(()=>setError('复制失败，请手动复制地址。'))}><Copy size={15}/>复制</ActionButton>}</div><p>“参数已配置”不等于微信已连接。保存微信配置后，用另一微信发送测试文字，再刷新下方处理记录核对。</p></details>
        <p className="field-note">{dirty?'存在未保存的修改，客户仍使用上次保存的配置。':saved.savedAt?`最近保存：${displayTime(saved.savedAt)}`:'尚未自定义，保留原有关注欢迎语，其他回复规则默认未配置。'}{!editable&&' 当前账号只读，修改需总部授予“维护服务号自动回复”权限。'}</p>
      </>}
    </section>
    {draft&&<div className="sar-columns"><div className="sar-editor">
      {block('welcome','关注欢迎语','用户新关注服务号时回复，不会向已有关注者补发。')}
      <section className="ops-card sar-balance"><h3>会员余额回复</h3><p className="field-note">客户发送“余额”“查余额”“会员余额”“balance”，或点击会员余额菜单时，使用这里的设置；无需再添加同名关键词规则。</p>
        <label className="admin-field"><span>余额处理方式</span><SelectInput aria-label="余额处理方式" disabled={!editable||!!busy} value={draft.balance.mode} onChange={event=>edit({balance:{...draft.balance,mode:event.target.value as Config['balance']['mode']}})}><option value="QUERY">自动查询会员余额</option><option value="CONTACT">回复咨询门店</option></SelectInput></label>
        {draft.balance.mode==='CONTACT'?<><label className="admin-field"><span>余额咨询回复内容</span><TextArea aria-label="余额咨询回复内容" rows={4} disabled={!editable||!!busy} value={draft.balance.content} onChange={event=>edit({balance:{...draft.balance,content:event.target.value}})}/></label><small className={bytes(draft.balance.content)>2000?'sar-invalid':'field-note'}>{bytes(draft.balance.content)} / 2000 字节</small><p className="field-note">保存后只回复这段文案，不查询或展示余额；关闭上方普通自动回复总开关，也仍按此方式处理。小程序内的余额查询保持原有设置。</p></>:<p className="field-note">按现有绑定及手机号校验查询余额。尚未绑定的客户会收到绑定说明；切回此模式会继续使用已有绑定。</p>}
      </section>
      <section className="ops-card sar-rules"><div className="card-heading"><div><h3>关键词与菜单回复</h3><p>从上到下匹配，命中第一条启用规则后只回复一次；同一规则中任意一个词匹配即可。英文不区分大小写，菜单标识精确区分。</p></div>{editable&&<div className="button-row sar-rules-toolbar"><ActionButton className="a-secondary" aria-label="补充英文／日文预约模板" disabled={!!busy} onClick={addBookingPresets}><Languages size={16}/>外语预约模板</ActionButton><ActionButton className="a-secondary" disabled={!!busy||draft.rules.length>=50} onClick={add}><Plus size={16}/>添加规则</ActionButton></div>}</div>
        <p className="field-note">外语模板仅补充英文、日文预约咨询草稿，不自动保存或开启总开关。已有相同编号或关键词会跳过；请核对回复文案和规则顺序，正式开放后另行修改提示。</p>
        {!draft.rules.length&&<div className="sar-empty">暂无规则。可添加“营业时间”“地址”等关键词，回复内容由总部填写。</div>}
        {draft.rules.map((rule,index)=><article className="sar-rule" key={rule.id} aria-label={`回复规则 ${index+1}`}>
          <div className="sar-rule-head"><strong>规则 {index+1}</strong><Switch aria-label={`启用规则 ${index+1}`} checked={rule.enabled} disabled={!editable||!!busy} onChange={enabled=>patch(rule.id,{enabled})}/>{editable&&<div className="button-row"><ActionButton aria-label={`上移规则 ${index+1}`} disabled={!!busy||index===0} onClick={()=>move(rule.id,-1)}><ArrowUp size={15}/></ActionButton><ActionButton aria-label={`下移规则 ${index+1}`} disabled={!!busy||index===draft.rules.length-1} onClick={()=>move(rule.id,1)}><ArrowDown size={15}/></ActionButton><ActionButton aria-label={`删除规则 ${index+1}`} disabled={!!busy} onClick={()=>remove(rule.id)}><Trash2 size={15}/></ActionButton></div>}</div>
          <label className="admin-field"><span>规则名称</span><TextInput aria-label={`规则名称 ${index+1}`} maxLength={80} disabled={!editable||!!busy} value={rule.name} onChange={event=>patch(rule.id,{name:event.target.value})}/></label>
          <div className="sar-pair"><label className="admin-field"><span>触发方式</span><SelectInput aria-label={`触发方式 ${index+1}`} disabled={!editable||!!busy} value={rule.kind} onChange={event=>patch(rule.id,{kind:event.target.value as Rule['kind'],match:'EXACT'})}><option value="KEYWORD">客户发送关键词</option><option value="MENU">服务号菜单点击</option></SelectInput></label><label className="admin-field"><span>匹配方式</span><SelectInput aria-label={`匹配方式 ${index+1}`} disabled={!editable||!!busy||rule.kind==='MENU'} value={rule.match} onChange={event=>patch(rule.id,{match:event.target.value as Rule['match']})}><option value="EXACT">精确匹配</option><option value="CONTAINS">包含关键词</option></SelectInput></label></div>
          <label className="admin-field"><span>{rule.kind==='MENU'?'菜单事件标识（每行一个）':'关键词（每行一个，最多20个）'}</span><TextArea aria-label={`匹配词 ${index+1}`} rows={2} disabled={!editable||!!busy} value={rule.wordsText} onChange={event=>patch(rule.id,{wordsText:event.target.value})}/></label>
          <label className="admin-field"><span>回复内容</span><TextArea aria-label={`回复内容 ${index+1}`} rows={4} disabled={!editable||!!busy} value={rule.content} onChange={event=>patch(rule.id,{content:event.target.value})}/></label><small className={bytes(rule.content)>2000?'sar-invalid':'field-note'}>{bytes(rule.content)} / 2000 字节</small>
          {rule.kind==='MENU'&&<p className="field-note">需要在“服务号菜单”设置 click 类型并使用相同事件标识，再另行发布菜单。网页或小程序跳转按钮不会触发此规则。</p>}
        </article>)}
      </section>
      {block('fallback','未匹配文字回复','没有命中上述关键词、也不是会员系统指令时回复；图片、语音和系统事件不会使用此项。')}
    </div><aside className="sar-preview"><section className="ops-card"><h3>测试回复</h3><p className="field-note">测试当前编辑内容，不保存、不发送微信消息，也不查询真实会员余额。</p>
      <label className="admin-field"><span>测试场景</span><SelectInput aria-label="测试场景" value={testType} disabled={!!busy} onChange={event=>{setTestType(event.target.value);setPreview(null)}}><option value="TEXT">客户发送文字</option><option value="SUBSCRIBE">新关注服务号</option><option value="MENU">点击服务号菜单</option></SelectInput></label>
      {testType==='TEXT'&&<label className="admin-field"><span>模拟客户消息</span><TextArea aria-label="模拟客户消息" rows={3} maxLength={1000} disabled={!!busy} value={testText} onChange={event=>{setTestText(event.target.value);setPreview(null)}}/></label>}
      {testType==='MENU'&&<label className="admin-field"><span>菜单事件标识</span><TextInput aria-label="测试菜单事件标识" disabled={!!busy} value={testKey} maxLength={128} onChange={event=>{setTestKey(event.target.value);setPreview(null)}}/></label>}
      <ActionButton className="a-secondary" disabled={!!busy||!valid||(testType==='TEXT'&&!testText.trim())||(testType==='MENU'&&!testKey.trim())} onClick={()=>void test()}>{busy==='test'?'正在测试…':'测试当前配置'}</ActionButton>
      {preview&&<div className="sar-test-result" role="status"><strong>{preview.ruleName}</strong><p>{preview.willReply?preview.content:'此场景不会自动回复。'}</p>{preview.systemCommand&&<small>系统指令始终优先，不会被普通关键词覆盖。</small>}</div>}
      <div className="sar-order"><strong>处理顺序</strong><ol><li>会员余额独立设置 / 绑定、解绑指令</li><li>关注欢迎语 / 按顺序匹配规则</li><li>未匹配文字回复</li></ol><p>保存配置不会向客户群发，不改变现有通知模板或人工客服会话。</p></div>
    </section></aside></div>}
    {saved&&<section className="ops-card sar-records"><div className="card-heading"><div><h3>最近处理记录</h3><p>显示近30天最新30条，刷新后核对新消息。仅记录触发方式、命中规则和时间，不记录客户消息、手机号或微信标识。</p></div></div><Alert type="info" showIcon title="已生成回复表示本系统已处理回调，不是微信送达回执；实际收到情况仍需在客户微信核对。"/>
      <div className="sar-record-list">{saved.recent.length?saved.recent.map((item,index)=><div className="sar-record" key={`${item.createdAt}-${index}`}><time>{displayTime(item.createdAt)}</time><span>{triggerNames[item.triggerType]||item.triggerType}</span><strong>{item.ruleName}</strong><Tag color={item.replied?'success':'default'}>{item.replied?'已生成回复':'未自动回复'}</Tag></div>):<p className="sar-empty">暂无新后台处理记录。请确认微信消息 URL，然后用另一微信发送一条测试消息。</p>}</div>
    </section>}
  </div>
}
