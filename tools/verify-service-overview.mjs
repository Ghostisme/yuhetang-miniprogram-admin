import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const output=resolve('backups/service-overview');await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],errors=[],contexts=[]
const fixtureItems=Array.from({length:62},(_,i)=>({id:'fixture-'+i,storeId:i%2?'yuyao':'bailemen',storeName:i%2?'余姚门店':'百乐门店',storeEnabled:true,name:'总览测试项目'+i,enabled:i!==61,version:1,source:i===61?'BRAND':'STORE',brandEnabled:i!==61,category:'独立养护',duration:'60分钟',priceFen:32800,description:'需保留的原始资料'}))
async function fixture(width=1366,readonly=false,branch=false){
  const context=await browser.newContext({viewport:{width,height:900}});contexts.push(context)
  context.setDefaultTimeout(10000);await mockAdmin(context,!branch)
  if(readonly)await context.addInitScript(()=>localStorage.setItem('yht-admin-guide:v2:readonly-hq:content','done'))
  const state={items:structuredClone(fixtureItems),writes:[],failWrite:false,failRead:false,brandReads:0}
  if(readonly)await context.route('**/api/admin/me',route=>route.fulfill({json:{id:'readonly-hq',name:'总部品项只读',hq:true,storeId:'',roleIds:[],permissions:['services:read']}}))
  await context.route('**/api/admin/content',async route=>{state.brandReads++;return route.fallback()})
  const handler=async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname
    if(req.method()==='GET'){
      if(state.failRead)return route.fulfill({status:503,json:{message:'验证用暂时读取失败'}})
      const query=url.searchParams.get('search')||'',status=url.searchParams.get('enabled')||'',size=Number(url.searchParams.get('pageSize')||20)
      const matches=state.items.filter(item=>[item.name,item.id,item.category].some(text=>text.includes(query))),items=matches.filter(item=>!status||String(item.enabled)===status)
      const page=Math.min(Number(url.searchParams.get('page')||1),Math.max(1,Math.ceil(items.length/size)))
      return route.fulfill({json:{items:items.slice((page-1)*size,page*size),total:items.length,page,pageSize:size,enabledTotal:matches.filter(item=>item.enabled).length,disabledTotal:matches.filter(item=>!item.enabled).length}})
    }
    assert(!readonly&&!branch);const body=req.postDataJSON()
    if(state.failWrite){state.failWrite=false;return route.fulfill({status:409,json:{message:'品项已被其他人修改，本次操作未保存，请刷新后重试。'}})}
    const match=path.match(/^\/api\/admin\/stores\/([^/]+)\/services\/([^/]+)\/status$/)
    const targets=match?[{storeId:match[1],id:match[2],version:body.version}]:body.items
    for(const target of targets){const item=state.items.find(item=>item.storeId===target.storeId&&item.id===target.id);assert(item);assert.equal(item.version,target.version)}
    for(const target of targets){const item=state.items.find(item=>item.storeId===target.storeId&&item.id===target.id);item.enabled=body.enabled;item.version++}
    state.writes.push({path,body});return route.fulfill({json:match?state.items.find(item=>item.storeId===match[1]&&item.id===match[2]):{total:targets.length,items:targets.map(target=>state.items.find(item=>item.storeId===target.storeId&&item.id===target.id))}})
  }
  await context.route('**/api/admin/services**',handler)
  await context.route('**/api/admin/stores/*/services/*/status',handler)
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(server.base+'/admin');await page.locator('.operations').waitFor()
  if(await page.getByRole('button',{name:'打开管理导航',exact:true}).isVisible()){
    await page.getByRole('button',{name:'打开管理导航',exact:true}).click();await page.locator('.ops-mobile-navigation').getByRole('button',{name:'品牌与内容',exact:true}).click();await page.locator('.ops-mobile-navigation').waitFor({state:'hidden'})
  }else await page.locator('.ops-sidebar').getByRole('button',{name:'品牌与内容',exact:true}).click()
  if(!branch)await page.locator('[data-service-key]').first().waitFor()
  return {page,state}
}
async function settled(page){await page.waitForFunction(()=>document.querySelector('.service-overview-list')?.getAttribute('aria-busy')==='false'&&!document.querySelector('button[aria-label="刷新全部门店品项"]')?.disabled)}
let failure
try{
  const {page,state}=await fixture();assert.equal(await page.locator('[data-service-key]').count(),20)
  assert((await page.locator('.service-overview').innerText()).includes('共 62 个品项'))
  assert.deepEqual(new Set(await page.locator('[data-service-key]').evaluateAll(rows=>rows.map(row=>row.dataset.serviceKey.split(':')[0]))),new Set(['yuyao','bailemen']))
  const first=page.locator('[data-service-key="bailemen:fixture-0"]');await first.getByRole('switch').click();await settled(page);assert.equal(state.items[0].enabled,false);assert.equal(state.items[0].priceFen,32800);assert.equal(state.items[0].description,'需保留的原始资料');assert.equal(state.items[1].enabled,true)
  assert.deepEqual(Object.keys(state.writes[0].body).sort(),['enabled','version'])
  checks.push('总部默认显示两店全部62个独立品项，单项开关只提交状态和版本，不改价格、文案和门店归属')
  for(const key of ['yuyao:fixture-1','bailemen:fixture-2'])await page.locator(`[data-service-key="${key}"]`).getByRole('checkbox').check()
  await page.getByRole('button',{name:'批量下架',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'确认下架',exact:true}).click();await settled(page)
  assert.equal(state.items[1].enabled,false);assert.equal(state.items[2].enabled,false);assert.equal(state.items[3].enabled,true);assert.equal(state.writes.at(-1).body.items.length,2)
  checks.push('跨两店批量下架需明确确认，仅处理当前页选中的记录')
  await page.getByRole('button',{name:'刷新全部门店品项',exact:true}).click();await settled(page)
  await page.locator('.service-overview-pagination .ant-pagination-next').click();await settled(page);assert((await page.locator('.service-overview-bulk').innerText()).includes('已选 0 项'))
  await page.getByRole('textbox',{name:'搜索全部门店品项',exact:true}).fill('项目61');await page.locator('.service-overview-filters').getByRole('button',{name:'搜索',exact:true}).click();await settled(page)
  assert.equal(await page.locator('[data-service-key]').count(),1);assert(await page.locator('[data-service-key]').getByRole('switch').isDisabled())
  await page.getByRole('textbox',{name:'搜索全部门店品项',exact:true}).fill('项目3');await page.locator('.service-overview-filters').getByRole('button',{name:'搜索',exact:true}).click();await settled(page)
  state.failWrite=true;const unchanged=state.items[3].enabled;await page.locator('[data-service-key="yuyao:fixture-3"]').getByRole('switch').click();await page.getByRole('alert').filter({hasText:'品项已被其他人修改'}).waitFor();assert.equal(state.items[3].enabled,unchanged)
  checks.push('分页与搜索由接口处理，切页清空选择；品牌停用不可重新上架；版本冲突显示错误并保留原状态')
  await page.getByRole('textbox',{name:'搜索全部门店品项',exact:true}).fill('');await page.locator('.service-overview-filters').getByRole('button',{name:'搜索',exact:true}).click();await settled(page)
  await page.screenshot({path:resolve(output,'headquarters-desktop.png')})
  await first.getByRole('button',{name:'进入本店编辑',exact:true}).click();await page.getByRole('button',{name:'保存到小程序',exact:true}).waitFor();assert.equal(await page.locator('.service-overview').count(),0)
  checks.push('总部可从总览进入对应门店继续编辑全部项目详情，原编辑器保留')
  for(const width of [768,390,320]){
    const {page:compact}=await fixture(width);await settled(compact)
    assert(await compact.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page overflow at '+width)
    const geometry=await compact.locator('.service-overview-list').evaluate(node=>{node.scrollTop=90;return {scrollTop:node.scrollTop,height:node.clientHeight,content:node.scrollHeight,top:node.getBoundingClientRect().top}})
    assert(geometry.scrollTop>0&&geometry.content>geometry.height)
    assert(geometry.top<700,'Filters leave too little room for the list at '+width)
    await compact.screenshot({path:resolve(output,`headquarters-${width}.png`)})
  }
  checks.push('768/390/320宽度无整页横向溢出，列表独立滚动，操作区及分页可用')
  const read=await fixture(390,true);assert.equal(read.state.brandReads,0);assert.equal(await read.page.getByRole('switch').count(),0);assert.equal(await read.page.getByRole('button',{name:'批量下架',exact:true}).count(),0)
  checks.push('仅有品项查看权限的总部账号可看全部门店，不能写入，也不会读取未授权的品牌草稿')
  const branch=await fixture(1366,false,true);assert.equal(await branch.page.locator('.service-overview').count(),0);await branch.page.getByRole('button',{name:'保存到小程序',exact:true}).waitFor()
  checks.push('门店账号继续进入本店编辑器，不出现总部全部门店入口；跨店和写入限制另有后端真实权限测试')
  const failing=await fixture();failing.state.failRead=true;await failing.page.getByRole('button',{name:'刷新全部门店品项',exact:true}).click();await failing.page.getByRole('alert').filter({hasText:'暂时读取失败'}).waitFor();assert.equal(await failing.page.locator('[data-service-key]').count(),0)
  checks.push('接口读取失败显示重试和明确错误，不将未加载的数据当成完整列表')
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
}catch(error){failure=error;for(let i=0;i<contexts.length;i++){const page=contexts[i].pages()[0];await page?.screenshot({path:resolve(output,`failure-${i}.png`)}).catch(()=>{});await writeFile(resolve(output,`failure-${i}.txt`),await page?.locator('body').ariaSnapshot().catch(()=>'')||'')}}
finally{await browser.close();await server.close();await writeFile(resolve(output,'result.json'),JSON.stringify({status:failure?'failed':'passed',checks,errors,unknown,liveApisUsed:false,productionChanged:false,builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),failure:failure?.stack},null,2))}
if(failure)throw failure
console.log(JSON.stringify({checks,errors,unknown},null,2))
