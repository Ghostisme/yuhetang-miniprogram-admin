import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

// All API calls, identifiers and phone numbers below are local fixtures, never live customer data.
const output=resolve('backups/member-matching')
await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],errors=[],writes=[]
const customer={id:'fixture-member',customerNumber:'fixture-member',externalId:'SOURCE-5001',name:'测试会员',phone:'',phoneStatus:'UNKNOWN',memberVerified:true,memberGrade:'测试卡',matchReview:true,sources:['IMPORT']}
async function openCustomers(page){
  await page.locator('.ops-topbar').waitFor()
  const menu=page.getByRole('button',{name:'打开管理导航',exact:true})
  if(await menu.isVisible()){
    await menu.click();await page.locator('.ops-mobile-navigation').getByRole('button',{name:'客户档案',exact:true}).click()
  }else await page.locator('.ops-sidebar').getByRole('button',{name:'客户档案',exact:true}).click()
  await page.getByText('历史号码待核实',{exact:true}).waitFor()
}
async function fit(page){
  await page.waitForTimeout(300)
  const dialog=page.getByRole('dialog').last(),size=page.viewportSize(),box=await dialog.boundingBox()
  assert(box.x>=-1&&box.y>=-1&&box.x+box.width<=size.width+1&&box.y+box.height<=size.height+1,'Matching drawer fits the viewport')
  const shape=await dialog.evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth,body:element.querySelector('.ant-drawer-body')?.clientHeight,overflow:element.querySelector('.ant-drawer-body')&&getComputedStyle(element.querySelector('.ant-drawer-body')).overflowY}))
  assert(shape.scrollWidth<=shape.width+1,'Matching drawer has no horizontal overflow')
  assert(shape.body>100&&['auto','scroll'].includes(shape.overflow),'Only the drawer body scrolls')
  const footer=await page.locator('.member-matching-footer').boundingBox()
  assert(footer.y>=0&&footer.y+footer.height<=size.height+1,'Footer actions remain inside the screen')
}
try{
  for(const [width,height] of [[320,740],[390,844],[768,1024],[1366,768]]){
    const context=await browser.newContext({viewport:{width,height}});await mockAdmin(context)
    let stale=true
    await context.route('**/api/admin/customers**',async route=>{
      const request=route.request(),url=new URL(request.url()),path=url.pathname
      if(path==='/api/admin/customers')return route.fulfill({json:{items:[customer],total:1,page:1,pageSize:30}})
      const body=request.postDataJSON()
      if(path.endsWith('/member-matching/preview')){
        const proof=body.name==='测试会员'&&body.memberNumber==='CARD-5001'
        return route.fulfill({json:{customerId:customer.id,name:customer.name,memberVerified:true,evidence:{originalPhone:'13900005001!',contactPhone:'',normalizedPhone:'13900005001',needsReview:true,aliases:[]},message:'候选仅供核实，不代表已经绑定；多规则冲突不会自动合并。',candidates:[{identityId:'fixture-wechat',name:'测试微信称呼',phone:'139****5001',lastLoginAt:'2026-11-28T10:00:00+08:00',alreadyLinked:false,rules:proof?['MARKED_PHONE','MEMBER_NUMBER_AND_NAME']:['MARKED_PHONE'],conflictingProfiles:true,automatic:false,canLink:proof,canRememberPhone:false,blockReason:proof?'':'号码未唯一匹配，请填写完整会员号／卡号与档案姓名。',previewToken:'a'.repeat(64)}]}})
      }
      if(path.endsWith('/member-matching/confirm')){
        writes.push(body);assert.equal(body.verified,true);assert.equal(body.rememberPhone,false)
        assert.equal(body.memberNumber,'CARD-5001');assert(body.reason.length>=8)
        if(stale){stale=false;return route.fulfill({status:409,json:{message:'会员资料、授权或匹配结果已变化，请重新匹配后确认。'}})}
        return route.fulfill({json:{linked:true,customerId:customer.id,rememberedPhone:false}})
      }
      throw new Error(`Unexpected fixture request: ${request.method()} ${path}`)
    })
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message))
    await page.goto(server.base+'/admin');await openCustomers(page)
    await page.getByRole('button',{name:'会员匹配与关联',exact:true}).click()
    try{await page.getByText('号码未唯一匹配，请填写完整会员号／卡号与档案姓名。',{exact:true}).waitFor({timeout:3000})}
    catch(error){
      await page.screenshot({path:resolve(output,`${width}-failure.png`),animations:'disabled'})
      console.log(await page.locator('.member-matching-block').evaluate(element=>{const out=[];for(let e=element;e;e=e.parentElement){const s=getComputedStyle(e),r=e.getBoundingClientRect();out.push({tag:e.tagName,cls:e.className,display:s.display,visibility:s.visibility,opacity:s.opacity,width:r.width,height:r.height,x:r.x,y:r.y})}return out}))
      throw error
    }
    const submit=page.getByRole('button',{name:'确认关联',exact:true})
    assert(await submit.isDisabled());await fit(page)
    await page.getByRole('textbox',{name:'完整会员号或卡号',exact:true}).fill('CARD-5001')
    assert.equal(await page.locator('.member-matching-candidates').count(),0,'Editing evidence invalidates the old preview')
    await page.getByRole('button',{name:'匹配微信账号',exact:true}).click()
    const reason=page.getByRole('textbox',{name:'会员关联核实依据',exact:true})
    await reason.fill('已到店核对会员卡及原档案姓名，为测试微信本人。')
    await page.getByRole('checkbox',{name:'已核实客户本人、所选微信账号和当前会员档案属于同一人',exact:true}).check()
    assert(await page.getByRole('checkbox',{name:'保存为已核实备用号码，供以后唯一匹配使用',exact:true}).isDisabled())
    assert(await submit.isEnabled());await fit(page)
    await page.screenshot({path:resolve(output,`${width}-matching.png`),animations:'disabled'})
    await submit.click()
    await page.getByText('会员资料、授权或匹配结果已变化，请重新匹配后确认。',{exact:true}).waitFor()
    assert(await submit.isDisabled(),'Stale confirmation requires a fresh preview')
    await page.getByRole('button',{name:'匹配微信账号',exact:true}).click()
    await page.getByRole('checkbox',{name:'已核实客户本人、所选微信账号和当前会员档案属于同一人',exact:true}).check()
    await submit.click();await page.locator('.member-matching-drawer').waitFor({state:'hidden'})
    checks.push(`${width}x${height}: evidence, disabled conflict alias, preview invalidation, stale retry, confirmed fixture and fixed footer`)
    await context.close()
  }
  const context=await browser.newContext({viewport:{width:390,height:844}});await mockAdmin(context,false)
  await context.route('**/api/admin/customers?**',route=>route.fulfill({json:{items:[{...customer,storeId:'bailemen'}],total:1,page:1}}))
  const page=await context.newPage();await page.goto(server.base+'/admin');await openCustomers(page)
  assert.equal(await page.getByRole('button',{name:'会员匹配与关联',exact:true}).count(),0)
  checks.push('Store-scoped accounts do not see the headquarters-only member matching action')
  await context.close();assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
  await writeFile(resolve(output,'result.json'),JSON.stringify({status:'passed',builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),checks,confirmRequests:writes.length,liveApisUsed:false,errors,unknown},null,2))
  console.log(JSON.stringify({status:'passed',checks:checks.length,output},null,2))
}finally{await browser.close();await server.close()}
