import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {extname,resolve,sep} from 'node:path'
import {chromium} from 'playwright'
import {mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1]}
const dist=resolve(arg('--dist')||'dist'),output=resolve(arg('--output')||'backups/admin-cache')
const index=await readFile(resolve(dist,'index.html'))
const release=JSON.parse(await readFile(resolve(dist,'admin-version.json'),'utf8'))
assert(index.toString().includes(`content="${release.version}"`),'Entry and manifest must be one build')
await mkdir(output,{recursive:true})
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.json':'application/json'}
const server=createServer(async(req,res)=>{
  const path=resolve(dist,'.'+new URL(req.url,'http://localhost').pathname)
  if(path!==dist&&!path.startsWith(dist+sep)){res.writeHead(400);res.end();return}
  try{const body=await readFile(path);res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(body)}
  catch{res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-cache'});res.end(index)}
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const origin=`http://127.0.0.1:${server.address().port}`
const report={status:'failed',builtIndexSha256:createHash('sha256').update(index).digest('hex'),liveApisUsed:false,checks:[],errors:[],unknown}
const browser=await chromium.launch({channel:'chrome',headless:true})
async function record(name,fn){await fn();report.checks.push(name);console.log('PASS '+name)}
try{
  for(const width of [1366,390]){
    const context=await browser.newContext({viewport:{width,height:850},reducedMotion:'reduce'})
    await mockAdmin(context,true,{guidesSeen:true})
    let mode='current',requests=[]
    const next={...release,version:release.version+'-next'}
    await context.route('**/admin-version.json*',route=>{
      requests.push({url:route.request().url(),headers:route.request().headers()})
      if(mode==='html')return route.fulfill({contentType:'text/html',body:'<!doctype html><html>Not a manifest</html>'})
      if(mode==='bad')return route.fulfill({json:{schema:1,version:'https://invalid.invalid/',builtAt:'invalid'}})
      if(mode==='error')return route.fulfill({status:503,json:{message:'offline fixture'}})
      return route.fulfill({json:mode==='next'?next:mode==='rollback'?{...release,version:'old-build'}:release})
    })
    const page=await context.newPage();page.setDefaultTimeout(5000)
    await page.clock.install()
    page.on('pageerror',error=>report.errors.push(error.message))
    let navigations=0;page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations++})
    const initialCheck=page.waitForResponse(r=>new URL(r.url()).pathname==='/admin-version.json')
    await page.goto(origin+'/?keep=1#customer')
    await page.locator('.operations').waitFor()
    await initialCheck
    const notice=page.getByRole('status',{name:'管理后台更新提示'})
    await record(`${width}: current version and no-cache public request`,async()=>{
      assert.equal(await notice.count(),0)
      assert(requests.length>0)
      assert(requests.every(r=>new URL(r.url).searchParams.has('_check')))
      assert(requests.every(r=>!r.headers.authorization&&!r.headers.cookie))
      assert(requests.every(r=>r.headers['cache-control']?.includes('no-cache')))
    })
    await record(`${width}: invalid responses never force reload`,async()=>{
      for(const failed of ['html','bad','error']){
        mode=failed
        const checked=page.waitForResponse(r=>new URL(r.url()).pathname==='/admin-version.json')
        await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await checked
        await page.waitForTimeout(50)
        assert.equal(await notice.count(),0)
      }
      assert.equal(navigations,1)
    })
    const menu=page.getByRole('button',{name:'打开管理导航',exact:true})
    if(await menu.isVisible()){
      await menu.click();await page.locator('.ops-mobile-navigation').getByRole('button',{name:'客户档案',exact:true}).click()
    }else await page.locator('.ops-sidebar').getByRole('button',{name:'客户档案',exact:true}).click()
    const input=page.getByRole('textbox',{name:'搜索客户',exact:true})
    await input.fill('尚未保存的测试输入')
    await record(`${width}: periodic detection keeps the existing page and input`,async()=>{
      mode='next';await page.clock.fastForward(61000)
      await notice.waitFor()
      assert.equal(navigations,1)
      assert.equal(await input.inputValue(),'尚未保存的测试输入')
      const box=await notice.boundingBox()
      assert(box.x>=0&&box.x+box.width<=width+1&&box.y>=0&&box.y+box.height<=851)
    })
    await record(`${width}: cancel refresh keeps unsaved input`,async()=>{
      await notice.getByRole('button',{name:'刷新更新',exact:true}).click()
      await page.getByRole('button',{name:'稍后再说',exact:true}).click()
      assert.equal(await input.inputValue(),'尚未保存的测试输入')
      assert.equal(navigations,1)
    })
    await record(`${width}: rollback is detected, not hidden by version ordering`,async()=>{
      mode='rollback'
      const checked=page.waitForResponse(r=>new URL(r.url()).pathname==='/admin-version.json')
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));await checked
      await page.waitForTimeout(50)
      await notice.waitFor()
      mode='current';await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
      await notice.waitFor({state:'detached'})
    })
    await record(`${width}: failed lazy resource offers manual refresh, never loops`,async()=>{
      const handled=await page.evaluate(()=>!window.dispatchEvent(new Event('vite:preloadError',{cancelable:true})))
      assert(handled)
      await notice.getByText('页面资源未能加载',{exact:true}).waitFor()
      assert.equal(navigations,1)
    })
    await page.screenshot({path:resolve(output,`update-${width}.png`)})
    await record(`${width}: explicit refresh preserves login and deep-link parameters`,async()=>{
      mode='next'
      await page.evaluate(()=>{sessionStorage.setItem('cache-test-token','keep');localStorage.setItem('cache-test-preference','keep');window.dispatchEvent(new Event('focus'))})
      await notice.getByText('管理后台有新版本',{exact:true}).waitFor()
      await notice.getByRole('button',{name:'刷新更新',exact:true}).click()
      await page.getByRole('button',{name:'已保存，刷新更新',exact:true}).click()
      await page.waitForURL(url=>url.searchParams.get('__yht_release')===next.version)
      await page.locator('.operations').waitFor()
      const url=new URL(page.url())
      assert.equal(url.searchParams.get('keep'),'1');assert.equal(url.hash,'#customer')
      const stored=await page.evaluate(()=>[sessionStorage.getItem('yht-admin-token'),sessionStorage.getItem('cache-test-token'),localStorage.getItem('cache-test-preference')])
      assert.deepEqual(stored,['appearance-fixture','keep','keep'])
      assert.equal(navigations,2)
    })
    await context.close()
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(unknown,[])
  report.status='passed'
}catch(error){report.errors.push(error.stack||String(error));throw error}
finally{
  await browser.close();await new Promise(done=>server.close(done))
  await writeFile(resolve(output,'result.json'),JSON.stringify(report,null,2))
}
