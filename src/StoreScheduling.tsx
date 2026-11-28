import {useEffect,useState,type ReactNode} from 'react'
import {Alert,InputNumber,Modal,Radio,Tag} from 'antd'
import {CalendarDays,Clock3,Pencil,Plus,RefreshCw,Trash2} from 'lucide-react'
import {api,dateInput} from './api'
import type {Rules} from './types'
import {ActionButton,SelectInput} from './components/AdminControls'
import ClosedDatesEditor,{closedDates,invalidClosedDate} from './components/ClosedDatesEditor'
import {ScheduleDatePicker,ScheduleTimePicker} from './components/SchedulePickers'
import './store-scheduling.css'

export type ScheduleOverride={bookingDate:string;startTime:string;capacity:number;closed:boolean}
type Draft={date:string;time:string;capacity:number|null;closed:boolean}
type Props={sid:string;section:string;rules:Rules;overrides:ScheduleOverride[];onRulesSaved:(rules:Rules)=>void;onOverridesChange:(rows:ScheduleOverride[])=>void;notify:(message:string)=>void}

function Field({label,children}:{label:string;children:ReactNode}){return <label className="admin-field"><span>{label}</span>{children}</label>}
function startTimes(rules:Rules){
  const minutes=(value:string)=>{const [hour,minute]=value.split(':').map(Number);return hour*60+minute}
  const result:string[]=[]
  if(![15,30,60].includes(rules.interval))return result
  for(let minute=minutes(rules.opens);minute<minutes(rules.closes);minute+=rules.interval)result.push(`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`)
  return result
}
const sameKey=(a:ScheduleOverride,b:ScheduleOverride)=>a.bookingDate===b.bookingDate&&a.startTime===b.startTime
const scopeLabel=(time:string)=>time==='*'?'全天':`${time} 开始时段`
const expected=(row:ScheduleOverride)=>({expectedCapacity:row.capacity,expectedClosed:row.closed})
const numericRules=[
  ['capacity','每时段人数名额',1,100],['advanceDays','提前可约天数',1,90],['minLeadMinutes','最短提前分钟',0,1440],
  ['cancelHours','自助取消 / 改约提前小时',0,72],['maxHeadcount','每笔最多同行人数',1,20],
  ['phoneOpenLimit','同电话最多未结束笔数',1,20],['remindMinutes','到店前提醒分钟',1,1440],
] as const

