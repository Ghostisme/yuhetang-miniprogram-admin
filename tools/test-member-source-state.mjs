import assert from 'node:assert/strict'
import test from 'node:test'
import {memberSourcePhase,memberSourceView,memberSourceEmpty,memberSourcePollDelay} from '../src/member-source-state.ts'

const info=(state,extra={})=>({dataSource:'KU52',sourceSync:{enabled:true,state,...extra}})
test('login failure is terminal, never described as waiting or an empty balance',()=>{
  const failed=info('LOGIN_REQUIRED')
  assert.equal(memberSourcePhase(failed),'LOGIN_REQUIRED')
  assert.equal(memberSourceView(failed).active,false)
  assert.match(memberSourceView(failed).title,/已中止/)
  assert.doesNotMatch(memberSourceEmpty(failed,'wallet').title,/待查询|排队|暂无储值卡/)
  assert.equal(memberSourcePollDelay(failed),15000)
})
test('an accepted retry is distinguished from the prior failed attempt',()=>{
  const retry=info('LOGIN_REQUIRED',{priorityQueued:true})
  assert.equal(memberSourcePhase(retry),'WAITING')
  assert.equal(memberSourcePollDelay(retry),2000)
  assert.match(memberSourceView(retry).title,/重新查询已排队/)
  assert.match(memberSourceView(retry).detail,/上一轮.*登录失效/)
})
test('queue, active worker and completed snapshot remain distinct',()=>{
  for(const state of ['WAITING','SYNCING']){
    assert.equal(memberSourceView(info(state)).active,true)
    assert.equal(memberSourceView(info(state)).button,'检查进度')
    assert.equal(memberSourcePollDelay(info(state)),2000)
  }
  assert.match(memberSourceView(info('WAITING')).title,/等待后台接收/)
  assert.match(memberSourceView(info('SYNCING')).title,/正在同步/)
  assert.equal(memberSourceView(info('READY')).active,false)
  assert.match(memberSourceEmpty(info('READY'),'wallet').title,/未发现储值卡/)
})
test('refresh queued after a previous success is not mistaken for another success',()=>{
  const queued=info('READY',{priorityQueued:true,lastSuccess:'2026-12-01T08:00:00+08:00'})
  assert.equal(memberSourcePhase(queued),'WAITING')
  assert.doesNotMatch(memberSourceView(queued).title,/同步成功/)
})
test('unconfigured and missing-phone states do not display an active queue',()=>{
  for(const state of ['PHONE_REQUIRED','NOT_CONFIGURED']){
    assert.equal(memberSourceView(info(state,{priorityQueued:true})).active,false)
  }
  assert.equal(memberSourcePhase({sourceSync:{enabled:false,state:'WAITING'}}),'NOT_CONFIGURED')
})
test('query errors and no match cannot appear as successful empty results',()=>{
  for(const state of ['ERROR','NO_MATCH','UNKNOWN_CODE']){
    for(const kind of ['wallet','consumption'])assert.doesNotMatch(memberSourceEmpty(info(state),kind).title,/暂无|未发现储值卡/)
  }
  assert.equal(memberSourcePhase(info('UNKNOWN_CODE')),'UNKNOWN')
  assert.match(memberSourceView(info('READY',{stale:true})).title,/上次.*尚未取得最新/)
})
test('unmapped card origin is explained as a synchronization error instead of an absent member',()=>{
  const unmapped=info('ERROR',{lastError:'SOURCE_STORE_UNMAPPED'})
  assert.equal(memberSourceView(unmapped).title,'酷鼠会员卡归属未匹配')
  assert.match(memberSourceEmpty(unmapped,'wallet').detail,/酷鼠已查到档案/)
  assert.doesNotMatch(memberSourceView(unmapped).title,/未匹配到该客户|暂无/)
})

test('deferred history is not mistaken for a stale balance or successful empty history',()=>{
  const partial=info('READY',{lastSuccess:'2026-12-12T15:00:00+08:00',historyError:'SOURCE_ORDER_STATUS_UNKNOWN',historyState:'ERROR',stale:false})
  const view=memberSourceView(partial)
  assert.equal(view.active,false);assert.equal(view.warning,true)
  assert.match(view.title,/余额已更新.*消费记录待核对/)
  assert.doesNotMatch(view.title,/数据同步成功/)
  assert.match(memberSourceEmpty(partial,'consumption').title,/待核对/)
  assert.doesNotMatch(memberSourceEmpty(partial,'consumption').title,/暂无/)
  assert.match(memberSourceEmpty(partial,'wallet').title,/未发现储值卡/)
  assert.match(memberSourceView(info('READY',{...partial.sourceSync,stale:true})).title,/上次.*尚未取得最新/)
})
