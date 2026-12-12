import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const out=resolve('backups/member-source-progress');await mkdir(out,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'chrome',headless:true})
const report={status:'failed',builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),liveApisUsed:false,checks:[],errors:[],unknown}
let activePage
try{
  for(const [width,height] of [[1366,900],[390,844],[320,568]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'})
    await mockAdmin(context,true)
    const state={status:'WAITING',queued:true,ready:false,failRead:false,failPost:false,lastAttempt:'',lastSuccess:'',historyError:'',posts:0,hold:false,release:null}
    const sync=()=>({enabled:true,state:state.status,priorityQueued:state.queued,lastAttempt:state.lastAttempt,lastSuccess:state.lastSuccess,stale:!state.ready,historyComplete:false,historyError:state.historyError,historyState:state.historyError?'ERROR':'READY',historyLastSuccess:state.lastSuccess})
    await context.route('**/api/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname,json=data=>route.fulfill({json:data})
      if(path==='/api/admin/me')return json({id:'progress-hq',name:'测试总部',hq:true,storeId:'',permissions:['customers:read','wallets:read']})
      if(path==='/api/admin/customers')return json({items:[{id:'progress-a',name:'合成测试会员',phone:'139****6001',memberVerified:true,storeId:'bailemen',sources:['IMPORT']}],total:1})
      if(path.endsWith('/member-source/refresh')){
        assert.equal(req.method(),'POST');state.posts++
        if(state.failPost)return route.fulfill({status:500,json:{message:'测试：查询申请未能提交'}})
        if(state.hold)await new Promise(done=>{state.release=done})
        state.queued=true;return json(sync())
      }
      if(path.endsWith('/wallets')||path.endsWith('/consumption-records')){
        assert.equal(req.method(),'GET')
        if(state.failRead)return route.fulfill({status:500,json:{message:'测试：状态检查暂时失败'}})
        const info={dataSource:'KU52',localMaintenanceEnabled:false,sourceSync:sync()}
        if(path.endsWith('/wallets'))return json({...info,accounts:state.ready?[{id:'ku52-fixture',storeId:'bailemen',storeName:'测试门店',source:'KU52',cardNumber:'TEST-CARD',label:'测试储值卡',balanceFen:601800,version:1,openingAsOf:state.lastSuccess,updatedAt:state.lastSuccess}]:[],balanceKnown:state.ready})
        return json({...info,items:state.ready?[{id:'ku52-order',storeId:'bailemen',storeName:'测试门店',source:'KU52',projectName:'合成消费记录',paidFen:12000,businessAt:state.lastSuccess,referenceNo:'TEST-ORDER',status:'RECORDED',version:1}]:[],total:state.ready?1:0,pageSize:20})
      }
      return route.fallback()
    })
    const page=await context.newPage();activePage=page;page.setDefaultTimeout(6000)
    page.on('pageerror',error=>report.errors.push(error.message));await page.clock.install()
    const settle=async()=>{await page.clock.runFor(250);await page.waitForTimeout(50)}
    const check=async(name,fn)=>{await fn();report.checks.push(`${width}: ${name}`);console.log('PASS '+width+' '+name)}
    await page.goto(server.base+'/admin');await page.getByRole('button',{name:'会员余额',exact:true}).click();await settle()
    let drawer=page.locator('.member-wallet-drawer'),status=drawer.locator('.member-source-status'),button=drawer.getByRole('button',{name:'刷新会员余额',exact:true})
    await check('first lookup queues without a manual sync, reports elapsed wait',async()=>{
      await status.getByText('查询已排队，等待后台接收',{exact:true}).waitFor()
      assert.equal(state.posts,0)
      await page.clock.fastForward(31000);await settle()
      await status.getByText(/等待较久/).waitFor()
      await status.getByText(/本页已等待/).waitFor()
      await page.screenshot({path:resolve(out,`waiting-${width}.png`),animations:'disabled'})
      await button.click();await settle();assert.equal(state.posts,0,'Checking an active task must not requeue it')
    })
    await check('worker starts, then authorization failure is a terminal result',async()=>{
      state.status='SYNCING';state.queued=false;state.lastAttempt=new Date().toISOString()
      await page.clock.fastForward(2100);await settle();await status.getByText('后台正在同步酷鼠数据',{exact:true}).waitFor()
      await page.screenshot({path:resolve(out,`syncing-${width}.png`),animations:'disabled'})
      state.status='LOGIN_REQUIRED'
      await page.clock.fastForward(2100);await settle()
      await status.getByText('查询已中止：酷鼠登录失效',{exact:true}).waitFor()
      assert.equal(await status.locator('.member-source-stage').count(),0)
      assert.doesNotMatch(await drawer.innerText(),/资料待查询|等待酷鼠资料核对/)
      assert.equal(await button.innerText(),'重试查询')
      assert(!/¥\s*0[.,]00/.test(await drawer.innerText()))
      await page.screenshot({path:resolve(out,`failure-${width}.png`),animations:'disabled'})
    })
    await check('retry has immediate feedback, prevents double-submit and keeps previous failure visible',async()=>{
      state.hold=true;await button.click();await settle()
      assert(await button.isDisabled());assert.equal(state.posts,1)
      await status.getByText('正在提交查询请求…',{exact:true}).waitFor()
      state.release();state.hold=false;await settle()
      await status.getByText('重新查询已排队，尚未开始',{exact:true}).waitFor()
      assert.match(await status.innerText(),/上一轮因酷鼠登录失效/)
      await button.click();await settle();assert.equal(state.posts,1)
    })
    await check('completion updates data and no longer shows waiting; read errors preserve snapshot',async()=>{
      state.status='READY';state.queued=false;state.ready=true;state.lastSuccess=new Date().toISOString()
      await page.clock.fastForward(2100);await settle();await drawer.getByText('TEST-CARD',{exact:false}).waitFor()
      await status.getByText('酷鼠数据同步成功',{exact:true}).waitFor()
      assert.equal(await status.locator('.member-source-stage').count(),0)
      assert.match(await drawer.innerText(),/6,018\.00/)
      state.failRead=true;await page.clock.fastForward(15100);await settle()
      assert.match(await drawer.innerText(),/6,018\.00/)
      await status.getByText(/最近一次状态检查失败/).waitFor();state.failRead=false
    })
    await check('deferred consumption does not hide the current balance or pretend all history succeeded',async()=>{
      state.historyError='SOURCE_ORDER_STATUS_UNKNOWN';await page.clock.fastForward(15100);await settle()
      await status.getByText('会员卡余额已更新，消费记录待核对',{exact:true}).waitFor()
      assert.match(await drawer.innerText(),/6,018\.00/)
      assert.match(await status.innerText(),/消费记录更新/)
      assert.doesNotMatch(await status.innerText(),/酷鼠数据同步成功/)
      await page.screenshot({path:resolve(out,`history-deferred-${width}.png`),animations:'disabled'})
      state.historyError=''
    })
    await drawer.locator('.ant-drawer-close').click();await settle()
    state.status='WAITING';state.queued=true;state.ready=false;state.lastSuccess=''
    await page.getByRole('button',{name:'消费记录',exact:true}).click();await settle()
    drawer=page.locator('.customer-consumption-drawer');status=drawer.locator('.member-source-status');button=drawer.getByRole('button',{name:'刷新消费记录',exact:true})
    await check('consumption queue, failure, empty state and independent table scrolling are consistent',async()=>{
      await status.getByText('查询已排队，等待后台接收',{exact:true}).waitFor()
      state.status='LOGIN_REQUIRED';state.queued=false
      await page.clock.fastForward(2100);await settle()
      await status.getByText('查询已中止：酷鼠登录失效',{exact:true}).waitFor()
      assert.doesNotMatch(await drawer.locator('.data-empty').innerText(),/当前.*暂无消费记录/)
      assert.equal(await status.locator('.member-source-stage').count(),0)
      const box=await drawer.locator('.consumption-admin-records').boundingBox()
      assert(box.height>=95,`table still has room: ${box.height}`)
      assert(await drawer.getByRole('button',{name:'刷新消费记录',exact:true}).isEnabled())
      await page.screenshot({path:resolve(out,`consumption-failure-${width}.png`),animations:'disabled'})
    })
    await check('no match stays distinct; successful history and filters do not submit sync jobs',async()=>{
      state.status='NO_MATCH';await page.clock.fastForward(15100);await settle()
      await status.getByText('酷鼠未匹配到该客户',{exact:true}).waitFor()
      state.status='READY';state.ready=true;state.lastSuccess=new Date().toISOString()
      await page.clock.fastForward(15100);await settle();await drawer.getByText('合成消费记录',{exact:true}).waitFor()
      const posts=state.posts
      await drawer.getByLabel('开始日期',{exact:true}).fill('2025-01-01');await settle();assert.equal(state.posts,posts)
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    })
    await check('submission failure is distinct from status-read failure and preserves existing records',async()=>{
      state.status='ERROR';state.queued=false;state.failPost=true
      await page.clock.fastForward(15100);await settle()
      await button.click();await settle()
      await drawer.getByText('测试：查询申请未能提交',{exact:true}).waitFor()
      assert.doesNotMatch(await status.innerText(),/最近一次状态检查失败/)
      assert.doesNotMatch(await status.innerText(),/正在提交查询请求/)
      assert.equal(await drawer.getByText('合成消费记录',{exact:true}).count(),1)
      assert(await button.isEnabled())
    })
    await context.close()
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(unknown,[]);report.status='passed'
}catch(error){report.errors.push(error.stack||String(error));if(activePage&&!activePage.isClosed())await activePage.screenshot({path:resolve(out,'failure.png')});throw error}
finally{await writeFile(resolve(out,'result.json'),JSON.stringify(report,null,2));await browser.close();await server.close()}
