import { Alert, Popover } from 'antd'
import { displayTime } from '../api'

export type MemberSourceSync = { enabled:boolean; state:string; lastSuccess?:string; lastAttempt?:string; stale?:boolean; historyComplete?:boolean; intervalSeconds?:number; priorityQueued?:boolean }
export type MemberSourceInfo = { dataSource?:'KU52'|'LOCAL'; localMaintenanceEnabled?:boolean; sourceSync?:MemberSourceSync }
export function memberSourcePollDelay(info:MemberSourceInfo|null|undefined){
  const sync=info?.sourceSync
  return sync?.enabled&&(sync.priorityQueued||sync.state==='WAITING'||sync.state==='SYNCING')?2000:15000
}

export default function MemberSourceStatus({info,compact=false}:{info:MemberSourceInfo;compact?:boolean}) {
  if(info.dataSource!=='KU52'&&!info.sourceSync?.enabled)return null
  const sync=info.sourceSync
  const states:Record<string,string>={
    NOT_CONFIGURED:'酷鼠查询尚未配置，不能据此认定客户没有余额或消费。',
    PHONE_REQUIRED:'客户档案缺少手机号，请先核对手机号再查询酷鼠。',
    LOGIN_REQUIRED:'酷鼠登录已失效，请管理员恢复授权登录后重试。',
    ERROR:'酷鼠本次查询未成功，保留上次成功同步的数据。',
    NO_MATCH:'酷鼠尚未匹配到此手机号，请核对客户手机号与会员资料。',
    WAITING:'已请求酷鼠查询，等待后台同步任务处理。',
    SYNCING:'正在从酷鼠同步会员卡和消费记录。',
    READY:sync?.stale?'酷鼠数据更新有延迟，当前显示上次成功同步的数据。':'当前显示酷鼠最近一次成功同步的数据。',
  }
  const warning=!sync?.enabled||sync.stale||['LOGIN_REQUIRED','ERROR','NO_MATCH','PHONE_REQUIRED'].includes(sync.state)
  const title=sync?.priorityQueued&&!['NOT_CONFIGURED','PHONE_REQUIRED','LOGIN_REQUIRED'].includes(sync.state)?'已优先安排酷鼠查询，已有数据仍可查看。':states[sync?.state||'NOT_CONFIGURED']||'正在核对酷鼠查询状态。'
  const description=<>
    {info.dataSource==='KU52'&&<div>当前以酷鼠为记账来源，本地独立记账暂未启用。刷新会请求后台更新，不会在酷鼠充值或扣款。</div>}
    {sync?.lastSuccess&&<div>源数据更新时间：{displayTime(sync.lastSuccess)}。页面自动刷新不等于酷鼠已同步完成。</div>}
    {sync?.lastSuccess&&sync.historyComplete===false&&<div>当前仅包含已取得的消费记录，不代表完整历史；日期仅用于过滤已有记录。</div>}
  </>
  if(compact)return <Alert className='member-source-status is-compact' type={warning?'warning':'info'} showIcon title={<div className='member-source-heading'><span>{title}</span><Popover trigger='click' title='数据来源与同步说明' content={<div className='member-source-explanation'>{description}</div>}><button type='button' className='member-source-explain-button' aria-label='查看数据来源与同步说明'>说明</button></Popover></div>} description={sync?.lastSuccess?<span>源数据更新：{displayTime(sync.lastSuccess)}{sync.historyComplete===false?' · 非完整历史':''}</span>:undefined}/>
  return <Alert className='member-source-status' type={warning?'warning':'info'} showIcon title={title} description={description}/>
}
