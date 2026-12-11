import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const out=resolve('backups/member-query-speed');await mkdir(out,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],errors=[],stamp=new Date().toISOString()
try {
  for(const width of [1440,768,390,320]) {
    const context=await browser.newContext({viewport:{width,height:960}});await mockAdmin(context,true)
    const state={sync:'WAITING',ready:false,fail:false,walletReads:0,historyReads:0,sourceRequests:0,customer:'a'}
    const sync=()=>({enabled:true,state:state.sync,priorityQueued:state.sync==='WAITING',lastSuccess:state.ready?stamp:undefined,historyComplete:false,stale:!state.ready})
    await context.route('**/api/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname,json=data=>route.fulfill({json:data})
      if(path==='/api/admin/me')return json({id:'speed-hq',name:'测试总部',hq:true,storeId:'',permissions:['customers:read','wallets:read']})
      if(path==='/api/admin/customers')return json({items:['a','b'].map(id=>({id,name:`测试客户 ${id}`,phone:'139****6101',memberVerified:true,sources:['IMPORT'],storeId:'yuyao'})),total:2})
      if(/\/member-source\/refresh$/.test(path)) {state.sourceRequests++;return json(sync())}
      if(/\/wallets$/.test(path)&&req.method()==='GET') {
        state.walletReads++
        if(state.fail)return route.fulfill({status:500,json:{message:'测试网络异常，请稍后重试'}})
        const customer=path.split('/')[4]
        return json({dataSource:'KU52',localMaintenanceEnabled:false,sourceSync:sync(),accounts:!state.ready?[]:[{id:'ku52-'+customer,storeId:'yuyao',storeName:'余姚路店',source:'KU52',cardNumber:'CARD-'+customer,label:'储值卡',balanceFen:customer==='a'?601800:153300,version:1,openingAsOf:stamp,updatedAt:stamp}],balanceKnown:state.ready,balanceScope:'KU52_ONLY'})
      }
      if(/\/consumption-records$/.test(path)&&req.method()==='GET') {
        state.historyReads++
        if(state.fail)return route.fulfill({status:500,json:{message:'测试消费查询异常'}})
        return json({dataSource:'KU52',localMaintenanceEnabled:false,sourceSync:sync(),items:!state.ready?[]:[{id:'order-a',storeId:'yuyao',storeName:'余姚路店',source:'KU52',projectName:'同步完成的消费',paidFen:12000,businessAt:stamp,referenceNo:'ORDER-A',status:'RECORDED',version:1}],total:state.ready?1:0,pageSize:20})
      }
      return route.fallback()
    })
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.clock.install()
    const settle=async()=>{await page.clock.runFor(350);await page.waitForTimeout(60)}
    try {
      await page.goto(server.base+'/admin');await page.getByRole('button',{name:'会员余额',exact:true}).first().click()
      let drawer=page.locator('.member-wallet-drawer');await drawer.locator('.member-source-status').getByText('查询已排队，等待后台接收',{exact:true}).waitFor();await settle()
      assert.equal(state.walletReads,1)
      state.sync='READY';state.ready=true
      await page.clock.fastForward(2100);await drawer.getByText('CARD-a',{exact:false}).waitFor();await settle()
      assert.equal(state.sourceRequests,0,'First lookup/poll must not require the refresh button')
      assert.equal(state.walletReads,2,'Pending lookup polls after two seconds')
      const count=state.walletReads;await page.clock.fastForward(3000);await settle();assert.equal(state.walletReads,count,'Ready data must return to slower polling')
      state.fail=true;await page.clock.fastForward(15000);await drawer.getByText('测试网络异常，请稍后重试',{exact:true}).waitFor()
      assert.match(await drawer.innerText(),/6,018\.00/,'Network error must retain verified card data')
      state.fail=false;await page.clock.fastForward(15000);await settle()
      assert.match(await drawer.innerText(),/6,018\.00/)
      assert(!/Invalid Date/.test(await drawer.innerText()))
      await page.screenshot({path:resolve(out,`wallet-${width}.png`),animations:'disabled'})
      await drawer.locator('.ant-drawer-close').click();await settle()
      state.sync='WAITING';state.ready=false
      await page.getByRole('button',{name:'会员余额',exact:true}).nth(1).click();drawer=page.locator('.member-wallet-drawer')
      await drawer.locator('.member-source-status').getByText('查询已排队，等待后台接收',{exact:true}).waitFor();await settle()
      assert.equal(await drawer.getByText('CARD-a',{exact:false}).count(),0,'No previous customer data leaks into another customer')
      state.sync='READY';state.ready=true;await page.clock.fastForward(2100);await drawer.getByText('CARD-b',{exact:false}).waitFor()
      assert.match(await drawer.innerText(),/1,533\.00/)
      await drawer.locator('.ant-drawer-close').click();await settle()
      state.sync='WAITING';state.ready=false
      await page.getByRole('button',{name:'消费记录',exact:true}).first().click()
      const history=page.locator('.customer-consumption-drawer')
      await history.locator('.member-source-status').getByText('查询已排队，等待后台接收',{exact:true}).waitFor();await settle()
      assert.equal(state.historyReads,1)
      state.sync='READY';state.ready=true;await page.clock.fastForward(2100)
      await history.getByText('同步完成的消费',{exact:true}).waitFor();await settle();assert.equal(state.historyReads,2)
      assert.equal(state.sourceRequests,0)
      const readyCount=state.historyReads;await page.clock.fastForward(3000);await settle();assert.equal(state.historyReads,readyCount)
      await history.getByLabel('开始日期',{exact:true}).fill('2025-01-01');await settle()
      assert.equal(state.sourceRequests,0,'Date filters do not query or queue the source')
      state.fail=true;await page.clock.fastForward(15000);await history.getByText('测试消费查询异常',{exact:true}).waitFor()
      assert.equal(await history.getByText('同步完成的消费',{exact:true}).count(),1,'Transient errors retain verified consumption records')
      state.fail=false;await page.clock.fastForward(15000);await settle()
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      await page.screenshot({path:resolve(out,`history-${width}.png`),animations:'disabled'})
      checks.push(`${width}px: first query updates in 2s polling without refresh, ready data uses 15s polling, errors retain last snapshot, customer isolation, filters never query source`)
    } finally {await context.close()}
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
  const report={status:'passed',builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),liveApisUsed:false,realSourceTimingMeasured:false,checks,errors,unknown}
  await writeFile(resolve(out,'result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2))
} finally {await browser.close();await server.close()}
