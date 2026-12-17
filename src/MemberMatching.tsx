import {useEffect,useRef,useState} from 'react'
import {Alert,Checkbox,Drawer,Radio,Tag} from 'antd'
import {Search,ShieldCheck} from 'lucide-react'
import {api,displayTime} from './api'
import {ActionButton,TextArea,TextInput} from './components/AdminControls'
import type {Ctx} from './Admin'
import type {Row} from './types'
import './member-matching.css'

type Candidate={identityId:string;name:string;phone:string;lastLoginAt:string;alreadyLinked:boolean;rules:string[];conflictingProfiles:boolean;automatic:boolean;canLink:boolean;canRememberPhone:boolean;blockReason:string;previewToken:string}
type Preview={customerId:string;name:string;memberVerified:boolean;evidence:{originalPhone:string;contactPhone:string;normalizedPhone:string;needsReview:boolean;aliases:{phone:string;verifiedAt:string;verificationNote:string}[]};candidates:Candidate[];message:string}
type Query={phone:string;name:string;memberNumber:string}
const rules:Record<string,string>={EXISTING_LINK:'已有关联',EXACT_PHONE:'完整号码一致',NORMALIZED_PHONE:'号码标准化一致',MARKED_PHONE:'历史号码含感叹号',VERIFIED_PHONE:'已核实备用号码',MEMBER_NUMBER_AND_NAME:'完整会员号／卡号＋姓名'}

