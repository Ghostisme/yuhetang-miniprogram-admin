import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const out=resolve('backups/desktop-alerts');await mkdir(out,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'chrome',headless:true})
const report={passed:false,liveApisUsed:false,checks:[],errors:[]},contexts=[]
const defaults={revision:0,enabled:true,desktopEnabled:true,soundEnabled:true,speechEnabled:true,sound:'dingdong',volume:60,speechText:'叮咚，您有一条新的顾客预约消息，请尽快查看！',events:['appointment.created']}
let settings=structuredClone(defaults),messages=[],puts=0,asOf=new Date().toISOString()
const fixture=async(hq=true)=>{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context)
  await mockAdmin(context,hq)
  await context.addInitScript(()=>{
    window.__alerts={tones:0,spoken:[],popups:[]}
    const create=AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator=function(){const oscillator=create.call(this),start=oscillator.start.bind(oscillator);oscillator.start=(...args)=>{window.__alerts.tones++;return start(...args)};return oscillator}
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:()=>[],cancel(){},speak(utterance){window.__alerts.spoken.push(utterance.text);setTimeout(()=>utterance.onend?.(new Event('end')),10)}}})
    class FakeNotification {static permission='granted';static async requestPermission(){return 'granted'};constructor(title,options){window.__alerts.popups.push({title,options})}close(){}}
    Object.defineProperty(window,'Notification',{configurable:true,value:FakeNotification})
  })
  await context.route('**/api/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname,json=data=>route.fulfill({json:data})
    if(path==='/api/admin/me')return json({id:hq?'hq-user':'store-user',name:hq?'测试超管':'测试店长',hq,storeId:hq?'':'bailemen',roleIds:[hq?'hq':'manager'],permissions:['notifications:read','notifications:write',...(hq?['desktop-notifications:write']:[])]})
    if(path==='/api/admin/inbox/summary')return json({items:messages,total:messages.length,unreadTotal:messages.length,asOf,desktopAlerts:settings})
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
const addMessage=id=>{messages=[{id,eventType:'appointment.created',eventLabel:'新顾客预约',createdAt:new Date(Date.now()+1000).toISOString(),payload:{storeName:'合成测试门店',time:'2026-12-12 10:00'}},...messages]}
try{
  const {page,context}=await fixture()
  await check('Super admin opens the configuration page; initial unread history stays silent',async()=>{
    await page.getByRole('button',{name:'PC 消息提醒',exact:true}).click()
    await page.getByRole('heading',{name:'PC 消息提醒配置',exact:true}).waitFor()
    assert.equal(await page.getByLabel('语音播报内容',{exact:true}).inputValue(),defaults.speechText)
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
    await page.getByLabel('语音播报内容',{exact:true}).fill('叮咚，您有新的{消息类型}，请查看。')
    await page.getByLabel('提示音类型',{exact:true}).click()
    await page.getByRole('option',{name:'轻柔闹钟',exact:true}).click()
    await page.getByLabel('播放音量',{exact:true}).press('End')
    await page.getByRole('switch',{name:'开启 PC 消息提醒',exact:true}).click()
    await page.getByRole('button',{name:'保存 PC 提醒配置',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="开启 PC 消息提醒"]')?.getAttribute('aria-checked')==='false')
    await refresh(page);assert.equal(puts,1);assert.equal(settings.revision,1);assert.equal(settings.sound,'soft-alarm');assert.equal(settings.volume,100)
    const before=await read(page);addMessage('test-disabled');await refresh(page);await page.waitForTimeout(1500)
    assert.deepEqual(await read(page),before)
  })
  await check('Ordinary store accounts have no configuration menu and cannot change the store PC channel',async()=>{
    settings={...settings,enabled:true};const {page:branch}=await fixture(false)
    assert.equal(await branch.getByRole('button',{name:'PC 消息提醒',exact:true}).count(),0)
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
  assert.deepEqual(report.errors,[]);assert.deepEqual(unknown,[]);report.passed=true
}catch(error){report.errors.push(error.stack||String(error));throw error}
finally{await writeFile(resolve(out,'result.json'),JSON.stringify(report,null,2));for(const context of contexts)await context.close();await browser.close();await server.close()}
