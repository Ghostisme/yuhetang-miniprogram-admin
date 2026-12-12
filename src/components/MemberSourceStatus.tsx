import { useEffect, useState } from 'react'
import { Alert, Popover, Tag } from 'antd'
import { displayTime } from '../api'
import { memberSourceView } from '../member-source-state'
import type {MemberSourceInfo} from '../member-source-state'
import './member-source-status.css'
export {memberSourcePollDelay,memberSourceActive,memberSourceView,memberSourceEmpty} from '../member-source-state'
export type {MemberSourceInfo,MemberSourceSync} from '../member-source-state'

export default function MemberSourceStatus({info,compact=false,checkedAt=0,requesting=false,readError=false}:{info:MemberSourceInfo;compact?:boolean;checkedAt?:number;requesting?:boolean;readError?:boolean}) {
  const view=memberSourceView(info),sync=info.sourceSync
  const [started,setStarted]=useState(()=>Date.now()),[now,setNow]=useState(()=>Date.now())
  useEffect(()=>{setStarted(Date.now());setNow(Date.now())},[view.active])
  useEffect(()=>{if(!view.active)return;const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer)},[view.active])
  if(info.dataSource!=='KU52'&&!info.sourceSync?.enabled)return null
  const seconds=Math.max(0,Math.floor((now-started)/1000)),elapsed=seconds<60?`${seconds} 秒`:`${Math.floor(seconds/60)} 分 ${seconds%60} 秒`
  const sourceDetails=<>
    <div>{view.detail}</div>
    {info.dataSource==='KU52'&&<div>当前以酷鼠为记账来源，本地独立记账暂未启用。刷新会请求后台更新，不会在酷鼠充值或扣款。</div>}
    {compact&&sync?.lastAttempt&&<div>上次开始查询：{displayTime(sync.lastAttempt)}</div>}
    {compact&&sync?.nextSyncAt&&<div>后台计划查询：{displayTime(sync.nextSyncAt)}</div>}
    {sync?.historyError&&<div>消费记录待核对原因：{sync.historyError==='SOURCE_ORDER_STATUS_UNKNOWN'?'酷鼠存在待识别的订单状态（例如“改单”）':sync.historyError}；原记录未清空。</div>}
    {sync?.lastSuccess&&sync.historyComplete===false&&<div>当前仅包含已取得的消费记录，不代表完整历史；日期仅用于过滤已有记录。</div>}
  </>
  const title=requesting?'正在提交查询请求…':view.title
  const shortDetail=view.phase==='READY'&&sync?.historyError?'会员卡余额已更新；消费流水待核对，保留原记录。':view.phase==='LOGIN_REQUIRED'?'需管理员恢复服务器登录后重试，继续等待不会取得新数据。':view.phase==='ERROR'?'保留上次数据，请检查同步服务或稍后重试。':view.phase==='NO_MATCH'?'请核对酷鼠登记的手机号，未匹配不代表余额为零。':view.phase==='PHONE_REQUIRED'?'请先补齐并核对客户手机号。':view.phase==='NOT_CONFIGURED'?'请联系管理员配置同步服务。':view.phase==='UNKNOWN'?view.detail:''
  const description=<div className='member-source-progress' data-phase={view.phase}>
    {(requesting||!compact||shortDetail)&&<p>{requesting?'正在请求后台接收任务，尚不能视为已开始同步。':compact?shortDetail:view.detail}</p>}
    {!requesting&&view.active&&<div className='member-source-stage' aria-label='同步进度'>
      <Tag color={view.phase==='WAITING'?'processing':'success'}>{view.phase==='WAITING'?'当前：已排队':'已接收'}</Tag><span aria-hidden>→</span>
      <Tag color={view.phase==='SYNCING'?'processing':'default'}>{view.phase==='SYNCING'?'当前：同步中':'同步'}</Tag><span aria-hidden>→</span><Tag>完成</Tag>
      <span className='member-source-elapsed'>本页已等待 {elapsed}</span>
    </div>}
    {view.active&&!requesting&&seconds>=30&&<p className='member-source-slow'>{seconds>=120?'已超过 2 分钟未取得新结果，请管理员检查同步任务和酷鼠连接。':'等待较久，尚未取得新结果；可能仍在排队或源系统响应较慢。'}可关闭窗口稍后查看，不会取消后台任务；不需要重复提交。</p>}
    <div className='member-source-times'>
      {checkedAt>0&&<span className='member-source-check-time'>状态检查：{new Date(checkedAt).toLocaleTimeString('zh-CN',{hour12:false})}</span>}
      {!compact&&sync?.lastAttempt&&<span>上次开始查询：{displayTime(sync.lastAttempt)}</span>}
      <span>会员卡更新：{sync?.lastSuccess?displayTime(sync.lastSuccess):'尚无成功结果'}</span>
      {sync?.historyState&&<span>消费记录更新：{sync.historyLastSuccess?displayTime(sync.historyLastSuccess):'尚无成功结果'}{sync.historyError?'（本次待核对）':''}</span>}
      {!compact&&!view.active&&sync?.nextSyncAt&&view.phase!=='READY'&&<span>后台计划重查：{displayTime(sync.nextSyncAt)}</span>}
    </div>
    {readError&&<p className='member-source-slow'>最近一次状态检查失败，上述状态可能未更新；已保留之前的数据，请检查网络后重试。</p>}
    {!compact&&<div className='member-source-explanation'>
      {sync?.historyError&&<div>消费记录待核对原因：{sync.historyError==='SOURCE_ORDER_STATUS_UNKNOWN'?'酷鼠存在待识别的订单状态（例如“改单”）':sync.historyError}；原记录未清空。</div>}
      {view.phase==='ERROR'&&sync?.lastError&&<div>同步诊断代码：{sync.lastError}</div>}
      {info.dataSource==='KU52'&&<div>当前以酷鼠为记账来源，本地独立记账暂未启用。刷新会请求后台更新，不会在酷鼠充值或扣款。</div>}
      {sync?.lastSuccess&&sync.historyComplete===false&&<div>当前仅包含已取得的消费记录，不代表完整历史；日期仅用于过滤已有记录。</div>}
    </div>}
  </div>
  return <Alert className={`member-source-status${compact?' is-compact':''}`} type={view.warning||readError?'warning':view.phase==='READY'?'success':'info'} showIcon
    title={<div className='member-source-heading'><span>{title}</span>{compact&&<Popover trigger='click' title='数据来源与同步说明' content={<div className='member-source-explanation'>{sourceDetails}</div>}><button type='button' className='member-source-explain-button' aria-label='查看数据来源与同步说明'>说明</button></Popover>}</div>}
    description={description}/>
}
