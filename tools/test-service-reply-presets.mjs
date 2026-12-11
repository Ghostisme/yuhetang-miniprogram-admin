import assert from 'node:assert/strict'
import test from 'node:test'
import {BOOKING_REPLY_PRESETS,planBookingReplyPresets} from '../src/service-reply-presets.ts'

test('booking drafts fit the existing API contract and only cover English/Japanese consultations',()=>{
  assert.equal(BOOKING_REPLY_PRESETS.length,2)
  for(const rule of BOOKING_REPLY_PRESETS){
    assert.match(rule.id,/^[A-Za-z0-9_-]{1,64}$/)
    assert.equal(rule.kind,'KEYWORD');assert.equal(rule.match,'CONTAINS')
    assert(rule.keywords.length>0&&rule.keywords.length<=20)
    assert(new TextEncoder().encode(rule.content).length<=2000)
    assert(!rule.keywords.some(word=>['balance','余额','消费记录','book'].includes(word)))
    assert.equal(new Set(rule.keywords.map(word=>word.normalize('NFKC').toLowerCase())).size,rule.keywords.length)
  }
  assert.match(BOOKING_REPLY_PRESETS[0].content,/Online booking is not available yet/)
  assert.match(BOOKING_REPLY_PRESETS[1].content,/オンライン予約は現在ご利用いただけません/)
})

test('append planning preserves existing rules and returns independent editable copies',()=>{
  const original=[{id:'chinese',kind:'KEYWORD',keywords:['预约'],content:'保留中文',enabled:false}]
  const before=structuredClone(original),plan=planBookingReplyPresets(original)
  assert.equal(plan.additions.length,2);assert.deepEqual(original,before)
  plan.additions[0].keywords.push('edited');plan.additions[0].content='edited'
  assert(!BOOKING_REPLY_PRESETS[0].keywords.includes('edited'))
  assert.notEqual(BOOKING_REPLY_PRESETS[0].content,'edited')
})

test('repeat additions are idempotent and do not restore edited or disabled drafts',()=>{
  const rules=structuredClone(BOOKING_REPLY_PRESETS)
  rules[0].enabled=false;rules[0].content='custom';rules[0].keywords=['custom']
  const before=structuredClone(rules),plan=planBookingReplyPresets(rules)
  assert.equal(plan.additions.length,0);assert.equal(plan.skipped.length,2);assert.deepEqual(rules,before)
})

test('existing normalized keywords are never overwritten, even if their rule is disabled',()=>{
  const rules=[{id:'custom-en',kind:'KEYWORD',keywords:[' ＢＯＯＫＩＮＧ '],enabled:false,content:'custom'}]
  const plan=planBookingReplyPresets(rules)
  assert.deepEqual(plan.additions.map(rule=>rule.id),['booking-ja-pending-v1'])
  assert.deepEqual(plan.skipped,['预约咨询 · English']);assert.equal(rules[0].enabled,false)
})

test('menu event identifiers do not suppress text keyword drafts',()=>{
  const plan=planBookingReplyPresets([{id:'menu',kind:'MENU',keywords:['booking']}])
  assert.equal(plan.additions.length,2)
})

test('rule limit is atomic and leaves the current configuration unchanged',()=>{
  const rules=Array.from({length:49},(_,n)=>({id:'custom-'+n,kind:'KEYWORD',keywords:['词'+n]}))
  const before=structuredClone(rules),plan=planBookingReplyPresets(rules)
  assert.equal(plan.exceedsLimit,true);assert.equal(plan.requiredSlots,2);assert.deepEqual(plan.additions,[])
  assert.deepEqual(rules,before)
  assert.equal(planBookingReplyPresets(rules.slice(1)).additions.length,2)
})

test('unrelated English text does not trigger the booking drafts',()=>{
  const words=BOOKING_REPLY_PRESETS[0].keywords
  for(const input of ['Facebook','notebook','balance','purchase history','hello'])assert(!words.some(word=>input.toLowerCase().includes(word)))
  for(const input of ['BOOKING','I would like to book a visit','Can I reschedule my appointment?'])assert(words.some(word=>input.toLowerCase().includes(word)))
})
