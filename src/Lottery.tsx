import {useEffect,useMemo,useRef,useState} from 'react'
import {Alert,App,Checkbox,InputNumber,Modal,Select,Switch,Tabs,Tag} from 'antd'
import {Download,MonitorPlay,Plus,QrCode,RefreshCw,Save,Trash2,Upload} from 'lucide-react'
import type {Ctx} from './Admin'
import {api,displayTime,newId} from './api'
import {ActionButton,SelectInput,TextArea,TextInput} from './components/AdminControls'
import ResponsiveTable from './components/ResponsiveTable'
import LotteryStage from './LotteryStage'
import {lotteryBase,matchNames,parsePeople,type LotteryEvent,type Participant,type Prize,type PrizeRule,type Rule,type Simulation} from './lottery-types'
import './lottery.css'

type Summary={id:string;title:string;enabled:boolean;createdAt:string}
type Run=(path:string,method:string,body:unknown,done:string)=>Promise<LotteryEvent|null>
type PanelProps={event:LotteryEvent;busy:boolean;editable:boolean;run:Run}
const personLabel=(p:Participant)=>[p.dept,p.label,p.name].filter(Boolean).join(' ')
const personOptions=(people:Participant[])=>people.filter(p=>p.enabled).map(p=>({value:p.id,label:personLabel(p)}))
const methods:Record<string,string>={SCAN:'微信扫码',ADMIN:'后台代签',MATCHED:'后台对应'}

export default function Lottery({ctx}:{ctx:Ctx}){
  const {modal}=App.useApp()
  const [list,setList]=useState<Summary[]|null>(null),[id,setId]=useState(''),[event,setEvent]=useState<LotteryEvent|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[title,setTitle]=useState(''),[creating,setCreating]=useState(false),[stage,setStage]=useState(false)
  const version=useRef(0),editable=ctx.can('lottery:write')
  async function load(target=id){
    const current=++version.current;setBusy(true)
    try{
      const events=await api<Summary[]>(lotteryBase);if(current!==version.current)return
      const next=events.some(item=>item.id===target)?target:events[0]?.id||'';setList(events);setId(next)
      const detail=next?await api<LotteryEvent>(`${lotteryBase}/${next}`):null;if(current!==version.current)return
      setEvent(detail);setError('')
    }catch(cause){if(current===version.current)setError((cause as Error).message)}finally{if(current===version.current)setBusy(false)}
  }
  useEffect(()=>{void load();return()=>{version.current++}},[])
  const run:Run=async(path,method,body,done)=>{
    const current=++version.current;setBusy(true);setError('')
    try{const next=await api<LotteryEvent>(`${lotteryBase}/${id}${path}`,{method,body:JSON.stringify(body),timeoutMs:60000,timeoutMessage:'请求超时，请重新加载后核对是否已保存。'});if(current!==version.current)return null;setEvent(next);ctx.notify(done);return next}
    catch(cause){if(current===version.current)setError((cause as Error).message);return null}finally{if(current===version.current)setBusy(false)}
  }
  async function create(){
    setBusy(true);setError('')
    try{const next=await api<LotteryEvent>(lotteryBase,{method:'POST',body:JSON.stringify({title:title.trim()})});setCreating(false);setTitle('');await load(next.id)}catch(cause){setError((cause as Error).message)}finally{setBusy(false)}
  }
  function reset(scope:'WINS'|'ALL'){
    let typed=''
    modal.confirm({title:scope==='ALL'?'清空全部签到和中奖记录？':'清空全部中奖记录？',content:<div className="lot-stack"><p>清空后不能恢复。名单、奖项和抽奖设置会保留。</p><TextInput aria-label="输入清空确认" placeholder="输入“清空”确认" onChange={e=>{typed=e.target.value}}/></div>,okText:'清空',cancelText:'取消',okButtonProps:{danger:true},
      onOk:async()=>{if(typed!=='清空')throw new Error('confirm');await run('/reset','POST',{scope,confirm:typed},'记录已清空。')}})
  }
  const props=event?{event,busy,editable,run}:null
  return <div className="lottery-admin">
    {error&&<Alert type="error" showIcon title={error}/>}
    <section className="ops-card lot-head"><div className="lot-picker">{!!list?.length&&<SelectInput aria-label="选择活动" value={id} disabled={busy} onChange={e=>void load(e.target.value)}>{list.map(item=><option key={item.id} value={item.id}>{item.title}{item.enabled?'':'（已停用）'}</option>)}</SelectInput>}
      {event&&<span className="field-note">已签到 {event.participants.filter(p=>p.enabled&&p.signed).length} / {event.participants.filter(p=>p.enabled).length} 人</span>}</div>
      <div className="button-row"><ActionButton type="button" disabled={busy} onClick={()=>void load()}><RefreshCw size={15}/>刷新</ActionButton>{editable&&<ActionButton type="button" className="a-secondary" disabled={busy} onClick={()=>setCreating(true)}><Plus size={15}/>新建活动</ActionButton>}{event&&<ActionButton type="button" className="a-primary" onClick={()=>setStage(true)}><MonitorPlay size={16}/>打开大屏</ActionButton>}</div></section>
    {list&&!list.length&&<section className="ops-card"><p className="lot-empty">还没有活动。新建后可以导入名单、设置奖项，并生成扫码签到的小程序码。</p></section>}
    {props&&<Tabs key={id} destroyOnHidden items={[
      {key:'signin',label:'签到',children:<SignInPanel {...props}/>},
      {key:'prizes',label:'奖项与中奖名单',children:<PrizePanel {...props} reset={reset}/>},
      ...(event!.canConfigureRules?[{key:'rules',label:'概率与规则',children:<RulesPanel {...props} key={event!.revision}/>}]:[]),
      {key:'people',label:'参与名单',children:<PeoplePanel {...props}/>},
      {key:'settings',label:'活动设置',children:<SettingsPanel {...props} key={'settings'+event!.revision}/>},
    ]}/>}
    <Modal open={creating} title="新建活动" okText="新建" cancelText="取消" confirmLoading={busy} okButtonProps={{disabled:!title.trim()}} onOk={()=>void create()} onCancel={()=>setCreating(false)}><label className="admin-field"><span>活动名称</span><TextInput value={title} maxLength={80} onChange={e=>setTitle(e.target.value)}/></label></Modal>
    {stage&&event&&<LotteryStage event={event} canDraw={editable} onClose={()=>{setStage(false);void load()}}/>}
  </div>
}

