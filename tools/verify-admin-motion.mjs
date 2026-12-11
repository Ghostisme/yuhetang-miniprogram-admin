import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {extname,resolve,sep} from 'node:path'
import {chromium} from 'playwright'
import {mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

// Test the actual build with trusted mouse/touch events, never a production API.
const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1]}
const dist=resolve(arg('--dist')||'dist')
const output=resolve(arg('--output')||'backups/admin-motion')
const index=await readFile(resolve(dist,'index.html'))
const hash=data=>createHash('sha256').update(data).digest('hex')
await mkdir(output,{recursive:true})
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp'}
const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname
  const path=resolve(dist,'.'+pathname)
  if(path!==dist&&!path.startsWith(dist+sep)){res.writeHead(400);res.end();return}
  try{const body=await readFile(path);res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream'});res.end(body)}
  catch{res.writeHead(200,{'Content-Type':'text/html'});res.end(index)}
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const origin=`http://127.0.0.1:${server.address().port}`
const report={status:'failed',builtIndexSha256:hash(index),liveApisUsed:false,checks:[],errors:[],unknown}
const cases=[
  {channel:'chrome',width:1366,hq:true,guidesSeen:true},
  {channel:'chrome',width:1366,hq:false,guidesSeen:false},
  {channel:'chrome',width:390,hq:true,guidesSeen:false},
  {channel:'msedge',width:1366,hq:true,guidesSeen:true},
]
let failed=false
async function until(check,message){
  const deadline=Date.now()+1800
  do{if(await check())return;await new Promise(done=>setTimeout(done,30))}while(Date.now()<deadline)
  throw new Error(message)
}
try{
  for(const config of cases){
    const browser=await chromium.launch({channel:config.channel,headless:true})
    try{for(const reducedMotion of ['no-preference','reduce']){
      const name=`${config.channel}-${config.width}-${config.hq?'hq':'store'}-${reducedMotion}`
      const result={name,...config,reducedMotion,pass:false}
      report.checks.push(result)
      const context=await browser.newContext({viewport:{width:config.width,height:850},hasTouch:config.width<600,reducedMotion})
      await mockAdmin(context,config.hq,{guidesSeen:config.guidesSeen})
      await context.route('**/api/admin/customers/*/wallets**',route=>route.fulfill({json:{accounts:[],member:null,source:'KU52',syncState:'READY'}}))
      const page=await context.newPage();page.setDefaultTimeout(4500)
      const errors=[],queries=[]
      page.on('pageerror',e=>errors.push(e.message))
      page.on('request',req=>{if(new URL(req.url()).pathname==='/api/admin/customers')queries.push(new URL(req.url()).search)})
      const click=async locator=>config.width<600?locator.tap():locator.click()
      try{
        await page.goto(origin)
        await page.locator('.operations').waitFor()
        const toggle=page.getByRole('button',{name:'打开管理导航',exact:true})
        if(await toggle.isVisible()){
          await click(toggle)
          await click(page.locator('.ops-mobile-navigation').getByRole('button',{name:'客户档案',exact:true}))
          await until(async()=>await page.locator('.admin-navigation-drawer .ant-drawer-mask:visible').count()===0,'Navigation mask must be removed')
        }else await click(page.locator('.ops-sidebar').getByRole('button',{name:'客户档案',exact:true}))
        await page.locator('.customer-filters').waitFor()
        if(!config.guidesSeen){
          const skip=page.getByRole('button',{name:'跳过',exact:true})
          // Both legacy auto-open and explicit replay must leave no blocking layer.
          await page.waitForTimeout(700)
          if(!await skip.isVisible())await click(page.getByRole('button',{name:'客户档案操作引导',exact:true}))
          await skip.waitFor();await click(skip)
          await until(async()=>await page.locator('.ant-tour:visible').count()===0,'Tour must close')
        }
        for(const [label,option] of [['会员状态','会员'],['客户来源','小程序']]){
          const combo=page.getByRole('combobox',{name:label,exact:true})
          await click(combo);await click(page.getByRole('option',{name:option,exact:true}))
          await until(async()=>await combo.getAttribute('aria-expanded')==='false','Select state must close')
          await until(async()=>await page.locator('.ant-select-dropdown:visible').count()===0,'Closed select must not leave an invisible/visible popup')
        }
        assert(queries.some(q=>new URLSearchParams(q).get('member')==='MEMBER'),'Member filter must reach API')
        assert(queries.some(q=>new URLSearchParams(q).get('source')==='MINIPROGRAM'),'Source filter must reach API')
        const combo=page.getByRole('combobox',{name:'联系电话状态',exact:true})
        await click(combo);await click(page.locator('.customer-directory h3'))
        await until(async()=>await page.locator('.ant-select-dropdown:visible').count()===0,'Outside click must close popup')
        await click(combo);await page.keyboard.press('Escape')
        await until(async()=>await page.locator('.ant-select-dropdown:visible').count()===0,'Escape must close popup')
        const count=queries.length
        await click(page.getByRole('button',{name:'刷新客户档案',exact:true}))
        await page.emulateMedia({reducedMotion:reducedMotion==='reduce'?'no-preference':'reduce'})
        await click(page.getByRole('combobox',{name:'会员状态',exact:true}))
        await click(page.getByRole('option',{name:'非会员',exact:true}))
        await until(async()=>await page.locator('.ant-select-dropdown:visible').count()===0,'Runtime motion preference changes must not strand a popup')
        await until(async()=>queries.length>count,'Refresh must run exactly after click')
        await click(page.getByRole('button',{name:'维护档案',exact:true}).first())
        await page.locator('.ant-modal:visible').waitFor()
        await click(page.locator('.ant-modal-close:visible'))
        await until(async()=>await page.locator('.ant-modal-wrap:visible').count()===0,'Closed modal must not retain a click-blocking wrapper')
        await click(page.getByRole('button',{name:'会员余额',exact:true}).first())
        await page.locator('.ant-drawer-close:visible').waitFor()
        await click(page.locator('.ant-drawer-close:visible'))
        await until(async()=>await page.locator('.ant-drawer-mask:visible').count()===0,'Closed drawer must remove mask')
        await click(page.getByRole('button',{name:'刷新客户档案',exact:true}))
        assert.deepEqual(errors,[],'No runtime errors')
        result.pass=true;result.customerRequests=queries.length
        console.log(`PASS ${name}: filters, outside/Escape, refresh, modal, drawer, guide`)
      }catch(error){
        failed=true;result.failure=error.message;report.errors.push({name,exception:error.message,pageErrors:errors})
        await page.screenshot({path:resolve(output,`${name}-failed.png`)})
        console.log(`FAIL ${name}: ${error.message.split('\n')[0]}`)
      }finally{await context.close()}
    }}finally{await browser.close()}
  }
  assert.deepEqual(unknown,[],'All requests must be known local fixtures')
  if(failed)throw new Error('One or more interaction checks failed')
  report.status='passed'
}finally{
  await writeFile(resolve(output,'result.json'),JSON.stringify(report,null,2))
  await new Promise(done=>server.close(done))
}
