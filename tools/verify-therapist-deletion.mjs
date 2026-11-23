import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const output=resolve('backups/therapist-deletion')
await mkdir(output,{recursive:true})
const builtIndexSha256=createHash('sha256').update(await readFile('dist/index.html')).digest('hex')
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],errors=[],writes=[]
let failure,activePage
async function fixture(width,{hq=true,writable=true}={}){
  const context=await browser.newContext({viewport:{width,height:width<768?844:960}})
  await mockAdmin(context,hq)
  const state={rows:[
    {id:'free',name:'张老师',storeId:'bailemen',storeName:'百乐门店'},
    {id:'active',name:'李老师',storeId:'bailemen',storeName:'百乐门店'},
    {id:'disabled',name:'示例调理师',storeId:'bailemen',storeName:'百乐门店',enabled:false,sample:true},
    {id:'other',name:'王老师',storeId:'yuyao',storeName:'余姚门店'},
  ].map(t=>({grade:'资深调理师',specialty:'细致养护、舒缓肩颈，耐心沟通到店安排。',serviceIds:['care-1'],image:'/media/ritual.webp',enabled:true,resting:false,showOnClient:true,...t})),hold:false,release:null,started:null}
  await context.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname
    if(path==='/api/admin/me')return route.fulfill({json:{id:hq?'hq-user':'store-user',name:hq?'总部管理员':'百乐门店长',hq,storeId:hq?'':'bailemen',roleIds:[],permissions:['dashboard:read','therapists:read',...(writable?['therapists:write']:[])]}})
    if(path==='/api/admin/therapists'&&req.method()==='GET')return route.fulfill({json:state.rows.filter(t=>(hq||t.storeId==='bailemen')&&(!url.searchParams.get('storeId')||t.storeId===url.searchParams.get('storeId')))})
    if(path.startsWith('/api/admin/therapists/')&&req.method()==='DELETE'){
      const id=decodeURIComponent(path.split('/').at(-1));writes.push({width,hq,id})
      if(id==='active')return route.fulfill({status:409,json:{message:'该调理师还有1笔未结束预约（客户意向或实际分配），请先处理相关预约，再删除资料。'}})
      if(state.hold)await new Promise(done=>{state.release=done;state.started?.()})
      state.rows=state.rows.filter(t=>t.id!==id)
      return route.fulfill({json:{deleted:true}})
    }
    return route.fallback()
  })
  const page=await context.newPage();activePage=page;page.on('pageerror',e=>errors.push(e.message))
  await page.goto(server.base+'/admin');await page.locator('.ops-topbar').waitFor()
  const open=page.getByRole('button',{name:'打开管理导航',exact:true})
  if(await open.isVisible())await open.click()
  await page.locator(await open.isVisible()?'.ops-mobile-navigation':'.ops-sidebar').getByRole('button',{name:'调理师管理',exact:true}).click()
  await page.locator('[data-therapist-id="free"]').waitFor()
  return {context,page,state}
}
async function withinViewport(page,locator){
  const box=await locator.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=page.viewportSize().width+1,'Control stays inside viewport')
}
try{
  for(const width of [1366,768,390,320]){
    const {context,page,state}=await fixture(width)
    assert.equal(await page.locator('.therapist-card').count(),4)
    const free=page.locator('[data-therapist-id="free"]'),remove=free.getByRole('button',{name:'删除张老师',exact:true})
    await withinViewport(page,remove)
    await remove.click()
    const dialog=page.getByRole('dialog',{name:'删除调理师',exact:true})
    await dialog.waitFor();await withinViewport(page,dialog)
    assert.ok((await dialog.innerText()).includes('张老师')&&(await dialog.innerText()).includes('百乐门店'))
    await dialog.getByRole('button',{name:/^取\s*消$/}).click();await dialog.waitFor({state:'hidden'})
    assert.equal(writes.filter(w=>w.width===width).length,0,'Cancel never deletes a teacher')
    await page.locator('[data-therapist-id="active"]').getByRole('button',{name:'删除李老师',exact:true}).click()
    await dialog.getByRole('button',{name:'确认删除',exact:true}).click()
    await dialog.getByText('该调理师还有1笔未结束预约（客户意向或实际分配），请先处理相关预约，再删除资料。',{exact:true}).waitFor()
    assert.equal(await page.locator('[data-therapist-id="active"]').count(),1)
    await dialog.getByRole('button',{name:/^取\s*消$/}).click();await dialog.waitFor({state:'hidden'})
    await remove.click();assert.equal(await dialog.locator('.ant-alert').count(),0,'Previous error clears for another teacher')
    state.hold=true
    const started=new Promise(done=>state.started=done)
    await dialog.getByRole('button',{name:'确认删除',exact:true}).click();await started
    assert.equal(await dialog.getByRole('button',{name:/^取\s*消$/}).isDisabled(),true)
    assert.equal(await dialog.locator('.ant-modal-close').count(),0,'Pending deletion cannot be dismissed')
    // Loading adds an accessible icon label; target the same footer button throughout.
    await dialog.locator('.ant-modal-footer .ant-btn-primary').evaluate(button=>button.click())
    state.release()
    await free.waitFor({state:'detached'});await dialog.waitFor({state:'hidden'})
    assert.equal(writes.filter(w=>w.width===width&&w.id==='free').length,1,'Pending button ignores duplicate clicks')
    await page.locator('[data-store-id="bailemen"] .store-group-heading').getByText('2 位调理师',{exact:true}).waitFor()
    assert.equal(await page.locator('.therapist-card').count(),3)
    assert.equal(await page.locator('[data-therapist-id="other"]').count(),1,'Other store stays visible after deletion')
    await page.getByText('调理师已删除，历史预约记录已保留。',{exact:true}).waitFor()
    await page.screenshot({path:resolve(output,`headquarters-${width}.png`),animations:'disabled',fullPage:true})
    checks.push(`${width}: confirmation/cancel, active-booking conflict, pending/duplicate guard, deletion, counts and all-store scope`)
    await context.close()
  }
  for(const hq of [true,false]){
    const {context,page}=await fixture(390,{hq,writable:false})
    assert.equal(await page.locator('.therapist-card-actions').count(),0,'Read-only role has no mutation controls')
    assert.equal(await page.getByRole('button',{name:'新增调理师',exact:true}).count(),0)
    checks.push(`Read-only ${hq?'headquarters':'branch'} cannot edit or delete`);await context.close()
  }
  const {context,page}=await fixture(390,{hq:false})
  assert.equal(await page.locator('.therapist-card').count(),3)
  assert.equal(await page.locator('[data-therapist-id="other"]').count(),0)
  await page.getByRole('button',{name:'删除示例调理师',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'删除调理师',exact:true})
  await dialog.waitFor();await withinViewport(page,dialog)
  await dialog.screenshot({path:resolve(output,'branch-confirmation-390.png'),animations:'disabled'})
  await dialog.getByRole('button',{name:'确认删除',exact:true}).click()
  await page.locator('[data-therapist-id="disabled"]').waitFor({state:'detached'})
  await page.locator('[data-store-id="bailemen"] .store-group-heading').getByText('2 位调理师',{exact:true}).waitFor()
  assert.equal(await page.locator('.therapist-card').count(),2)
  checks.push('Branch writer can delete its disabled sample without seeing other stores')
  await context.close()
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
}catch(e){failure=e.stack||String(e);process.exitCode=1;if(activePage&&!activePage.isClosed())await activePage.screenshot({path:resolve(output,'failure.png'),animations:'disabled',fullPage:true})}
finally{
  const report={status:failure?'failed':'passed',builtIndexSha256,liveApisUsed:false,checks,errors,unknown,writes,...(failure?{failure}:{})}
  await writeFile(resolve(output,'result.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report,null,2));await browser.close();await server.close()
}