export default function MemberMatching({ctx,customer,onClose,onLinked}:{ctx:Ctx;customer:Row;onClose:()=>void;onLinked:()=>void}){
  const [query,setQuery]=useState<Query>({phone:'',name:customer.name||'',memberNumber:''})
  const [preview,setPreview]=useState<Preview|null>(null),[evidence,setEvidence]=useState<Preview['evidence']|null>(null)
  const [selected,setSelected]=useState(''),[reason,setReason]=useState(''),[verified,setVerified]=useState(false),[remember,setRemember]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const generation=useRef(0),alive=useRef(true),sending=useRef(false)
  const path=`/api/admin/customers/${encodeURIComponent(customer.id)}/member-matching`
  const chosen=preview?.candidates.find(row=>row.identityId===selected)
  function invalidate(next:Query){generation.current++;setQuery(next);setPreview(null);setSelected('');setVerified(false);setRemember(false);setError('')}
  async function match(input=query){
    if(sending.current)return
    const turn=++generation.current;setBusy(true);setError('');setPreview(null);setSelected('');setVerified(false);setRemember(false)
    try{
      const next=await api<Preview>(path+'/preview',{method:'POST',body:JSON.stringify(input)})
      if(alive.current&&turn===generation.current){setPreview(next);setEvidence(next.evidence);if(next.candidates.length===1&&next.candidates[0].canLink)setSelected(next.candidates[0].identityId)}
    }catch(cause){if(alive.current&&turn===generation.current)setError((cause as Error).message)}
    finally{if(alive.current&&turn===generation.current)setBusy(false)}
  }
  useEffect(()=>{alive.current=true;void match();return()=>{alive.current=false;generation.current++}},[])
  async function confirm(){
    if(sending.current||busy||!chosen?.canLink||!verified||reason.trim().length<8)return
    sending.current=true;setBusy(true);setError('')
    try{
      await api(path+'/confirm',{method:'POST',body:JSON.stringify({...query,identityId:chosen.identityId,previewToken:chosen.previewToken,verified,reason:reason.trim(),rememberPhone:remember&&chosen.canRememberPhone})})
      if(alive.current){ctx.notify('会员关联已核实保存；原档案、卡、余额及消费记录未合并或搬移。客户重新进入小程序页面即可读取。');onLinked();onClose()}
    }catch(cause){if(alive.current){setError((cause as Error).message);setPreview(null);setSelected('');setVerified(false)}}
    finally{sending.current=false;if(alive.current)setBusy(false)}
  }
  async function removeAlias(phone:string){
    if(busy||!window.confirm('移除这条已核实备用号码？仅停用该号码的后续自动匹配，不删除会员资料或已有微信关联。'))return
    setBusy(true);setError('')
    try{await api(path+'/alias',{method:'DELETE',body:JSON.stringify({phone})});setBusy(false);await match()}
    catch(cause){if(alive.current){setError((cause as Error).message);setBusy(false)}}
  }
  return <Drawer title='会员匹配与关联' open size={780} rootClassName='member-matching-drawer' styles={{wrapper:{maxWidth:'100vw'}}} onClose={()=>{if(!busy)onClose()}} maskClosable={!busy} keyboard={!busy} closeIcon={busy?null:undefined}
    footer={<div className='member-matching-footer'><span>仅核实微信与档案的关系，不调整任何资金。</span><div className='button-row'><ActionButton className='a-secondary' disabled={busy} onClick={onClose}>关闭</ActionButton><ActionButton className='a-primary' disabled={busy||!chosen?.canLink||!verified||reason.trim().length<8} onClick={()=>void confirm()}><ShieldCheck size={15}/>{busy?'处理中…':'确认关联'}</ActionButton></div></div>}>
    <div className='member-matching-content'>
      <header><h3>{customer.name||'未命名客户'}</h3><p>客户编号：<code>{customer.customerNumber||customer.id}</code></p>{customer.externalId&&<p>原档案编号：<code>{customer.externalId}</code></p>}</header>
      <Alert type='info' showIcon title='这里匹配小程序微信账号，不查询酷鼠会员' description='查酷鼠储值卡和余额，请在当前档案点「会员余额」。微信关联需客户完成小程序登录及手机号授权；同名不能单独关联，异常或冲突须核对完整会员号／卡号和姓名，不自动合并档案。'/>
      {evidence&&<section aria-label='号码匹配证据' className='member-matching-evidence'><h4>当前档案号码</h4><dl><div><dt>原始导入号码</dt><dd>{evidence.originalPhone||'未记录'}</dd></div><div><dt>当前联系电话</dt><dd>{evidence.contactPhone||'尚未核实'}</dd></div><div><dt>标准化参考号码</dt><dd>{evidence.normalizedPhone||'无法自动识别'}</dd></div></dl>
        {evidence.needsReview&&<Alert type='warning' showIcon title='历史号码含异常标记，不能直接作为绑定凭据' description='保留感叹号及原始资料，需通过完整会员号／卡号与姓名核对，不会删除感叹号后自动认领。'/>}
        {!!evidence.aliases.length&&<div className='member-matching-aliases'><h4>已核实备用号码</h4>{evidence.aliases.map(alias=><div key={alias.phone}><span>{alias.phone}<small>{displayTime(alias.verifiedAt)} · {alias.verificationNote}</small></span><ActionButton className='a-link' disabled={busy} onClick={()=>void removeAlias(alias.phone)}>移除</ActionButton></div>)}</div>}
      </section>}
      <form className='member-matching-query' onSubmit={event=>{event.preventDefault();void match()}}>
        <h4>查找已授权的微信账号</h4>
        <label className='admin-field'><span>客户当前授权手机号</span><TextInput aria-label='客户当前授权手机号' value={query.phone} inputMode='tel' maxLength={100} placeholder='留空按当前档案号码查找；有变更时填写实际授权号码' disabled={busy} onChange={event=>invalidate({...query,phone:event.target.value})}/></label>
        <div className='member-matching-query-row'><label className='admin-field'><span>档案姓名</span><TextInput aria-label='匹配档案姓名' value={query.name} maxLength={80} disabled={busy} onChange={event=>invalidate({...query,name:event.target.value})}/></label>
        <label className='admin-field'><span>完整会员号／卡号／原档案编号</span><TextInput aria-label='完整会员号或卡号' value={query.memberNumber} maxLength={100} placeholder='号码不一致或异常时必填' disabled={busy} onChange={event=>invalidate({...query,memberNumber:event.target.value})}/></label></div>
        <ActionButton className='a-secondary' disabled={busy}><Search size={15}/>{busy?'核对中…':'匹配微信账号'}</ActionButton>
      </form>
      {error&&<Alert type='error' showIcon title={error}/>}
      {preview&&<section aria-label='微信匹配结果'><h4>匹配结果</h4><p>{preview.message}</p><Radio.Group className='member-matching-candidates' value={selected} onChange={event=>{setSelected(event.target.value);setVerified(false);setRemember(false)}}>
        {preview.candidates.map(row=><article key={row.identityId} className={row.identityId===selected?'is-selected':''}><Radio value={row.identityId} disabled={busy||!row.canLink}><strong>{row.name||'未完善称呼'} · {row.phone}</strong></Radio><small>最近登录 {displayTime(row.lastLoginAt)}{row.alreadyLinked?' · 已关联本档案':''}</small><div>{row.rules.map(rule=><Tag key={rule} color={rule==='MARKED_PHONE'?'warning':'default'}>{rules[rule]||rule}</Tag>)}{row.conflictingProfiles&&<Tag color='warning'>号码对应多份档案</Tag>}</div>{row.blockReason&&<p className='member-matching-block'>{row.blockReason}</p>}</article>)}
      </Radio.Group></section>}
      {chosen&&<section className='member-matching-confirm' aria-label='人工核实确认'><h4>核实后确认</h4><label className='admin-field'><span>核实依据（8～500 字）</span><TextArea aria-label='会员关联核实依据' value={reason} rows={3} maxLength={500} disabled={busy} placeholder='例如：客户本人到店，已核对完整会员卡及原登记姓名，确认该微信为本人使用。' onChange={event=>setReason(event.target.value)}/></label>
        <Checkbox checked={verified} disabled={busy} onChange={event=>setVerified(event.target.checked)}>已核实客户本人、所选微信账号和当前会员档案属于同一人</Checkbox>
        <Checkbox checked={remember} disabled={busy||!chosen.canRememberPhone} onChange={event=>setRemember(event.target.checked)}>保存为已核实备用号码，供以后唯一匹配使用</Checkbox>
        {!chosen.canRememberPhone&&<small>该号码还对应其他档案，不能作为自动匹配号码；本次只核实所选微信与当前档案的关系。</small>}
      </section>}
    </div>
  </Drawer>
}
