import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const output=resolve('backups/ku52-source');await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],errors=[]
const stamp=new Date().toISOString(),customer={id:'source-customer',name:'酷鼠测试会员',phone:'139****7001',memberVerified:true,sources:['IMPORT'],storeId:'yuyao'}
try {
  for(const width of [1440,768,390,320]) {
    const context=await browser.newContext({viewport:{width,height:1000}});await mockAdmin(context,true)
    const state={sync:'READY',empty:false,requests:[],localWrites:0}
    const sync=()=>({enabled:state.sync!=='NOT_CONFIGURED',state:state.sync,lastSuccess:state.empty?undefined:stamp,stale:state.sync!=='READY',historyComplete:false})
    const info=()=>({dataSource:'KU52',localMaintenanceEnabled:false,sourceSync:sync()})
    await context.route('**/api/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method(),json=data=>route.fulfill({json:data})
      if(path==='/api/admin/me')return json({id:'source-hq',name:'测试总部',hq:true,storeId:'',permissions:['customers:read','wallets:read','wallets:write','wallets:opening']})
      if(path==='/api/admin/customers')return json({items:[customer],total:1})
      if(path==='/api/admin/customers/source-customer/member-source/refresh') {assert.equal(method,'POST');state.requests.push(path);return json(sync())}
      if(path==='/api/admin/customers/source-customer/wallets'&&method==='GET')return json({...info(),accounts:state.empty?[]:[{id:'ku52-fixture',storeId:'yuyao',storeName:'余姚路店',label:'七折卡',source:'KU52',cardNumber:'SOURCE-001',memberNumber:'MEMBER-002',balanceFen:601800,version:1,openingAsOf:stamp,updatedAt:stamp}],balanceKnown:!state.empty,balanceScope:'KU52_ONLY',lookupStatus:state.empty?'SOURCE_PENDING':'AVAILABLE'})
      if(path==='/api/admin/customers/source-customer/consumption-records'&&method==='GET')return json({...info(),scope:'KU52_ONLY',items:state.empty?[]:[{id:'ku52-order',storeId:'yuyao',storeName:'余姚路店',source:'KU52',projectName:'源消费测试',paidFen:32500,businessAt:stamp,referenceNo:'ORDER-001',status:'RECORDED',version:1,balanceAfterFen:null}],total:state.empty?0:1,pageSize:20})
      if(method!=='GET'&&(/wallets|consumption-records/.test(path))) {state.localWrites++;return route.fulfill({status:409,json:{message:'Source mode rejects local writes'}})}
      return route.fallback()
    })
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(server.base+'/admin');await page.getByRole('button',{name:'会员余额',exact:true}).click()
      const drawer=page.locator('.member-wallet-drawer');await drawer.getByText('SOURCE-001',{exact:false}).waitFor()
      assert.match(await drawer.innerText(),/6,018\.00/)
      for(const name of ['录入期初账户','登记充值','登记消费'])assert.equal(await drawer.getByRole('button',{name,exact:true}).count(),0)
      await drawer.getByRole('button',{name:'刷新会员余额',exact:true}).click();assert.equal(state.requests.length,1)
      for(const status of ['NOT_CONFIGURED','PHONE_REQUIRED','LOGIN_REQUIRED','ERROR','NO_MATCH','WAITING','SYNCING']) {
        state.sync=status;state.empty=true;await drawer.getByRole('button',{name:'刷新会员余额',exact:true}).click()
        await drawer.locator('.data-empty').waitFor();await drawer.locator('.member-source-status').waitFor()
        assert.equal(await drawer.locator('.member-wallet-card').count(),0)
        assert(!/¥\s*0[.,]00/.test(await drawer.innerText()),'Missing source data is not a zero balance')
        assert(!/录入期初账户|登记充值|登记消费/.test(await drawer.innerText()))
      }
      state.empty=false;state.sync='LOGIN_REQUIRED';await drawer.getByRole('button',{name:'刷新会员余额',exact:true}).click();await drawer.locator('.member-wallet-card').waitFor()
      assert.match(await drawer.innerText(),/6,018\.00/);assert.match(await drawer.innerText(),/查询已中止：酷鼠登录失效/)
      await page.waitForTimeout(180)
      await page.screenshot({path:resolve(output,`source-wallet-${width}.png`)})
      await drawer.locator('.ant-drawer-close').click()
      await page.getByRole('button',{name:'消费记录',exact:true}).click()
      const history=page.locator('.customer-consumption-drawer');await history.getByText('源消费测试',{exact:true}).waitFor()
      assert.equal(await history.getByRole('button',{name:'补录历史消费',exact:true}).count(),0)
      assert.equal(await history.getByRole('button',{name:'作废历史记录',exact:true}).count(),0)
      const before=state.requests.length;await history.getByLabel('开始日期').fill('2025-01-01');await page.waitForTimeout(80)
      assert.equal(state.requests.length,before,'Dates must not request a source refresh')
      await history.getByRole('button',{name:'刷新消费记录',exact:true}).click();assert.equal(state.requests.length,before+1)
      assert.equal(state.localWrites,0)
      await page.waitForTimeout(180)
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      for(const modal of [history]) {
        const rect=await modal.getByRole('dialog').boundingBox();assert(rect&&rect.x>=-1&&rect.x+rect.width<=width+1)
      }
      await page.screenshot({path:resolve(output,`source-consumption-${width}.png`)})
      checks.push(`${width}px: source cards/consumption only, all sync states, retained balances, no local writes, authorized refresh and date filters`)
    } finally {await context.close()}
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
  const report={status:'passed',builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),liveApisUsed:false,realPaymentsUsed:false,checks,errors,unknown}
  await writeFile(resolve(output,'result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2))
} finally {await browser.close();await server.close()}
