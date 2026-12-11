import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const out=resolve('backups/desktop-alerts');await mkdir(out,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'chrome',headless:true})
const report={passed:false,liveApisUsed:false,builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),checks:[],errors:[]},contexts=[]
const defaults={revision:0,enabled:true,desktopEnabled:true,soundEnabled:true,speechEnabled:true,sound:'dingdong',volume:60,speechText:'您有一条新的顾客预约消息，请尽快查看！',events:['appointment.created','appointment.reschedule_requested','appointment.overdue','chat.new']}
const eventTexts={
  'appointment.created':defaults.speechText,
  'appointment.reschedule_requested':'叮咚，您有一条顾客改约申请，请尽快处理！',
  'appointment.overdue':'叮咚，您有一条预约待确认超时提醒，请尽快处理！',
  'chat.new':'叮咚，您有一条新的顾客咨询消息，请尽快回复！',
}
const labels={'appointment.created':'新顾客预约','appointment.reschedule_requested':'顾客改约申请','appointment.overdue':'预约待确认超时','chat.new':'顾客新咨询'}
let settings=structuredClone(defaults),messages=[],puts=0,asOf=new Date().toISOString(),chatSeq=80
const fixture=async(hq=true,chatOnly=false)=>{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context)
  await mockAdmin(context,hq)
  await context.addInitScript(()=>{
    window.__alerts={tones:0,spoken:[],popups:[]}
    // Fully synthetic audio: no OS speakers, speech engine or desktop notification is used.
    class FakeAudioContext{
      state='suspended';currentTime=0;destination={}
      async resume(){this.state='running'}async suspend(){this.state='suspended'}
      createGain(){return {gain:{value:0,setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}}}
      createOscillator(){return {frequency:{value:0},connect(){},disconnect(){},start(){window.__alerts.tones++},stop(){}}}
    }
    Object.defineProperty(window,'AudioContext',{configurable:true,value:FakeAudioContext})
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:()=>[],cancel(){},speak(utterance){window.__alerts.spoken.push(utterance.text);setTimeout(()=>utterance.onend?.(new Event('end')),10)}}})
    class FakeNotification {static permission='granted';static async requestPermission(){return 'granted'};constructor(title,options){window.__alerts.popups.push({title,options})}close(){}}
    Object.defineProperty(window,'Notification',{configurable:true,value:FakeNotification})
  })
  await context.route('**/api/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname,json=data=>route.fulfill({json:data})
    if(path==='/api/admin/me')return json({id:hq?'hq-user':'store-user',name:hq?'测试超管':'测试店长',hq,storeId:hq?'':'bailemen',roleIds:[hq?'hq':'manager'],permissions:chatOnly?['chat:read']:['notifications:read','notifications:write','chat:read',...(hq?['desktop-notifications:write']:[])]})
    if(path==='/api/admin/inbox/summary')return json({items:messages,total:messages.length,unreadTotal:messages.length,asOf,desktopAlerts:settings})
    if(path==='/api/admin/chats/unread')return json({unreadTotal:2,latestSeq:chatSeq})
    if(path==='/api/admin/desktop-notifications/effective')return json(settings)
    if(path==='/api/admin/desktop-notifications'){
      assert(hq,'A store user must never request the configuration endpoint')
      if(request.method()==='PUT'){const next=request.postDataJSON();assert.equal(next.revision,settings.revision);settings={...next,revision:settings.revision+1,savedAt:new Date().toISOString()};puts++}
      return json(settings)
    }
    return route.fallback()
  })
  const page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));page.setDefaultTimeout(7000)
  await page.goto(server.base+'/admin');await page.locator('.operations').waitFor();await page.getByRole('button',{name:'启用本机声音',exact:true}).waitFor()
  return {page,context}
}
const read=page=>page.evaluate(()=>structuredClone(window.__alerts))
const refresh=async page=>{await page.evaluate(()=>window.dispatchEvent(new Event('yht-inbox-changed')));await page.waitForTimeout(180)}
const check=async(name,fn)=>{await fn();report.checks.push(name);console.log('PASS '+name)}
const addMessage=(id,eventType='appointment.created')=>{messages=[{id,eventType,eventLabel:labels[eventType],createdAt:new Date(Date.now()+1000).toISOString(),payload:{storeName:'合成测试门店',time:'2026-12-12 10:00'}},...messages]}
const select=async(page,label,value)=>{await page.getByLabel(label,{exact:true}).click();await page.getByRole('option',{name:value,exact:true}).click()}
try{
  const {page,context}=await fixture()
  await check('Super admin opens the configuration page; initial unread history stays silent',async()=>{
    await page.getByRole('button',{name:'PC 消息提醒',exact:true}).click()
    await page.getByRole('heading',{name:'PC 消息提醒配置',exact:true}).waitFor()
    for(const [event,label] of Object.entries(labels))assert.equal(await page.getByLabel(label+'播报内容',{exact:true}).inputValue(),eventTexts[event])
    assert.deepEqual((await read(page)).spoken,[])
  })
  await check('Explicit click enables sound and previews chime followed by configured speech',async()=>{
    await page.getByRole('button',{name:'启用本机声音',exact:true}).click()
    await page.waitForFunction(()=>window.__alerts.spoken.length===1)
    assert.equal((await read(page)).tones,6)
    assert.equal((await read(page)).spoken[0],defaults.speechText)
    assert.equal(puts,0)
  })
  await check('A new appointment triggers one chime and one announcement; repeat polling is silent',async()=>{
    addMessage('test-new-1');await refresh(page)
    await page.waitForFunction(()=>window.__alerts.spoken.length===2)
    assert.equal((await read(page)).tones,12)
    assert.equal((await read(page)).popups.length,1)
    await refresh(page);assert.equal((await read(page)).tones,12)
  })
  await check('Saving text, volume and chime persists the revision; the total switch stops all PC alerts',async()=>{
    await page.getByLabel('新顾客预约播报内容',{exact:true}).fill('叮咚，您有新的{消息类型}，请查看。')
    await select(page,'提示音类型','轻柔闹钟')
    await page.getByLabel('播放音量',{exact:true}).press('End')
    await page.getByRole('switch',{name:'开启 PC 消息提醒',exact:true}).click()
    await page.getByRole('button',{name:'保存 PC 提醒配置',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="开启 PC 消息提醒"]')?.getAttribute('aria-checked')==='false')
    await refresh(page);assert.equal(puts,1);assert.equal(settings.revision,1);assert.equal(settings.sound,'soft-alarm');assert.equal(settings.volume,100)
    assert.equal(settings.speechText,settings.speechTexts['appointment.created'])
    const before=await read(page);addMessage('test-disabled');await refresh(page);await page.waitForTimeout(1500)
    assert.deepEqual(await read(page),before)
  })
  await check('Ordinary store accounts have no configuration menu and cannot change the store PC channel',async()=>{
    settings={...settings,enabled:true};const {page:branch}=await fixture(false)
    assert.equal(await branch.getByRole('button',{name:'PC 消息提醒',exact:true}).count(),0)
    await branch.locator('.ops-sidebar').getByRole('button',{name:'消息中心',exact:true}).click()
    await branch.getByRole('button',{name:'推送设置',exact:true}).click()
    await branch.getByRole('heading',{name:'PC端消息通知',exact:true}).waitFor()
    const toggle=branch.locator('label.toggle-field').filter({hasText:'本店预约生成 PC 消息'}).locator('input')
    assert.equal(await toggle.isDisabled(),true)
  })
  await check('Same account in two tabs plays a new event once across tabs',async()=>{
    await refresh(page);await page.getByRole('button',{name:'启用本机声音',exact:true}).click();await page.waitForFunction(()=>window.__alerts.spoken.length===3)
    const second=await context.newPage();second.on('pageerror',error=>report.errors.push(error.message))
    await second.goto(server.base+'/admin');await second.getByRole('button',{name:'启用本机声音',exact:true}).click();await second.waitForFunction(()=>window.__alerts.spoken.length===1)
    const before=(await read(page)).spoken.length+(await read(second)).spoken.length
    addMessage('test-two-tabs');await Promise.all([refresh(page),refresh(second)])
    await page.waitForTimeout(1700)
    assert.equal((await read(page)).spoken.length+(await read(second)).spoken.length,before+1)
    await second.close()
  })
  await check('Desktop popups remain silent when sound and speech are disabled',async()=>{
    settings={...settings,enabled:true,soundEnabled:false,speechEnabled:false};await refresh(page)
    const before=await read(page);addMessage('test-quiet');await refresh(page);await page.waitForTimeout(1500)
    const after=await read(page)
    assert.equal(after.tones,before.tones);assert.deepEqual(after.spoken,before.spoken)
    assert.equal(after.popups.length,before.popups.length+1);assert.equal(after.popups.at(-1).options.silent,true)
  })
  await check('Configuration fits desktop and compact widths without horizontal overflow',async()=>{
    for(const width of [1440,1024,390]){await page.setViewportSize({width,height:1000});await page.waitForTimeout(150);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:resolve(out,`settings-${width}.png`),fullPage:true,animations:'disabled'})}
  })
  await page.setViewportSize({width:1440,height:1000})
  await check('Four independently edited announcements survive save and reload with all events selected',async()=>{
    settings={...settings,enabled:true,soundEnabled:true,speechEnabled:true}
    await page.getByRole('button',{name:'重新加载配置（放弃未保存修改）',exact:true}).click()
    for(const [event,label] of Object.entries(labels)){
      const toggle=page.getByRole('checkbox',{name:label,exact:true})
      if(!await toggle.isChecked())await toggle.check()
      await page.getByLabel(label+'播报内容',{exact:true}).fill('合成验证：'+label+'，请处理。')
    }
    await page.getByRole('button',{name:'保存 PC 提醒配置',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('.field-note')!==null)
    await page.getByRole('button',{name:'重新加载配置（放弃未保存修改）',exact:true}).click()
    assert.equal(puts,2);assert.equal(settings.events.length,4);assert.equal(settings.sound,'soft-alarm');assert.equal(settings.volume,100)
    for(const [event,label] of Object.entries(labels)){
      assert.equal(settings.speechTexts[event],'合成验证：'+label+'，请处理。')
      assert.equal(await page.getByLabel(label+'播报内容',{exact:true}).inputValue(),settings.speechTexts[event])
    }
    await refresh(page)
    await page.getByRole('button',{name:'启用本机声音',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('.desktop-audio-gate.is-ready')!==null)
    await page.waitForTimeout(1550)
  })
  await check('Each appointment event and the real chat unread route select their matching saved text',async()=>{
    for(const event of Object.keys(labels)){
      const before=await read(page)
      if(event==='chat.new')chatSeq++;else addMessage('test-match-'+event,event)
      await refresh(page)
      await page.waitForFunction(count=>window.__alerts.spoken.length===count,before.spoken.length+1)
      const after=await read(page)
      assert.equal(after.spoken.at(-1),settings.speechTexts[event]);assert.equal(after.tones,before.tones+9)
      assert.equal(after.popups.length,before.popups.length+1)
      await refresh(page);assert.equal((await read(page)).spoken.length,after.spoken.length)
    }
  })
  await check('Preview and synthetic playback use the selected event, including disabled triggers',async()=>{
    await page.getByRole('checkbox',{name:'顾客新咨询',exact:true}).uncheck()
    await select(page,'预览与试播事件','顾客新咨询')
    assert.equal(await page.locator('.desktop-alert-preview p').innerText(),settings.speechTexts['chat.new'])
    const before=await read(page)
    await page.getByRole('button',{name:'启用并试播（不保存）',exact:true}).click()
    await page.waitForFunction(count=>window.__alerts.spoken.length===count,before.spoken.length+1)
    assert.equal((await read(page)).spoken.at(-1),settings.speechTexts['chat.new']);assert.equal(puts,2)
    for(const width of [1440,1024,390]){await page.setViewportSize({width,height:1000});await page.waitForTimeout(150);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:resolve(out,`settings-events-${width}.png`),fullPage:true,animations:'disabled'})}
  })
  await check('Chat-only receivers use the effective configuration and the consultation announcement',async()=>{
    const {page:receiver,context:receiverContext}=await fixture(false,true)
    await receiver.getByRole('button',{name:'启用本机声音',exact:true}).click()
    await receiver.waitForFunction(()=>window.__alerts.spoken.length===1)
    // Chat-only users are viewing chats initially; a background tab should alert for new consultations.
    await receiver.evaluate(()=>Object.defineProperty(document,'hidden',{configurable:true,get:()=>true}))
    chatSeq++;await refresh(receiver)
    await receiver.waitForFunction(()=>window.__alerts.spoken.length===2)
    assert.equal((await read(receiver)).spoken.at(-1),settings.speechTexts['chat.new'])
    await receiverContext.close()
  })
  assert.deepEqual(report.errors,[]);assert.deepEqual(unknown,[]);report.passed=true
}catch(error){report.errors.push(error.stack||String(error));throw error}
finally{await writeFile(resolve(out,'result.json'),JSON.stringify(report,null,2));for(const context of contexts)await context.close();await browser.close();await server.close()}
