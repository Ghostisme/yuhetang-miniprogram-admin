import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

// All calls are intercepted locally. Do not contact KU52 or change real customer records.
const out=resolve('backups/consumption-scroll')
await mkdir(out,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const results=[],errors=[]
const builtIndexSha256=createHash('sha256').update(await readFile('dist/index.html')).digest('hex')
const sizes=[[320,480],[320,568],[390,844],[600,800],[768,1024],[844,390],[1024,768],[1440,900],[1920,1080]]
const stamp='2026-11-25T12:14:00Z',reference='ORDER-000000000000000000000000000000000000000000000123'
const note='用于验证的完整消费说明，查看详情时必须保留所有内容。\n'.repeat(10)+'说明结束'
let activePage,passed=false
const geometry=page=>page.evaluate(()=>{
  const root=document.querySelector('.customer-consumption-drawer'),list=root.querySelector('.consumption-admin-records')
  const box=selector=>{const r=root.querySelector(selector).getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
  const body=root.querySelector('.ant-drawer-body')
  return {width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,windowScroll:scrollY,
    outerScroll:body.scrollTop,outerHeight:body.clientHeight,outerContent:body.scrollHeight,backgroundScroll:document.querySelector('.ops-main').scrollTop,
    listScroll:list.scrollTop,listLeft:list.scrollLeft,listHeight:list.clientHeight,listContent:list.scrollHeight,listWidth:list.clientWidth,listFullWidth:list.scrollWidth,
    list:box('.consumption-admin-records'),heading:box('.ant-drawer-header'),controls:box('.consumption-admin-controls'),
    filters:box('.consumption-admin-filters'),footer:box('.consumption-admin-footer'),tableHeading:box('thead th')}
})
async function settled(page){await page.clock.runFor(350);await page.waitForTimeout(80);await page.locator('.customer-consumption-drawer').evaluate(async node=>{await Promise.all(node.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})))})}
async function frame(page,name){
  const g=await geometry(page)
  assert(g.documentWidth<=g.width+1,`${name}: the page overflows horizontally`)
  assert(g.list.x>=-1&&g.list.right<=g.width+1,`${name}: table must fit the viewport`)
  assert.equal(g.outerScroll,0,`${name}: the drawer itself scrolls`)
  assert(g.outerContent<=g.outerHeight+1,`${name}: content exceeds the drawer body`)
  assert(g.listHeight>=95,`${name}: table has too little remaining space ${JSON.stringify(g)}`)
  assert(g.footer.bottom<=g.height+1,`${name}: pagination is off screen`)
  assert(g.list.bottom<=g.footer.y,`${name}: table overlaps the footer`)
  assert(g.controls.bottom<=g.list.y,`${name}: controls overlap the table`)
  assert(Math.abs(g.tableHeading.y-g.list.y-1)<2,`${name}: table heading must stay pinned inside the table`)
  return g
}
try{
  for(const [width,height] of sizes){
    const context=await browser.newContext({viewport:{width,height},hasTouch:width<=600})
    await mockAdmin(context)
    const state={requests:[],refreshes:0,writes:0,empty:false,fail:false,sync:'READY'}
    await context.route('**/api/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname,json=data=>route.fulfill({json:data})
      if(path==='/api/admin/me')return json({id:'scroll-hq',name:'测试总部',hq:true,storeId:'',permissions:['customers:read','wallets:read','wallets:write']})
      if(path==='/api/admin/customers')return json({items:[{id:'scroll-customer',name:'布局测试会员',memberVerified:true,storeId:'bailemen',sources:['IMPORT']}],total:1})
      if(path==='/api/admin/customers/scroll-customer/member-source/refresh'){
        assert.equal(req.method(),'POST');state.refreshes++;return json({enabled:true,state:state.sync})
      }
      if(path==='/api/admin/customers/scroll-customer/consumption-records'){
        if(req.method()!=='GET'){state.writes++;return route.fulfill({status:409,json:{message:'Source records are read-only'}})}
        const params=Object.fromEntries(url.searchParams);state.requests.push(params)
        if(state.fail){state.fail=false;return route.fulfill({status:500,json:{message:'测试连接异常，请刷新重试'}})}
        const page=Number(params.page)||1
        return json({dataSource:'KU52',localMaintenanceEnabled:false,pageSize:20,total:state.empty?0:60,
          sourceSync:{enabled:true,state:state.sync,lastSuccess:stamp,stale:state.sync!=='READY',historyComplete:false},
          items:state.empty?[]:Array.from({length:20},(_,i)=>({id:`record-${page}-${i}`,storeId:params.storeId||'bailemen',storeName:params.storeId==='yuyao'?'余姚门店':'百乐门店',
            source:'KU52',projectName:`示例消费项目 ${page}-${i}`,businessAt:stamp,paidFen:i===2?0:12800+i,referenceNo:reference+i,
            publicNote:note,accountLabel:'原系统储值卡',balanceAfterFen:0,status:i===1?'REVERSED':'RECORDED',version:1}))})
      }
      return route.fallback()
    })
    const page=await context.newPage();activePage=page
    page.on('pageerror',error=>errors.push(error.message))
    await page.clock.install()
    await page.goto(server.base+'/admin')
    await page.getByRole('button',{name:'消费记录',exact:true}).click()
    const drawer=page.locator('.customer-consumption-drawer'),list=drawer.locator('.consumption-admin-records')
    await drawer.getByText('示例消费项目 1-0',{exact:true}).waitFor();await settled(page)
    const initial=await frame(page,`${width}x${height}`)
    assert(initial.listContent>initial.listHeight+300,'Fixture must actually scroll')
    assert.equal(await drawer.getByRole('button',{name:'补录历史消费',exact:true}).count(),0)
    assert.equal(await drawer.getByRole('button',{name:'作废历史记录',exact:true}).count(),0)
    await list.hover();await page.mouse.wheel(0,450);await settled(page)
    const scrolled=await frame(page,'wheel')
    assert(scrolled.listScroll>0,'Mouse wheel must scroll the records')
    for(const key of ['heading','controls','filters','footer'])assert.deepEqual(scrolled[key],initial[key],`${key} moved with records`)
    assert.equal(scrolled.backgroundScroll,initial.backgroundScroll,'Background page must not move')
    await list.evaluate(el=>{el.scrollTop=el.scrollHeight});await page.mouse.wheel(0,800);await settled(page)
    assert.equal((await frame(page,'scroll-end')).backgroundScroll,initial.backgroundScroll,'No scroll chaining')
    await list.evaluate(el=>{el.scrollTop=0});await list.focus();await page.keyboard.press('PageDown');await settled(page)
    assert((await frame(page,'keyboard')).listScroll>0,'Keyboard must scroll the focused table')
    // Native keyboard scroll easing uses the compositor clock, not page.clock.
    await page.waitForTimeout(400)
    if(width<=600){
      const cdp=await context.newCDPSession(page),r=initial.list
      await list.evaluate(el=>{el.scrollTop=0})
      const x=Math.round(r.x+r.width/2),y=Math.round(r.bottom-12),distance=Math.min(130,r.height-28)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
      for(let i=1;i<=8;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-distance*i/8}]});await page.clock.runFor(20)}
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settled(page)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settled(page)
      assert((await frame(page,'touch')).listScroll>0,'Touch must scroll the table')
      await cdp.detach()
    }
    // Reading position survives both UI refresh and scheduled GETs; filters/pages reset it.
    await list.evaluate(el=>{el.scrollTop=240});const position=(await geometry(page)).listScroll
    const requestCount=state.requests.length
    await drawer.getByRole('button',{name:'刷新消费记录',exact:true}).click();await settled(page)
    assert(state.requests.length>requestCount);assert.equal(state.refreshes,1)
    assert.equal((await frame(page,'manual-refresh')).listScroll,position)
    await page.clock.fastForward(16000);await settled(page)
    assert.equal((await frame(page,'auto-refresh')).listScroll,position)
    await drawer.locator('.ant-pagination-next').click();await drawer.getByText('示例消费项目 2-0',{exact:true}).waitFor();await settled(page)
    assert.equal((await geometry(page)).listScroll,0)
    const sourceRefreshes=state.refreshes
    await drawer.getByLabel('开始日期',{exact:true}).fill('2025-01-01');await drawer.getByText('示例消费项目 1-0',{exact:true}).waitFor();await settled(page)
    assert.equal(state.requests.at(-1).from,'2025-01-01');assert.equal(state.requests.at(-1).page,'1')
    assert.equal(state.refreshes,sourceRefreshes,'Date filtering must not start source synchronization')
    await drawer.getByRole('combobox',{name:'消费门店',exact:true}).click();await settled(page)
    await page.getByRole('option',{name:'余姚门店',exact:true}).click();await settled(page)
    assert.equal(state.requests.at(-1).storeId,'yuyao');assert.equal((await geometry(page)).listScroll,0)
    await drawer.getByRole('button',{name:'查看数据来源与同步说明',exact:true}).click();await settled(page)
    await page.getByText('当前仅包含已取得的消费记录，不代表完整历史；日期仅用于过滤已有记录。',{exact:true}).waitFor()
    await drawer.getByRole('button',{name:'查看数据来源与同步说明',exact:true}).click();await settled(page)
    await page.screenshot({path:resolve(out,`${width}x${height}-table.png`),animations:'disabled'})
    // Wide columns only scroll inside the table; all original details remain accessible.
    await list.evaluate(el=>{el.scrollLeft=el.scrollWidth})
    if(initial.listFullWidth>initial.listWidth+1)assert((await geometry(page)).listLeft>0)
    await drawer.locator('.consumption-admin-record').first().getByRole('button',{name:'详情',exact:true}).click();await settled(page)
    const detail=page.getByRole('dialog',{name:'消费记录详情',exact:true})
    await detail.getByText(reference+'0',{exact:true}).waitFor()
    assert.match(await detail.innerText(),/说明结束/)
    assert.match(await detail.innerText(),/消费后余额[\s\S]*0\.00/,'A zero balance is still displayed')
    assert.equal(await detail.getByRole('button',{name:'作废历史记录',exact:true}).count(),0)
    await detail.getByRole('button',{name:'关闭详情',exact:true}).click();await settled(page)
    await list.evaluate(el=>{el.scrollLeft=0})
    state.fail=true;await drawer.getByRole('button',{name:'刷新消费记录',exact:true}).click();await settled(page)
    await drawer.getByText('测试连接异常，请刷新重试',{exact:true}).waitFor()
    assert.equal(await drawer.locator('.consumption-admin-record').count(),20,'Error must preserve previously loaded rows')
    await frame(page,'error')
    state.empty=true;state.sync='LOGIN_REQUIRED';await drawer.getByRole('button',{name:'刷新消费记录',exact:true}).click();await settled(page)
    await drawer.locator('.member-source-status').getByText('查询已中止：酷鼠登录失效',{exact:true}).waitFor()
    await drawer.locator('.data-empty').getByText('查询已中止：酷鼠登录失效',{exact:true}).waitFor();await frame(page,'empty')
    assert.equal(state.writes,0)
    results.push({width,height,tableHeight:initial.listHeight,checks:['fixed title, filters and pagination','sticky table heading','mouse and keyboard inner scrolling','no page scroll chaining','refresh keeps position','filter and page reset','source read-only','full details and zero balance','empty/error layouts',...(width<=600?['touch scrolling']:[])]})
    await context.close()
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[]);passed=true
}catch(error){
  if(activePage&&!activePage.isClosed()){
    await activePage.screenshot({path:resolve(out,'failure.png'),animations:'disabled'})
    await writeFile(resolve(out,'failure.json'),JSON.stringify({error:String(error),geometry:await geometry(activePage)},null,2))
  }
  throw error
}finally{
  const report={status:passed?'passed':'failed',builtIndexSha256,liveApisUsed:false,realBalancesChanged:false,results,errors,unknown}
  await writeFile(resolve(out,'result.json'),JSON.stringify(report,null,2)+'\n')
  await browser.close();await server.close();console.log(JSON.stringify(report,null,2))
}
