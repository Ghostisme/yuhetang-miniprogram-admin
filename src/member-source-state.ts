export type MemberSourceSync = {
  enabled:boolean;state:string;lastSuccess?:string;lastAttempt?:string;nextSyncAt?:string;
  stale?:boolean;historyComplete?:boolean;intervalSeconds?:number;priorityQueued?:boolean
  lastError?:string;historyState?:string;historyError?:string;historyLastSuccess?:string
}
export type MemberSourceInfo = {dataSource?:'KU52'|'LOCAL';localMaintenanceEnabled?:boolean;sourceSync?:MemberSourceSync}
export type MemberSourcePhase = 'WAITING'|'SYNCING'|'READY'|'LOGIN_REQUIRED'|'ERROR'|'NO_MATCH'|'PHONE_REQUIRED'|'NOT_CONFIGURED'|'UNKNOWN'

export function memberSourcePhase(info:MemberSourceInfo|null|undefined):MemberSourcePhase {
  const sync=info?.sourceSync
  if(!sync?.enabled)return 'NOT_CONFIGURED'
  if(sync.state==='SYNCING')return 'SYNCING'
  // A successful refresh request may queue a new attempt while the stored
  // state still describes the previous one. Do not confuse these two attempts.
  if(sync.priorityQueued&& !['NOT_CONFIGURED','PHONE_REQUIRED'].includes(sync.state))return 'WAITING'
  return ['WAITING','READY','LOGIN_REQUIRED','ERROR','NO_MATCH','PHONE_REQUIRED','NOT_CONFIGURED'].includes(sync.state)
    ?sync.state as MemberSourcePhase:'UNKNOWN'
}
export function memberSourceActive(info:MemberSourceInfo|null|undefined){
  return ['WAITING','SYNCING'].includes(memberSourcePhase(info))
}
export function memberSourcePollDelay(info:MemberSourceInfo|null|undefined){return memberSourceActive(info)?2000:15000}

export function memberSourceView(info:MemberSourceInfo|null|undefined){
  const phase=memberSourcePhase(info),sync=info?.sourceSync
  const historyDeferred=!!sync?.historyError
  const balanceMismatch=sync?.lastError==='SOURCE_TOTAL_MISMATCH'
  const storeUnmapped=sync?.lastError==='SOURCE_STORE_UNMAPPED'
  const priorFailure=phase==='WAITING'&&sync?.priorityQueued&&['LOGIN_REQUIRED','ERROR','NO_MATCH'].includes(sync.state)
  const titles:Record<MemberSourcePhase,string>={
    NOT_CONFIGURED:'无法查询：酷鼠同步尚未配置',
    PHONE_REQUIRED:'无法查询：客户档案缺少手机号',
    LOGIN_REQUIRED:'查询已中止：酷鼠登录失效',
    ERROR:storeUnmapped?'酷鼠会员卡归属未匹配':balanceMismatch?'酷鼠账户总额与储值卡明细不一致':'本次查询未成功',
    NO_MATCH:'酷鼠未匹配到该客户',
    WAITING:priorFailure?'重新查询已排队，尚未开始':'查询已排队，等待后台接收',
    SYNCING:'后台正在同步酷鼠数据',
    READY:sync?.stale?'显示上次同步数据，尚未取得最新结果':historyDeferred?'会员卡余额已更新，消费记录待核对':'酷鼠数据同步成功',
    UNKNOWN:'暂时无法确认同步状态',
  }
  const details:Record<MemberSourcePhase,string>={
    NOT_CONFIGURED:'请联系管理员配置同步服务。当前没有发起有效的酷鼠查询。',
    PHONE_REQUIRED:'请先核对并补齐客户手机号，再重新查询。',
    LOGIN_REQUIRED:'最近一次查询已中止，当前没有正在执行的同步。请管理员更新服务器保存的酷鼠登录状态后重试；仅在电脑浏览器登录不会自动恢复服务器连接。',
    ERROR:storeUnmapped?'酷鼠已查到档案，但至少一张卡的归属无法识别。本次余额未更新，也不代表该客户没有会员卡或余额。请由总部核对来源归属后重试。':balanceMismatch?'酷鼠会员账户总额与储值卡明细合计不一致。本次余额未更新，页面保留上次成功数据；请先核对酷鼠当前账户及逐卡余额，再重试同步。':'未取得本次查询结果，已保留上次成功的数据。请检查同步服务或稍后重试。',
    NO_MATCH:'请核对该客户在酷鼠登记的手机号。未匹配不代表余额为零。',
    WAITING:priorFailure&&sync?.state==='LOGIN_REQUIRED'
      ?'上一轮因酷鼠登录失效中止。本次重试已入队；若管理员尚未恢复服务器登录，重试仍无法成功。'
      :'查询已进入后台队列，尚未取得新结果。可以关闭此窗口，后台任务不会因此取消。',
    SYNCING:'后台已接收任务，正在读取并核对会员卡余额及本次可取得的消费记录。可以关闭此窗口，稍后再看结果。',
    READY:historyDeferred?'会员卡余额已独立核对更新。部分消费流水状态或内容待核实，已保留之前的消费记录；不会将未知状态当成正常消费或退款。':'当前展示最近一次成功同步的结果，是否最新请查看源数据更新时间。',
    UNKNOWN:'尚未取得可识别的后台状态，请重新检查；不要据此判断余额为零。',
  }
  return {phase,title:titles[phase],detail:details[phase],active:phase==='WAITING'||phase==='SYNCING',
    warning:!['READY','WAITING','SYNCING'].includes(phase)||!!sync?.stale||historyDeferred,
    button:phase==='WAITING'||phase==='SYNCING'?'检查进度':phase==='LOGIN_REQUIRED'||phase==='ERROR'?'重试查询':'更新酷鼠数据'}
}

export function memberSourceEmpty(info:MemberSourceInfo,kind:'wallet'|'consumption'){
  const view=memberSourceView(info)
  const noun=kind==='wallet'?'会员余额':'消费记录'
  if(view.phase==='READY'&&kind==='consumption'&&info.sourceSync?.historyError)return {title:'消费记录暂待核对',detail:'消费流水本次未更新，会员卡余额可独立同步。请核对源订单状态后重试，未显示不代表没有消费。'}
  if(view.phase==='READY')return {title:kind==='wallet'?'本次查询未发现储值卡':'当前筛选下暂无已同步消费记录',
    detail:kind==='wallet'?'这是最近一次成功查询的结果，请结合源数据更新时间核对。':'请调整日期或门店筛选。这里只展示已取得的记录，不代表完整消费历史。'}
  return {title:view.active?(view.phase==='WAITING'?`${noun}查询已排队`:`正在同步${noun}`):view.title,detail:view.detail}
}
