import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

// The production UI runs against in-memory fixtures only. No live business writes.
const output=resolve('backups/store-scheduling')
await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],sizes=[],errors=[],contexts=[]
const builtIndexSha256=createHash('sha256').update(await readFile('dist/index.html')).digest('hex')
let page,passed=false
async function fixture({hq=false,extra=false}={}){
  const context=await browser.newContext({viewport:{width:1440,height:960}});contexts.push(context)
  await mockAdmin(context,hq)
  const state={rules:{opens:'10:00',closes:'22:00',interval:30,capacity:4,advanceDays:7,minLeadMinutes:30,cancelHours:2,maxHeadcount:4,phoneOpenLimit:3,remindMinutes:15,closedDates:[]},rows:[
    {bookingDate:'2026-11-29',startTime:'*',capacity:4,closed:true},
    {bookingDate:'2026-11-29',startTime:'13:00',capacity:4,closed:true},
    ...(extra?Array.from({length:24},(_,i)=>({bookingDate:`2026-12-${String(i+1).padStart(2,'0')}`,startTime:'*',capacity:4+i%3,closed:i%3===0})):[]),
  ],writes:[],reject:''}
  await context.route('**/api/admin/stores/*/*',async route=>{
    const req=route.request(),url=new URL(req.url()),type=url.pathname.split('/').at(-1)
    if(!['rules','slots'].includes(type))return route.fallback()
    assert(url.pathname.includes('/bailemen/'),'Store scope must stay on the selected branch')
    if(req.method()==='GET')return route.fulfill({json:structuredClone(type==='rules'?state.rules:state.rows)})
    const body=req.postDataJSON();state.writes.push({type,method:req.method(),body:structuredClone(body)})
    if(state.reject){const message=state.reject;state.reject='';return route.fulfill({status:409,json:{message}})}
    if(type==='rules'){assert.equal(req.method(),'PUT');state.rules=body;return route.fulfill({json:body})}
    const isOld=row=>row.bookingDate===(body.originalDate||body.date)&&row.startTime===(body.originalTime||body.time)
    if(req.method()==='DELETE'){
      const old=state.rows.find(isOld);assert(old);assert.equal(old.capacity,body.expectedCapacity);assert.equal(old.closed,body.expectedClosed)
      state.rows=state.rows.filter(row=>!isOld(row));return route.fulfill({json:{deleted:true}})
    }
    assert.equal(req.method(),'PUT')
    if(body.originalDate){const old=state.rows.find(isOld);assert(old);assert.equal(old.capacity,body.expectedCapacity);assert.equal(old.closed,body.expectedClosed);state.rows=state.rows.filter(row=>!isOld(row))}
    else assert.equal(body.createOnly,true)
    assert(!state.rows.some(row=>row.bookingDate===body.date&&(row.startTime===body.time||row.startTime==='*'||body.time==='*')),'The UI must reject duplicate/overlapping records')
    assert(!state.rules.closedDates.includes(body.date),'The UI must reject a rest day')
    state.rows.push({bookingDate:body.date,startTime:body.time,capacity:body.capacity,closed:body.closed})
    return route.fulfill({json:{saved:true}})
  })
  const p=await context.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message))
  await p.clock.setFixedTime(new Date('2026-11-28T04:00:00Z'))
  await p.goto(server.base+'/admin')
  await p.locator('.ops-sidebar').getByRole('button',{name:'门店与时段',exact:true}).click()
  if(hq)await p.getByRole('button',{name:'管理百乐门店',exact:true}).click()
  await p.getByRole('button',{name:'临时安排',exact:true}).click()
  await p.locator('.store-scheduling').waitFor()
  return {page:p,state}
}
async function selectDate(page,label,date){
  const input=page.getByRole('textbox',{name:label,exact:true});assert.equal(await input.getAttribute('readonly'),'')
  await input.click();const popup=page.locator('.ant-picker-dropdown:visible');await popup.waitFor();await page.waitForTimeout(500)
  const target=popup.locator(`.ant-picker-cell[title="${date}"] .ant-picker-cell-inner`)
  for(let i=0;i<12&&await target.count()===0;i++){await popup.locator('.ant-picker-header-next-btn').click();await page.waitForTimeout(200);await page.waitForTimeout(50)}
  await target.click();await popup.waitFor({state:'hidden'});assert.equal(await input.inputValue(),date)
}
async function selectTime(page,label,time){
  const input=page.getByRole('textbox',{name:label,exact:true});assert.equal(await input.getAttribute('readonly'),'')
  await input.click();const popup=page.locator('.ant-picker-dropdown:visible');await popup.waitFor();await page.waitForTimeout(500)
  await page.mouse.move(0,0)
  const [hour,minute]=time.split(':')
  // Keyboard navigation also verifies the accessible time selector. It avoids
  // pointer clicks racing the component's own scroll-to-selected animation.
  for(const [type,value] of [['hour',hour],['minute',minute]]){
    const column=popup.locator(`[data-type=${type}]`)
    const options=await column.locator('[data-value][aria-disabled=false]').evaluateAll(nodes=>nodes.map(node=>Number(node.getAttribute('data-value'))))
    const selected=column.locator('[aria-selected=true]')
    const current=Number(await selected.getAttribute('data-value')),target=Number(value)
    assert(options.includes(target),'Requested time must be selectable')
    await selected.focus()
    const difference=options.indexOf(target)-options.indexOf(current)
    for(let i=0;i<Math.abs(difference);i++){
      await page.keyboard.press(difference<0?'ArrowUp':'ArrowDown')
      const next=options[options.indexOf(current)+(i+1)*Math.sign(difference)]
      // rc-picker moves focus in a React effect. Wait for that effect before
      // another key, otherwise fast CI can confirm the previous focused value.
      await page.waitForFunction(({type,value})=>document.activeElement?.getAttribute('data-value')===String(value)&&document.activeElement?.closest('ul')?.getAttribute('data-type')===type,{type,value:next})
    }
    await page.keyboard.press('Enter')
    await column.locator(`[data-value="${target}"][aria-selected=true]`).waitFor()
    assert.equal(await column.locator(`[data-value="${target}"]`).getAttribute('aria-selected'),'true')
  }
  await popup.locator('button.ant-picker-ok').focus();await page.keyboard.press('Enter');await popup.waitFor({state:'hidden'});assert.equal(await input.inputValue(),time)
}
async function save(page,label,method){
  const response=page.waitForResponse(res=>res.request().method()===method&&/\/(rules|slots)$/.test(new URL(res.url()).pathname))
  await page.getByRole('button',{name:label,exact:true}).click();assert.equal((await response).status(),200)
  await page.waitForTimeout(80)
}
async function selectHourByPointer(page,label,hour){
  const input=page.getByRole('textbox',{name:label,exact:true})
  await input.click();const popup=page.locator('.ant-picker-dropdown:visible');await popup.waitFor();await page.waitForTimeout(600)
  const target=popup.locator(`[data-type=hour] [data-value="${hour}"]`)
  await target.scrollIntoViewIfNeeded();await page.waitForTimeout(700)
  // Wait for hover/scroll alignment before clicking the actual time option.
  await target.hover();await page.waitForTimeout(700);await target.click();await page.waitForTimeout(250)
  assert.equal(await target.getAttribute('aria-selected'),'true')
  await popup.locator('button.ant-picker-ok').click();await popup.waitFor({state:'hidden'})
  assert.equal(await input.inputValue(),`${String(hour).padStart(2,'0')}:00`)
}
async function geometry(page,name){
  await page.waitForTimeout(180)
  const result=await page.evaluate(()=>({width:innerWidth,height:innerHeight,docWidth:document.documentElement.scrollWidth,docHeight:document.documentElement.scrollHeight,
    overflow:[...document.querySelectorAll('.store-scheduling button,.store-scheduling input,.store-scheduling .ant-radio-group,.store-scheduling .schedule-row')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.left<-.5||r.right>innerWidth+.5)}).map(e=>({tag:e.tagName,text:e.getAttribute('aria-label')||e.textContent.slice(0,50)}))}))
  sizes.push({name,...result});assert(result.docWidth<=result.width+1,`${name} horizontal overflow`);assert(result.docHeight<=result.height+1,`${name} outer shell scroll`);assert.deepEqual(result.overflow,[],`${name} controls out of viewport`)
  await page.screenshot({path:resolve(output,name+'.png'),animations:'disabled'})
}
try{
  const f=await fixture();page=f.page;const state=f.state
  await page.getByText('全天与具体时段重叠，关闭设置优先',{exact:true}).first().waitFor()
  await page.getByRole('button',{name:'删除 2026-11-29 13:00 开始时段',exact:true}).click()
  await page.getByRole('button',{name:'保留安排',exact:true}).click();assert.equal(state.writes.length,0)
  await page.getByRole('button',{name:'删除 2026-11-29 13:00 开始时段',exact:true}).click()
  await save(page,'确认删除','DELETE');assert.equal(state.rows.length,1)
  checks.push('Existing overlap stays visible; delete requires confirmation and preserves unrelated rows')

  await page.getByRole('button',{name:'编辑 2026-11-29 全天',exact:true}).click()
  await selectDate(page,'安排日期','2026-12-02')
  await page.getByText('指定开始时段',{exact:true}).click()
  await selectTime(page,'预约开始时间','13:30')
  await save(page,'保存修改','PUT')
  assert.deepEqual(state.rows,[{bookingDate:'2026-12-02',startTime:'13:30',capacity:4,closed:true}])
  assert.deepEqual(state.writes.at(-1).body,{date:'2026-12-02',time:'13:30',capacity:4,closed:true,originalDate:'2026-11-29',originalTime:'*',expectedCapacity:4,expectedClosed:true})
  checks.push('Date and time pickers replace free text; editing moves the original record atomically')

  await selectDate(page,'安排日期','2026-12-02')
  await page.getByText('该日的全天安排与具体时段不能同时设置。请先删除冲突记录，或直接编辑已有安排。',{exact:true}).waitFor()
  assert(await page.getByRole('button',{name:'添加临时安排',exact:true}).isDisabled())
  await page.getByText('指定开始时段',{exact:true}).click();await selectTime(page,'预约开始时间','13:30')
  await page.getByText('该日期和时段已有安排，请编辑列表中的原记录，不要重复新增。',{exact:true}).waitFor()
  assert(await page.getByRole('button',{name:'添加临时安排',exact:true}).isDisabled())
  checks.push('Duplicate keys and whole-day/specific-slot overlaps are blocked before submission')

  await selectDate(page,'安排日期','2026-12-03')
  await page.getByText('调整可约人数',{exact:true}).click();await page.getByRole('spinbutton',{name:'覆盖名额',exact:true}).fill('6')
  await save(page,'添加临时安排','PUT');assert.equal(state.rows.length,2)
  state.reject='调整后名额少于已有生效预约人数，请先人工处理相关预约，不能静默减少接待名额。'
  await page.getByRole('button',{name:'删除 2026-12-03 13:30 开始时段',exact:true}).click()
  const rejected=page.waitForResponse(res=>res.request().method()==='DELETE');await page.getByRole('button',{name:'确认删除',exact:true}).click();assert.equal((await rejected).status(),409)
  await page.getByText('调整后名额少于已有生效预约人数，请先人工处理相关预约，不能静默减少接待名额。',{exact:true}).waitFor()
  assert.equal(state.rows.length,2);assert(await page.getByRole('button',{name:'删除 2026-12-03 13:30 开始时段',exact:true}).isVisible())
  checks.push('Server safety errors are shown without hiding or removing the original record')

  await page.getByRole('button',{name:'预约规则',exact:true}).click()
  await page.getByRole('button',{name:'添加日期',exact:true}).click();await selectDate(page,'休店日期第 1 个日期','2026-12-03')
  assert(await page.getByRole('button',{name:'保存预约规则',exact:true}).isDisabled())
  await page.getByText('2026-12-03 已有临时安排，请先在「临时安排」删除这些日期的记录，再设置整日休店。',{exact:true}).waitFor()
  await selectDate(page,'休店日期第 1 个日期','2026-12-06')
  await page.getByRole('button',{name:'添加日期',exact:true}).click();await selectDate(page,'休店日期第 2 个日期','2026-12-07')
  await selectTime(page,'开始营业','09:00');await selectTime(page,'结束营业','20:00')
  await selectHourByPointer(page,'结束营业',21)
  await save(page,'保存预约规则','PUT');assert.deepEqual(state.rules.closedDates,['2026-12-06','2026-12-07']);assert.equal(state.rules.opens,'09:00')
  assert.equal(state.rules.closes,'21:00')
  await page.getByRole('button',{name:'临时安排',exact:true}).click();await selectDate(page,'安排日期','2026-12-06')
  await page.getByText('该日期已在预约规则中设为整日休店。请先移除并保存休店日期，再添加临时安排。',{exact:true}).waitFor()
  assert(await page.getByRole('button',{name:'添加临时安排',exact:true}).isDisabled())
  checks.push('Multiple rest dates use calendars; rest-day conflicts are checked in both directions; business-hour pickers work')

  const responsive=await fixture({hq:true,extra:true});page=responsive.page
  for(const [width,height] of [[320,568],[390,844],[768,1024],[1024,768],[1440,960],[2560,1440]]){
    await page.setViewportSize({width,height});await geometry(page,`overrides-${width}x${height}`)
    await page.getByRole('button',{name:'预约规则',exact:true}).click();await geometry(page,`rules-${width}x${height}`)
    await page.getByRole('button',{name:'临时安排',exact:true}).click()
  }
  await page.setViewportSize({width:1440,height:960})
  const list=page.locator('.schedule-list-scroll');assert(await list.evaluate(el=>el.scrollHeight>el.clientHeight))
  await list.hover();await page.mouse.wheel(0,420);await page.waitForTimeout(200);assert(await list.evaluate(el=>el.scrollTop>0))
  checks.push('Headquarters and branch controls work; 12 responsive panels fit; saved schedules have internal scrolling')
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[]);passed=true
  console.log(`PASS store scheduling: ${checks.length} flows; ${sizes.length} responsive panels`)
}catch(e){if(page)await writeFile(resolve(output,'failure.html'),await page.content());if(page)await page.screenshot({path:resolve(output,'failure.png'),fullPage:true}).catch(()=>{});throw e}
finally{await browser.close();await server.close();await writeFile(resolve(output,'result.json'),JSON.stringify({status:passed?'passed':'failed',builtIndexSha256,liveApisUsed:false,at:new Date().toISOString(),checks,sizes,errors,unknown},null,2))}
