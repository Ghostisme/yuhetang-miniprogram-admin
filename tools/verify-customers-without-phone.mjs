import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve,sep,extname} from 'node:path'

// Disposable browser fixtures only; no production server or customer API is used.
const origin='http://127.0.0.1:5181',dist=resolve('dist'),output=resolve('backups/customers-without-phone')
await mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'msedge',headless:true})
const contexts=[],errors=[],unknown=[],checks=[]
async function fixture(branch=false){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context)
  const state={calls:[],rows:[
    {id:'no-phone-one',customerNumber:'no-phone-one',name:'Alex',phone:'',phoneStatus:'NO_PHONE',contactNote:'客户确认无手机号，凭原卡核对',storeId:'shanghai',memberVerified:true,memberGrade:'八折卡',sources:['IMPORT'],card:'FIXTURE-CARD-01'},
    {id:'no-phone-two',customerNumber:'no-phone-two',name:'Alex',phone:'',phoneStatus:'NO_PHONE',contactNote:'另一份独立会员档案',storeId:'yuyao',memberVerified:true,sources:['IMPORT'],card:'FIXTURE-CARD-02'},
    {id:'unconfirmed',customerNumber:'unconfirmed',name:'待核实客户',phone:'',phoneStatus:'UNKNOWN',storeId:'shanghai',memberVerified:true,sources:['IMPORT']},
    {id:'provided',customerNumber:'provided',name:'有联系电话客户',phone:'139****7001',phoneStatus:'PROVIDED',storeId:'shanghai',memberVerified:false,sources:['WALKIN']},
  ]}
  await context.addInitScript(()=>{
    sessionStorage.setItem('yht-admin-token','no-phone-fixture')
    localStorage.setItem('yht-admin-guide:v2:fixture-admin:customers','completed')
  })
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin){unknown.push(url.origin+url.pathname);return route.abort()}
    const path=resolve(dist,'.'+url.pathname);assert(path===dist||path.startsWith(dist+sep))
    const file=extname(path)?path:resolve(dist,'index.html')
    return route.fulfill({contentType:{'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp'}[extname(file)]||'application/octet-stream',body:await readFile(file)})
  })
  await context.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method()
    if(path.startsWith('/api/admin/'))assert.equal(req.headers().authorization,'Bearer no-phone-fixture')
    const body=req.postData()?req.postDataJSON():null
    state.calls.push({path,method,query:url.search,body})
    const json=data=>route.fulfill({json:data})
    if(path==='/api/admin/me')return json({id:'fixture-admin',name:branch?'测试店长':'测试总部',hq:!branch,storeId:branch?'shanghai':'',roleIds:[],permissions:['customers:read','customers:write','appointments:phone','wallets:read',...(!branch?['customers:master']:[])]})
    if(path==='/api/admin/stores')return json([{id:'shanghai',name:'四川北路店',enabled:true},{id:'yuyao',name:'余姚路店',enabled:true}])
    if(path==='/api/site')return json({brandName:'裕和堂',theme:'sage',hero:{},contact:{},stores:[],services:[],products:[],sections:[],galleryGroups:[]})
    if(path==='/api/runtime')return json({customerProfiles:true,developmentLogin:false})
    if(path==='/api/admin/customers'&&method==='GET'){
      const p=url.searchParams
      const items=state.rows.filter(row=>(!branch||row.storeId==='shanghai')&&(!p.get('storeId')||row.storeId===p.get('storeId'))&&(!p.get('phoneStatus')||row.phoneStatus===p.get('phoneStatus'))&&(!p.get('search')||(row.name+' '+row.id+' '+(row.card||'')).includes(p.get('search'))))
      return json({items,total:items.length,page:1,pageSize:30})
    }
    if(path==='/api/admin/customers'&&method==='POST'){
      const id='created-no-phone';state.rows.push({...body,id,customerNumber:id,sources:['WALKIN']})
      return json({id,replayed:false})
    }
    const match=path.match(/^\/api\/admin\/customers\/([^/]+)(\/phone)?$/)
    if(match){
      const row=state.rows.find(r=>r.id===match[1]);assert(row)
      if(match[2]&&method==='GET')return json({phone:row.id==='provided'?'13900007001':row.fullPhone||''})
      if(!match[2]&&method==='PUT'){
        Object.assign(row,body,{fullPhone:body.phone,phone:body.phone?body.phone.slice(0,3)+'****'+body.phone.slice(-4):''})
        return json({saved:true})
      }
    }
    unknown.push(method+' '+path);return route.fulfill({status:404,json:{message:'Unmocked request blocked'}})
  })
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message))
  await page.goto(origin+'/admin');await page.locator('.customer-directory tbody tr').first().waitFor()
  return {page,state}
}
async function select(page,label,option){await page.getByRole('combobox',{name:label,exact:true}).click();await page.getByRole('option',{name:option,exact:true}).click()}
async function rows(page,count){await page.waitForFunction(n=>document.querySelectorAll('.customer-directory tbody tr').length===n,count)}
async function settledDialog(page){await page.getByRole('dialog').evaluate(async e=>{await Promise.all(e.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})))})}
async function settled(page){await page.evaluate(async()=>{await Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))})}
try{
  const {page,state}=await fixture();await rows(page,4)
  const original=page.locator('.customer-directory tbody tr').filter({hasText:'客户编号：no-phone-one'})
  assert.equal(await original.getByText('确认无手机号',{exact:true}).count(),1)
  assert.equal(await original.getByRole('button',{name:'查看完整电话',exact:true}).count(),0)
  assert.equal(await original.getByRole('button',{name:'会员余额',exact:true}).count(),1)
  assert.equal(await page.locator('.customer-directory tbody tr').filter({hasText:'客户编号：unconfirmed'}).getByText('尚未核实',{exact:true}).count(),1)
  await settled(page);await page.screenshot({path:resolve(output,'customer-no-phone-1440.png'),fullPage:true})
  await page.setViewportSize({width:390,height:844})
  await settled(page);await page.screenshot({path:resolve(output,'customer-no-phone-390.png'),fullPage:true})
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Customer directory must fit a mobile viewport')
  await page.setViewportSize({width:1440,height:1000})
  await select(page,'联系电话状态','确认无手机号');await rows(page,2)
  assert.equal(new Set(state.rows.filter(r=>r.phoneStatus==='NO_PHONE').map(r=>r.id)).size,2)
  checks.push('同名无手机号客户分别显示编号；无手机号仍有余额管理入口，并与尚未核实区分')
  await page.getByRole('textbox',{name:'搜索客户',exact:true}).fill('FIXTURE-CARD-01')
  await page.getByRole('button',{name:'搜索',exact:true}).click();await rows(page,1)
  assert(state.calls.some(c=>new URLSearchParams(c.query).get('search')==='FIXTURE-CARD-01'))
  await page.getByRole('textbox',{name:'搜索客户',exact:true}).fill('')
  await page.getByRole('button',{name:'搜索',exact:true}).click();await rows(page,2)
  await select(page,'联系电话状态','全部联系电话状态');await rows(page,4)
  checks.push('可按卡号搜索；联系电话状态筛选随请求正确提交')
  await page.getByRole('button',{name:'新增客户',exact:true}).click();await settledDialog(page)
  assert.equal(await page.getByRole('dialog').getByText('尚未核实',{exact:true}).count(),1)
  await select(page,'接待关联门店','四川北路店')
  await select(page,'档案联系电话状态','确认无手机号')
  await page.getByRole('dialog').getByLabel('客户姓名 / 称呼',{exact:true}).fill('New Alex')
  await page.getByRole('textbox',{name:'联系资料核实说明',exact:true}).fill('客户明确确认无手机号，凭会员卡核实')
  await page.getByRole('switch',{name:'会员标识',exact:true}).click()
  await settled(page);await page.screenshot({path:resolve(output,'customer-no-phone-create.png')})
  await page.getByRole('button',{name:'保存档案',exact:true}).click()
  await page.getByRole('dialog').waitFor({state:'detached'});await rows(page,5)
  const created=state.calls.find(c=>c.path==='/api/admin/customers'&&c.method==='POST').body
  assert.equal(created.phone,'');assert.equal(created.phoneStatus,'NO_PHONE');assert.equal(created.memberVerified,true)
  assert.equal(created.originalStoreId,'');assert.equal(typeof created.requestKey,'string');assert(created.requestKey.length>=16)
  checks.push('新增客户默认尚未核实，可明确选择无手机号；号码留空，接待门店不自动成为会员归属')
  await original.getByRole('button',{name:'维护档案',exact:true}).click();await settledDialog(page)
  assert.equal(await page.getByRole('textbox',{name:'客户联系电话',exact:true}).count(),0)
  await select(page,'档案联系电话状态','有联系电话')
  await page.getByRole('textbox',{name:'客户联系电话',exact:true}).fill('+447700900123')
  await page.getByRole('button',{name:'保存档案',exact:true}).click()
  await page.getByRole('dialog').waitFor({state:'detached'})
  await original.getByText('+44****0123',{exact:true}).waitFor()
  assert(state.calls.some(c=>c.path==='/api/admin/customers/no-phone-one'&&c.method==='PUT'&&c.body.phone==='+447700900123'))
  assert.equal(state.rows.find(r=>r.id==='no-phone-one').customerNumber,'no-phone-one')
  checks.push('补录国际号码维护原客户编号，列表只显示脱敏号码')
  const branch=await fixture(true);await rows(branch.page,3)
  assert.equal(await branch.page.getByRole('button',{name:'新增客户',exact:true}).count(),0)
  await branch.page.locator('.customer-directory tbody tr').filter({hasText:'客户编号：no-phone-one'}).getByRole('button',{name:'维护档案',exact:true}).click()
  assert.equal(await branch.page.getByRole('combobox',{name:'档案联系电话状态',exact:true}).count(),0)
  checks.push('门店账号保留现有权限边界，不能自行修改总部联系资料')
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
  await writeFile(resolve(output,'result.json'),JSON.stringify({status:'passed',liveApisUsed:false,checks,errors,unknown},null,2)+'\n')
  console.log(JSON.stringify({status:'passed',checks},null,2))
}finally{for(const context of contexts)await context.close();await browser.close()}