export default function StoreScheduling({sid,section,rules,overrides,onRulesSaved,onOverridesChange,notify}:Props){
  const [draftRules,setDraftRules]=useState<Rules>(()=>structuredClone(rules))
  const initial=():Draft=>({date:dateInput(1),time:'*',capacity:rules.capacity,closed:false})
  const [draft,setDraft]=useState<Draft>(initial),[editing,setEditing]=useState<ScheduleOverride|null>(null)
  const [deleting,setDeleting]=useState<ScheduleOverride|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>setDraftRules(structuredClone(rules)),[rules])
  const path=`/api/admin/stores/${sid}`
  const allowed=startTimes(rules),ruleTimes=startTimes(draftRules),restDays=closedDates(rules.closedDates)
  const others=overrides.filter(row=>!editing||!sameKey(row,editing))
  const sameDay=others.filter(row=>row.bookingDate===draft.date)
  const conflict=restDays.includes(draft.date)?'该日期已在预约规则中设为整日休店。请先移除并保存休店日期，再添加临时安排。'
    :sameDay.some(row=>row.startTime===draft.time)?'该日期和时段已有安排，请编辑列表中的原记录，不要重复新增。'
    :sameDay.some(row=>draft.time==='*'||row.startTime==='*')?'该日的全天安排与具体时段不能同时设置。请先删除冲突记录，或直接编辑已有安排。':''
  const newRestConflicts=closedDates(draftRules.closedDates).filter(day=>!restDays.includes(day)&&overrides.some(row=>row.bookingDate===day))
  const invalidTimes=overrides.filter(row=>row.startTime!=='*'&&!ruleTimes.includes(row.startTime))
  const rulesConflict=newRestConflicts.length?`${newRestConflicts.join('、')} 已有临时安排，请先在「临时安排」删除这些日期的记录，再设置整日休店。`
    :invalidTimes.length?'修改后的营业时间或间隔不包含部分已保存的临时开始时段。请先调整或删除相关临时安排。':''
  const rulesDirty=JSON.stringify(rules)!==JSON.stringify(draftRules)
  const legacyIssue=(row:ScheduleOverride)=>restDays.includes(row.bookingDate)?'与整日休店重复，当前按休店规则停约'
    :overrides.some(other=>!sameKey(row,other)&&other.bookingDate===row.bookingDate&&(row.startTime==='*'||other.startTime==='*'))?'全天与具体时段重叠，关闭设置优先'
    :row.startTime!=='*'&&!allowed.includes(row.startTime)?'开始时段已不在营业规则内':''

  function reset(){setEditing(null);setDraft(initial());setError('')}
  function edit(row:ScheduleOverride){setEditing({...row});setDraft({date:row.bookingDate,time:row.startTime,capacity:row.capacity,closed:row.closed});setError('')}
  async function reload(){onOverridesChange(await api<ScheduleOverride[]>(`${path}/slots`))}
  async function refresh(){setBusy(true);setError('');try{await reload()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  async function saveRules(){
    setError('')
    const invalid=invalidClosedDate(draftRules.closedDates)
    if(invalid){setError(`休店日期 ${invalid} 无效，请重新选择日期。`);return}
    if(rulesConflict){setError(rulesConflict);return}
    if(!draftRules.opens||!draftRules.closes||draftRules.opens>=draftRules.closes){setError('营业结束时间必须晚于开始时间。');return}
    for(const [key,label,min,max] of numericRules)if(!Number.isInteger(draftRules[key])||draftRules[key]<min||draftRules[key]>max){setError(`${label}应为 ${min} 至 ${max} 的整数。`);return}
    setBusy(true)
    try{onRulesSaved(await api<Rules>(`${path}/rules`,{method:'PUT',body:JSON.stringify({...draftRules,closedDates:closedDates(draftRules.closedDates)})}));notify('预约规则已保存。')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function saveOverride(){
    setError('')
    if(!draft.date){setError('请先选择安排日期。');return}
    if(conflict){setError(conflict);return}
    if(draft.time!=='*'&&!allowed.includes(draft.time)){setError('请选择本店营业时间内的有效开始时段。');return}
    if(draft.capacity===null||!Number.isInteger(draft.capacity)||draft.capacity<0||draft.capacity>100){setError('覆盖名额应为 0 至 100 的整数。');return}
    setBusy(true)
    try{
      await api(`${path}/slots`,{method:'PUT',body:JSON.stringify({...draft,...(editing?{originalDate:editing.bookingDate,originalTime:editing.startTime,...expected(editing)}:{createOnly:true})})})
      setEditing(null);setDraft(initial());notify(editing?'临时安排已更新，原日期 / 时段记录已替换。':'临时安排已添加。')
      try{await reload()}catch{setError('安排已保存，但列表刷新失败。请点击「刷新列表」核对，勿重复新增。')}
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function remove(){
    if(!deleting)return
    const row=deleting;setBusy(true);setError('')
    try{
      await api(`${path}/slots`,{method:'DELETE',body:JSON.stringify({date:row.bookingDate,time:row.startTime,...expected(row)})})
      setDeleting(null);if(editing&&sameKey(row,editing))reset();notify('临时安排已删除；其他规则和已有预约保留。')
      try{await reload()}catch{setError('安排已删除，但列表刷新失败。请点击「刷新列表」核对。')}
    }catch(e){setError((e as Error).message);setDeleting(null)}finally{setBusy(false)}
  }

  return <div className="store-scheduling">
    {error&&<Alert type="error" showIcon title={error} closable onClose={()=>setError('')}/>}
    {section==='rules'?<>
      <div className="card-heading"><div><h3>预约时段与名额</h3><p>日常营业规则；休店日期表示整日暂停，短时调整请使用「临时安排」。</p></div><ActionButton type="button" className="a-primary" disabled={busy||!!rulesConflict} onClick={()=>void saveRules()}>{busy?'保存中…':'保存预约规则'}</ActionButton></div>
      {rulesConflict&&<Alert type="warning" showIcon title={rulesConflict}/>}
      <div className="settings-rule-fields">
        <Field label="开始营业"><ScheduleTimePicker label="开始营业" value={draftRules.opens} disabled={busy} onChange={opens=>setDraftRules({...draftRules,opens})}/></Field>
        <Field label="结束营业"><ScheduleTimePicker label="结束营业" value={draftRules.closes} disabled={busy} onChange={closes=>setDraftRules({...draftRules,closes})}/></Field>
        <Field label="开始时段间隔"><SelectInput aria-label="开始时段间隔" disabled={busy} value={draftRules.interval} onChange={e=>setDraftRules({...draftRules,interval:Number(e.target.value)})}>{[15,30,60].map(v=><option key={v} value={v}>{v} 分钟</option>)}</SelectInput></Field>
        {numericRules.map(([key,label,min,max])=><Field key={key} label={label}><InputNumber aria-label={label} disabled={busy} min={min} max={max} precision={0} value={draftRules[key]} onChange={value=>setDraftRules({...draftRules,[key]:value??0})}/></Field>)}
        <ClosedDatesEditor value={draftRules.closedDates} disabled={busy} onChange={dates=>setDraftRules({...draftRules,closedDates:dates})}/>
      </div>
      <div className="admin-note">已有预约占用的名额不能直接减少至不足。移除休店日期后仍按其他已保存安排执行，不会修改或取消已有预约。</div>
    </>:<>
      <div className="card-heading"><div><h3>临时安排</h3><p>按天调整人数，或选择一个预约开始时段暂停 / 调整名额。与整日休店互斥，避免保存后不生效。</p></div><ActionButton type="button" className="a-secondary" disabled={busy} onClick={reset}><Plus size={15}/>新增安排</ActionButton></div>
      {rulesDirty&&<Alert type="info" showIcon title="预约规则有未保存的修改。此处按已保存的营业时间和休店日期设置，请先保存规则后再安排。"/>}
      <div className="schedule-body">
        <section className="schedule-form" aria-label="临时安排编辑">
          <div className="schedule-section-heading"><h4>{editing?'编辑临时安排':'新增临时安排'}</h4>{editing&&<Tag color="processing">修改后替换原记录</Tag>}</div>
          {editing&&<p className="field-note">原安排：{editing.bookingDate} · {scopeLabel(editing.startTime)}。变更日期或时间不会留下旧记录。</p>}
          <Field label="安排日期"><ScheduleDatePicker label="安排日期" value={draft.date} disabled={busy} onChange={date=>setDraft({...draft,date})}/></Field>
          <Field label="调整范围"><Radio.Group optionType="button" buttonStyle="solid" aria-label="调整范围" value={draft.time==='*'?'day':'slot'} disabled={busy} onChange={e=>setDraft({...draft,time:e.target.value==='day'?'*':allowed[0]||''})} options={[{value:'day',label:<><CalendarDays size={15}/>全天</>},{value:'slot',label:<><Clock3 size={15}/>指定开始时段</>}]}/></Field>
          {draft.time!=='*'&&<Field label="预约开始时间"><ScheduleTimePicker label="预约开始时间" value={draft.time} disabled={busy} allowed={allowed} onChange={time=>setDraft({...draft,time})}/></Field>}
          <p className="field-note">{draft.time==='*'?'作用于该日所有预约开始时段，不影响其他日期。':`仅作用于所选开始时段，不代表从此时起整天停约。营业时间 ${rules.opens}–${rules.closes}，间隔 ${rules.interval} 分钟。`}</p>
          <Field label="安排方式"><Radio.Group aria-label="安排方式" disabled={busy} value={draft.closed?'closed':'capacity'} onChange={e=>setDraft({...draft,closed:e.target.value==='closed'})} options={[{value:'closed',label:'暂停新申请'},{value:'capacity',label:'调整可约人数'}]}/></Field>
          {!draft.closed&&<Field label="覆盖名额（每个开始时段）"><InputNumber aria-label="覆盖名额" disabled={busy} min={0} max={100} precision={0} value={draft.capacity} onChange={capacity=>setDraft({...draft,capacity})}/></Field>}
          {conflict&&<Alert type="warning" showIcon title={conflict}/>}
          <div className="schedule-form-actions"><ActionButton type="button" className="a-primary" disabled={busy||!!conflict||!draft.date} onClick={()=>void saveOverride()}>{busy?'处理中…':editing?'保存修改':'添加临时安排'}</ActionButton>{editing&&<ActionButton type="button" className="a-secondary" disabled={busy} onClick={reset}>取消编辑</ActionButton>}</div>
          <p className="field-note">可提前安排未来一年；顾客仍只能在「提前可约天数」范围内预约。保存时会检查已有预约人数。</p>
        </section>
        <section className="schedule-list" aria-label="已保存的临时安排">
          <div className="schedule-section-heading"><h4>已保存的临时安排 <small>{overrides.length} 条</small></h4><ActionButton type="button" className="a-link" disabled={busy} onClick={()=>void refresh()}><RefreshCw size={14}/>刷新列表</ActionButton></div>
          {overrides.some(row=>legacyIssue(row))&&<Alert type="warning" showIcon title="已有安排存在重叠。历史数据已保留，关闭设置优先执行；请删除重复项或修改为不冲突的日期 / 时段。"/>}
          {restDays.length>0&&<div className="schedule-rest-days"><strong>已保存的整日休店</strong><span>{restDays.join('、')}</span><small>在「预约规则 → 休店日期」中移除并保存，不在下方临时列表内。</small></div>}
          <div className="schedule-list-scroll">{overrides.length?overrides.map(row=><article key={`${row.bookingDate}/${row.startTime}`} className={`schedule-row${editing&&sameKey(row,editing)?' is-editing':''}`} data-schedule-key={`${row.bookingDate}/${row.startTime}`}>
            <div className="schedule-row-info"><strong>{row.bookingDate}</strong><span>{scopeLabel(row.startTime)}</span><Tag color={row.closed||row.capacity===0?'warning':'success'}>{row.closed?'暂停新申请':`${row.capacity} 位 / 时段`}</Tag>{legacyIssue(row)&&<small className="schedule-row-warning">{legacyIssue(row)}</small>}</div>
            <div className="schedule-row-actions"><ActionButton type="button" className="a-secondary" disabled={busy} aria-label={`编辑 ${row.bookingDate} ${scopeLabel(row.startTime)}`} onClick={()=>edit(row)}><Pencil size={14}/>编辑</ActionButton><ActionButton type="button" className="a-danger" disabled={busy} aria-label={`删除 ${row.bookingDate} ${scopeLabel(row.startTime)}`} onClick={()=>{setError('');setDeleting({...row})}}><Trash2 size={14}/>删除</ActionButton></div>
          </article>):<div className="schedule-empty"><CalendarDays size={28}/><p>暂无临时安排，按已保存的日常规则开放预约。</p></div>}</div>
        </section>
      </div>
      <div className="admin-note">全天安排与该日具体时段安排不可叠加；整日休店与临时安排不可重复。删除后回到日常规则及仍保留的安排，不会删除预约。</div>
    </>}
    <Modal open={!!deleting} title="删除临时安排？" onCancel={()=>!busy&&setDeleting(null)} centered closable={!busy} maskClosable={!busy} footer={<><ActionButton type="button" className="a-secondary" disabled={busy} onClick={()=>setDeleting(null)}>保留安排</ActionButton><ActionButton type="button" className="a-danger" disabled={busy} onClick={()=>void remove()}>{busy?'删除中…':'确认删除'}</ActionButton></>}>
      <p>{deleting?.bookingDate} · {deleting&&scopeLabel(deleting.startTime)} · {deleting?.closed?'暂停新申请':`${deleting?.capacity} 位 / 时段`}</p>
      <p>仅移除这条临时安排，恢复已保存的日常规则及其他安排。已有预约、整日休店和其他日期不会被删除。</p>
      <Alert type="info" showIcon title="若删除会让剩余名额少于已有预约人数，系统将拒绝删除并保留原安排。"/>
    </Modal>
  </div>
}