function SignInPanel({event,busy,editable,run}:PanelProps){
  const [dept,setDept]=useState(''),[status,setStatus]=useState('missing'),[query,setQuery]=useState(''),[targets,setTargets]=useState<Record<string,string>>({})
  const people=event.participants.filter(p=>p.enabled),pending=event.walkins.filter(w=>w.status==='PENDING')
  const depts=[...new Set(people.map(p=>p.dept))]
  const shown=people.filter(p=>(!dept||p.dept===dept)&&(status==='all'||p.signed===(status==='signed'))&&(!query||p.name.includes(query)||p.alias.includes(query)))
  return <>
    <section className="ops-card"><h3>各店到场情况</h3><div className="lot-depts">{depts.map(name=>{const all=people.filter(p=>p.dept===name),signed=all.filter(p=>p.signed).length;return <button type="button" key={name} className={dept===name?'on':''} aria-pressed={dept===name} onClick={()=>setDept(dept===name?'':name)}><b>{name}</b><span>{signed} / {all.length}</span></button>})}</div></section>
    {!!pending.length&&<section className="ops-card"><h3>名单外登记（{pending.length}）</h3><p className="field-note">这些人扫码后没找到自己。选中名单里的对应人员即完成签到；不在名单的可以忽略。</p>{pending.map(w=><div className="lot-walkin" key={w.id}><span><b>{w.name}</b> {w.dept}</span>{editable&&<><Select aria-label={`${w.name} 对应人员`} showSearch={{optionFilterProp:'label'}} placeholder="选择名单中的人员" value={targets[w.id]} options={personOptions(people.filter(p=>!p.signed))} onChange={value=>setTargets({...targets,[w.id]:value})}/><ActionButton type="button" className="a-primary" disabled={busy||!targets[w.id]} onClick={()=>void run(`/walkins/${w.id}`,'PUT',{participantId:targets[w.id]},'已对应并签到。')}>确认对应</ActionButton><ActionButton type="button" disabled={busy} onClick={()=>void run(`/walkins/${w.id}`,'PUT',{participantId:''},'已忽略该登记。')}>忽略</ActionButton></>}</div>)}</section>}
    <section className="ops-card"><div className="lot-filters"><SelectInput aria-label="签到状态" value={status} onChange={e=>setStatus(e.target.value)}><option value="missing">未签到</option><option value="signed">已签到</option><option value="all">全部</option></SelectInput><TextInput aria-label="搜索姓名" placeholder="搜索姓名" value={query} onChange={e=>setQuery(e.target.value.trim())}/><span className="field-note">{dept||'全部门店'}，共 {shown.length} 人</span></div>
      <div className="table-scroll"><ResponsiveTable><thead><tr><th>门店</th><th>工号/身份</th><th>姓名</th><th>签到</th><th>操作</th></tr></thead><tbody>{shown.map(p=><tr key={p.id}><td>{p.dept}</td><td>{p.label}</td><td>{p.name}</td><td>{p.signed?<>{displayTime(p.signedAt!)}<br/><small>{methods[p.signMethod]||''}</small></>:'未签到'}</td><td>{editable&&<ActionButton type="button" className="a-link" disabled={busy} onClick={()=>void run(`/participants/${p.id}/sign`,'PUT',{signed:!p.signed},p.signed?'已撤销签到。':'已代签到。')}>{p.signed?'撤销签到':'代签到'}</ActionButton>}</td></tr>)}</tbody></ResponsiveTable></div></section>
  </>
}

const emptyPrize=(event:LotteryEvent)=>{let n=event.prizes.length+1;while(event.prizes.some(p=>p.code==='p'+n))n++;return {code:'p'+n,name:'',roundName:'',image:'',total:1,batch:1,sortOrder:Math.max(0,...event.prizes.map(p=>p.sortOrder))+1,enabled:true}}
function PrizePanel({event,busy,editable,run,reset}:PanelProps&{reset:(scope:'WINS'|'ALL')=>void}){
  const {modal}=App.useApp(),[editing,setEditing]=useState<Omit<Prize,'id'|'drawn'|'remaining'|'rule'>|null>(null)
  const active=event.winners.filter(w=>!w.voided)
  function exportCsv(){
    const cell=(value:string)=>{const safe=/^[=+\-@]/.test(value)?"'"+value:value;return '"'+safe.replace(/"/g,'""')+'"'}
    const rows=[['轮次','奖品','门店','工号/身份','姓名','抽出时间'],...event.prizes.flatMap(p=>active.filter(w=>w.prizeId===p.id).map(w=>[p.roundName,p.name,w.dept,w.label,w.name,displayTime(w.createdAt)]))]
    const link=document.createElement('a');link.href=URL.createObjectURL(new Blob(['\ufeff'+rows.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv'}));link.download='中奖名单.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }
  const set=(change:object)=>setEditing(current=>current&&{...current,...change})
  return <>
    <section className="ops-card"><div className="card-heading"><div><h3>奖项（{event.prizes.length} 项 {event.prizes.reduce((sum,p)=>sum+p.total,0)} 份）</h3></div><div className="button-row"><ActionButton type="button" disabled={!active.length} onClick={exportCsv}><Download size={15}/>导出中奖名单</ActionButton>{editable&&<ActionButton type="button" className="a-secondary" onClick={()=>setEditing(emptyPrize(event))}><Plus size={15}/>添加奖项</ActionButton>}</div></div>
      {!event.prizes.length&&<p className="lot-empty">还没有奖项。</p>}
      {event.prizes.map(p=><article className="lot-prize" key={p.id}><div className="lot-prize-head"><div><small>{p.roundName}</small><h4>{p.name}{!p.enabled&&<Tag>已停用</Tag>}</h4></div><span>{p.drawn} / {p.total}，每次抽 {p.batch} 名</span>{editable&&<div className="button-row"><ActionButton type="button" className="a-link" onClick={()=>{const {id:_id,drawn:_drawn,remaining:_remaining,rule:_rule,...value}=p;setEditing(value)}}>编辑</ActionButton><ActionButton type="button" aria-label={`删除${p.name}`} disabled={busy} onClick={()=>modal.confirm({title:`删除“${p.name}”？`,okText:'删除',cancelText:'取消',okButtonProps:{danger:true},onOk:()=>run(`/prizes/${p.id}`,'DELETE',undefined,'奖项已删除。')})}><Trash2 size={15}/></ActionButton></div>}</div>
        <div className="lot-winners">{active.filter(w=>w.prizeId===p.id).map(w=><span key={w.id}>{w.dept} {w.name}{editable&&<button type="button" aria-label={`作废${w.name}的中奖记录`} disabled={busy} onClick={()=>modal.confirm({title:`作废 ${w.name} 的“${p.name}”？`,content:'名额会退回，可以重新抽。这个人不会再次抽中同一奖项。',okText:'作废',cancelText:'取消',onOk:()=>run(`/winners/${w.id}/void`,'POST',{},'已作废，名额退回。')})}>×</button>}</span>)}</div></article>)}
    </section>
    {editable&&<section className="ops-card"><h3>彩排后清空</h3><p className="field-note">正式开场前，请清空彩排产生的记录。</p><div className="button-row"><ActionButton type="button" className="a-danger" disabled={busy} onClick={()=>reset('WINS')}>清空中奖记录</ActionButton><ActionButton type="button" className="a-danger" disabled={busy} onClick={()=>reset('ALL')}>清空签到和中奖记录</ActionButton></div></section>}
    <Modal open={!!editing} title="奖项" okText="保存" cancelText="取消" confirmLoading={busy} okButtonProps={{disabled:!editing?.name.trim()}} onCancel={()=>setEditing(null)} onOk={async()=>{if(await run('/prizes','PUT',editing,'奖项已保存。'))setEditing(null)}}>{editing&&<div className="lot-form">
      <label className="admin-field"><span>奖品名称</span><TextInput maxLength={80} value={editing.name} onChange={e=>set({name:e.target.value})}/></label><label className="admin-field"><span>轮次说明</span><TextInput maxLength={80} value={editing.roundName} onChange={e=>set({roundName:e.target.value})}/></label>
      <label className="admin-field"><span>总份数</span><InputNumber min={1} max={1000} precision={0} value={editing.total} onChange={v=>set({total:v||1})}/></label><label className="admin-field"><span>每次抽几名</span><InputNumber min={1} max={50} precision={0} value={editing.batch} onChange={v=>set({batch:v||1})}/></label><label className="admin-field"><span>抽取顺序</span><InputNumber min={0} max={1000} precision={0} value={editing.sortOrder} onChange={v=>set({sortOrder:v||0})}/></label>
      <label className="admin-field"><span>图片路径（从图片素材复制，可不填）</span><TextInput value={editing.image} placeholder="/uploads/…" onChange={e=>set({image:e.target.value.trim()})}/></label><label className="lot-switch"><Switch checked={editing.enabled} onChange={enabled=>set({enabled})}/>启用</label></div>}</Modal>
  </>
}

const matchNamesText:Record<Rule['match'],string>={HIRED_AFTER:'入职晚于',TAG:'标签是',DEPT:'门店是',LABEL:'工号/身份是'}
const effectNames:Record<Rule['effect'],string>={ONLY_PRIZES:'只能抽这些奖项',EXCLUDE_PRIZES:'不能抽这些奖项',WEIGHT:'概率乘以'}
function RulesPanel({event,busy,run}:PanelProps){
  const [rules,setRules]=useState<Rule[]>(()=>structuredClone(event.rules||[])),[weights,setWeights]=useState<Record<string,number>>({}),[prizeRules,setPrizeRules]=useState<Record<string,PrizeRule>>({})
  const [query,setQuery]=useState(''),[onlyChanged,setOnlyChanged]=useState(true),[bulk,setBulk]=useState(''),[bulkWeight,setBulkWeight]=useState(0),[note,setNote]=useState(''),[result,setResult]=useState<Simulation|null>(null),[testing,setTesting]=useState(false),[error,setError]=useState('')
  const people=useMemo(()=>event.participants.filter(p=>p.enabled&&p.drawable),[event]),options=useMemo(()=>personOptions(people),[people]),prizeOptions=event.prizes.map(p=>({value:p.code,label:p.name}))
  const weightOf=(p:Participant)=>weights[p.id]??p.weight??100
  const dirty=JSON.stringify(rules)!==JSON.stringify(event.rules||[])||!!Object.keys(weights).length||!!Object.keys(prizeRules).length
  const shown=people.filter(p=>query?(p.name.includes(query)||p.dept.includes(query)):(!onlyChanged||weightOf(p)!==100))
  useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault()};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty])
  const patch=(id:string,change:Partial<Rule>)=>setRules(rules.map(rule=>rule.id===id?{...rule,...change}:rule))
  function applyBulk(){const {ids,missing}=matchNames(bulk,people);setWeights({...weights,...Object.fromEntries(ids.map(id=>[id,bulkWeight]))});setNote(`已设置 ${ids.length} 人${missing.length?`；没有对上：${missing.join('、')}`:''}。保存后生效。`)}
  async function simulate(){setTesting(true);setError('');try{setResult(await api<Simulation>(`${lotteryBase}/${event.id}/simulate`,{method:'POST',body:JSON.stringify({rounds:200}),timeoutMs:60000,timeoutMessage:'试抽超时，请重试。'}))}catch(cause){setError((cause as Error).message)}finally{setTesting(false)}}
  return <>
    <section className="ops-card lot-save"><p className="field-note">这一页只有拥有“配置抽奖规则”权限的总部账号能看到。大屏、小程序和操作日志都不显示这里的内容。</p><ActionButton type="button" className="a-primary" disabled={busy||!dirty} onClick={()=>void run('/rules','PUT',{revision:event.revision,rules,weights,prizeRules},'抽奖设置已保存。')}><Save size={15}/>保存设置</ActionButton></section>
    <section className="ops-card"><div className="card-heading"><div><h3>分组规则</h3><p>对一类人统一生效，多条规则同时满足才能抽中。</p></div><ActionButton type="button" className="a-secondary" disabled={busy||rules.length>=50} onClick={()=>setRules([...rules,{id:newId(),name:'新规则',enabled:true,match:'HIRED_AFTER',value:'',matchBlank:true,effect:'ONLY_PRIZES',prizes:[],percent:100}])}><Plus size={15}/>添加规则</ActionButton></div>
      {!rules.length&&<p className="lot-empty">还没有分组规则。</p>}
      {rules.map(rule=><article className="lot-rule" key={rule.id}><div className="lot-rule-head"><Switch aria-label={`启用${rule.name}`} checked={rule.enabled} onChange={enabled=>patch(rule.id,{enabled})}/><TextInput aria-label="规则名称" maxLength={80} value={rule.name} onChange={e=>patch(rule.id,{name:e.target.value})}/><ActionButton type="button" aria-label={`删除${rule.name}`} onClick={()=>setRules(rules.filter(r=>r.id!==rule.id))}><Trash2 size={15}/></ActionButton></div>
        <div className="lot-rule-body"><SelectInput aria-label="规则条件" value={rule.match} onChange={e=>patch(rule.id,{match:e.target.value as Rule['match'],value:''})}>{Object.entries(matchNamesText).map(([value,label])=><option key={value} value={value}>{label}</option>)}</SelectInput><TextInput aria-label="条件内容" type={rule.match==='HIRED_AFTER'?'date':'text'} value={rule.value} onChange={e=>patch(rule.id,{value:e.target.value})}/>
          <SelectInput aria-label="限制方式" value={rule.effect} onChange={e=>patch(rule.id,{effect:e.target.value as Rule['effect']})}>{Object.entries(effectNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}</SelectInput>{rule.effect==='WEIGHT'&&<InputNumber aria-label="概率百分比" min={0} max={1000} precision={0} suffix="%" value={rule.percent} onChange={v=>patch(rule.id,{percent:v??100})}/>}</div>
        <Select mode="multiple" aria-label="规则奖项" placeholder={rule.effect==='WEIGHT'?'不选则对全部奖项生效':'选择奖项'} value={rule.prizes} options={prizeOptions} showSearch={{optionFilterProp:'label'}} onChange={prizes=>patch(rule.id,{prizes})}/>
        {rule.match==='HIRED_AFTER'&&<Checkbox checked={rule.matchBlank} onChange={e=>patch(rule.id,{matchBlank:e.target.checked})}>没有入职日期的人也按此规则处理</Checkbox>}</article>)}</section>
    <section className="ops-card"><h3>个人概率</h3><p className="field-note">100 为正常，200 是两倍机会，50 是一半，0 为不能抽中。</p>
      <div className="lot-bulk"><TextArea aria-label="批量姓名" rows={3} placeholder="批量设置：一行一个姓名，重名时写“门店 姓名”" value={bulk} onChange={e=>setBulk(e.target.value)}/><InputNumber aria-label="批量概率" min={0} max={10000} precision={0} value={bulkWeight} onChange={v=>setBulkWeight(v??0)}/><ActionButton type="button" className="a-secondary" disabled={!bulk.trim()} onClick={applyBulk}>设置这些人</ActionButton></div>{note&&<Alert type="info" title={note}/>}
      <div className="lot-filters"><TextInput aria-label="搜索人员" placeholder="搜索姓名或门店" value={query} onChange={e=>setQuery(e.target.value.trim())}/><Checkbox checked={onlyChanged} onChange={e=>setOnlyChanged(e.target.checked)}>只看不是 100 的</Checkbox><span className="field-note">{shown.length} 人</span></div>
      <div className="lot-weights">{shown.map(p=><label key={p.id}><span>{personLabel(p)}{result&&<small>试抽中奖率 {result.chances[p.id]??0}%</small>}</span><InputNumber aria-label={`${p.name}的概率`} min={0} max={10000} precision={0} value={weightOf(p)} onChange={v=>setWeights({...weights,[p.id]:v??100})}/></label>)}</div></section>
    <section className="ops-card"><h3>单个奖项的范围和指定人选</h3><p className="field-note">“只在这些人里抽”留空表示所有人。“优先抽中”的人签到后先得这个奖，不会提前抽中其他奖项。概率为 0 或未签到的人仍抽不中。</p>
      {event.prizes.map(p=>{const rule=prizeRules[p.id]||p.rule||{};const set=(change:PrizeRule)=>setPrizeRules({...prizeRules,[p.id]:{pool:rule.pool||[],reserved:rule.reserved||[],...change}});return <article className="lot-prize-rule" key={p.id}><b>{p.name}</b><label className="admin-field"><span>只在这些人里抽</span><Select mode="multiple" aria-label={`${p.name}抽取范围`} placeholder="所有人" showSearch={{optionFilterProp:'label'}} maxTagCount={6} value={rule.pool||[]} options={options} onChange={pool=>set({pool})}/></label><label className="admin-field"><span>优先抽中</span><Select mode="multiple" aria-label={`${p.name}优先人选`} placeholder="不指定" showSearch={{optionFilterProp:'label'}} value={rule.reserved||[]} options={options} onChange={reserved=>set({reserved})}/></label></article>})}</section>
    <section className="ops-card"><div className="card-heading"><div><h3>试抽检查</h3><p>按已保存的设置，假设全员到场，把剩余奖项完整抽 200 遍。不保存结果。</p></div><ActionButton type="button" className="a-secondary" disabled={testing||dirty||!event.prizes.length} onClick={()=>void simulate()}>{testing?'正在试抽…':dirty?'请先保存设置':'开始试抽'}</ActionButton></div>{error&&<Alert type="error" title={error}/>}
      {result&&<div className="table-scroll"><ResponsiveTable><thead><tr><th>奖项</th><th>剩余份数</th><th>可抽人数</th><th>平均抽出</th></tr></thead><tbody>{result.prizes.map(row=><tr key={row.id}><td>{event.prizes.find(p=>p.id===row.id)?.name}</td><td>{row.remaining}</td><td>{row.eligible}</td><td>{row.averageFilled}{row.averageFilled<row.remaining&&<Tag color="warning">抽不满</Tag>}</td></tr>)}</tbody></ResponsiveTable></div>}</section>
  </>
}

function PeoplePanel({event,busy,editable,run}:PanelProps){
  const {modal}=App.useApp(),[text,setText]=useState(''),[disableMissing,setDisableMissing]=useState(false),[query,setQuery]=useState(''),[error,setError]=useState('')
  const file=useRef<HTMLInputElement>(null),shown=event.participants.filter(p=>!query||p.name.includes(query)||p.dept.includes(query)||p.alias.includes(query))
  async function importPeople(){const {rows,error:problem}=parsePeople(text);setError(problem);if(!problem&&await run('/import','POST',{participants:rows,disableMissing},`已导入 ${rows.length} 人。`))setText('')}
  async function importFile(chosen?:File){
    if(!chosen)return;setError('')
    try{const data=JSON.parse(await chosen.text()) as Record<string,unknown[]>
      if(!Array.isArray(data.participants))throw new Error('文件不是活动导入包。')
      modal.confirm({title:'导入这个活动包？',content:`包含 ${data.participants.length} 人、${data.prizes?.length||0} 个奖项。同名奖项编号和规则会被覆盖，签到和中奖记录保留。`,okText:'导入',cancelText:'取消',onOk:()=>run('/import','POST',data,'活动包已导入。')})
    }catch(cause){setError(cause instanceof SyntaxError?'文件内容无法识别，请选择活动导入包（.json）。':(cause as Error).message)}finally{if(file.current)file.current.value=''}
  }
  return <>
    {editable&&<section className="ops-card"><div className="card-heading"><div><h3>导入名单</h3><p>从 Excel 复制后粘贴，表头需有“门店”和“姓名”，还可以有工号/身份、别名、微信名{event.canConfigureRules?'、入职日期、标签':''}。同门店同姓名会更新，不会重复。</p></div><input ref={file} hidden type="file" accept="application/json,.json" onChange={e=>void importFile(e.target.files?.[0])}/><ActionButton type="button" className="a-secondary" disabled={busy} onClick={()=>file.current?.click()}><Upload size={15}/>导入活动包</ActionButton></div>
      {error&&<Alert type="error" title={error}/>}<TextArea aria-label="粘贴名单" rows={5} value={text} onChange={e=>setText(e.target.value)} placeholder={'门店\t工号/身份\t姓名'}/><div className="lot-filters"><Checkbox checked={disableMissing} onChange={e=>setDisableMissing(e.target.checked)}>停用不在这份名单里的人</Checkbox><ActionButton type="button" className="a-primary" disabled={busy||!text.trim()} onClick={()=>void importPeople()}>导入名单</ActionButton></div></section>}
    <section className="ops-card"><div className="lot-filters"><TextInput aria-label="搜索名单" placeholder="搜索姓名或门店" value={query} onChange={e=>setQuery(e.target.value.trim())}/><span className="field-note">{shown.length} 人</span></div><div className="table-scroll"><ResponsiveTable><thead><tr><th>门店</th><th>工号/身份</th><th>姓名</th><th>微信名</th><th>头像</th><th>参加抽奖</th><th>在名单中</th></tr></thead><tbody>{shown.map(p=><tr key={p.id}><td>{p.dept}</td><td>{p.label}</td><td>{p.name}</td><td>{p.nick}</td><td>{p.hasAvatar?'有':'无'}</td>{(['drawable','enabled'] as const).map(key=><td key={key}><Switch size="small" aria-label={`${p.name}${key==='drawable'?'参加抽奖':'在名单中'}`} disabled={!editable||busy} checked={p[key]} onChange={value=>void run('/participants','PUT',{id:p.id,dept:p.dept,name:p.name,[key]:value},'已保存。')}/></td>)}</tr>)}</tbody></ResponsiveTable></div></section>
  </>
}

function SettingsPanel({event,busy,editable,run}:PanelProps){
  const [title,setTitle]=useState(event.title),[enabled,setEnabled]=useState(event.enabled),[config,setConfig]=useState(event.config),[error,setError]=useState(''),[loading,setLoading]=useState('')
  const toggles:[keyof typeof config,string][]=[['signInOpen','开放扫码签到'],['requireSignIn','只有已签到的人能中奖'],['oneWinEach','每人最多中奖一次'],['showWinners','小程序显示中奖名单']]
  async function code(version:'release'|'trial'){
    setLoading(version);setError('')
    try{
      const response=await fetch(`${lotteryBase}/${event.id}/qrcode?version=${version}`,{headers:{Authorization:`Bearer ${sessionStorage.getItem('yht-admin-token')||''}`}})
      if(!response.ok)throw new Error((await response.json().catch(()=>null))?.message||'二维码生成失败，请重试。')
      const link=document.createElement('a');link.href=URL.createObjectURL(await response.blob());link.download=version==='release'?'签到抽奖小程序码.png':'签到抽奖小程序码_体验版.png';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
    }catch(cause){setError((cause as Error).message)}finally{setLoading('')}
  }
  return <>
    <section className="ops-card"><h3>扫码直达小程序</h3><p className="field-note">现场打印正式版小程序码。小程序发布前，用体验版给有体验权限的微信测试。</p>{error&&<Alert type="error" title={error}/>}<div className="button-row"><ActionButton type="button" className="a-primary" disabled={!!loading} onClick={()=>void code('release')}><QrCode size={16}/>{loading==='release'?'正在生成…':'下载正式版小程序码'}</ActionButton><ActionButton type="button" className="a-secondary" disabled={!!loading} onClick={()=>void code('trial')}>{loading==='trial'?'正在生成…':'下载体验版'}</ActionButton></div><p className="field-note">页面路径：pages/lottery/index?scene={event.scene}</p></section>
    <section className="ops-card"><h3>活动内容</h3><div className="lot-form"><label className="admin-field"><span>活动名称</span><TextInput disabled={!editable} maxLength={80} value={title} onChange={e=>setTitle(e.target.value)}/></label><label className="admin-field"><span>副标题（时间、地点）</span><TextInput disabled={!editable} maxLength={200} value={config.subtitle} onChange={e=>setConfig({...config,subtitle:e.target.value})}/></label><label className="admin-field"><span>预约推荐文字</span><TextInput disabled={!editable} maxLength={200} value={config.promotion} onChange={e=>setConfig({...config,promotion:e.target.value})}/></label><label className="admin-field lot-wide"><span>活动说明</span><TextArea disabled={!editable} rows={4} maxLength={2000} value={config.notice} onChange={e=>setConfig({...config,notice:e.target.value})}/></label></div>
      <div className="lot-toggles"><label className="lot-switch"><Switch disabled={!editable} checked={enabled} onChange={setEnabled}/>启用活动</label>{toggles.map(([key,label])=><label className="lot-switch" key={key}><Switch disabled={!editable} checked={!!config[key]} onChange={value=>setConfig({...config,[key]:value})}/>{label}</label>)}</div>
      {editable&&<ActionButton type="button" className="a-primary" disabled={busy||!title.trim()} onClick={()=>void run('','PUT',{revision:event.revision,title,enabled,...config},'活动设置已保存。')}><Save size={15}/>保存设置</ActionButton>}</section>
  </>
}
