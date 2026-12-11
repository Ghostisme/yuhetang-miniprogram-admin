import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {basename,dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

// API fixtures exercise UI transitions; Java integration tests check real parsing and writes.
if(!process.argv[2])throw Error('Usage: node tools/verify-store-imports.mjs LEGACY_XLSX [DETAIL_XLSX]')
const file=await readFile(resolve(process.argv[2])),output=resolve('backups/store-imports')
const detailFile=process.argv[3]?await readFile(resolve(process.argv[3])):null
const detailName=process.argv[3]?basename(process.argv[3]):''
const templateFixture=resolve(dirname(fileURLToPath(import.meta.url)),'../../yuhetang-miniprogram-backend/target-api/import-guide-fixtures/store-services.xlsx')
await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],errors=[],contexts=[]
let failure
async function fixture(width=1366,scope='hq'){
  const context=await browser.newContext({viewport:{width,height:900},acceptDownloads:true});contexts.push(context)
  await mockAdmin(context,scope!=='branch');context.setDefaultTimeout(10000)
  const full=scope==='hq',branch=scope==='branch',permissions=scope==='reader'?['services:read']:scope==='legacy'?['imports:write']:full?['imports:write','services:read','services:write']:['services:read','services:write']
  await context.route('**/api/admin/me',route=>route.fulfill({json:{id:'import-'+scope,hq:!branch,name:'导入测试账号',storeId:branch?'bailemen':'',permissions,roleIds:[]}}))
  const state={requests:[],rejectCommit:false}
  await context.route('**/api/admin/imports/store-services**',async route=>{
    const request=route.request()
    if(request.method()==='GET')return route.fulfill({body:await readFile(templateFixture),contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
    const form=await new Response(request.postDataBuffer(),{headers:request.headers()}).formData()
    const commit=new URL(request.url()).searchParams.get('commit')==='true',mode=form.get('mode'),targets=form.getAll('storeIds')
    const detail=detailFile&&form.get('file').name===detailName
    assert.equal(form.get('file').name,detail?detailName:'two-products.xlsx')
    assert.deepEqual(Buffer.from(await form.get('file').arrayBuffer()),detail?detailFile:file)
    state.requests.push({commit,mode,targets,previewToken:form.get('previewToken')})
    if(commit&&state.rejectCommit)return route.fulfill({status:409,json:{message:'文件、目标门店或品项在预检后发生变化，整批未保存，请重新预检。'}})
    const count=mode==='SELECTED'?targets.length:1
    if(commit)assert.equal(form.get('previewToken'),'isolated-preview-token')
    if(detail)return route.fulfill({json:{valid:true,total:1,operations:count,storeCount:count,created:0,updated:count,skipped:0,imported:commit?count:0,
      previewToken:'isolated-preview-token',servicesSavedAsDraft:false,errors:[],rows:[{storeId:'yuyao',name:'示例肩颈养护',action:'更新',enabled:false,steps:['到店沟通','体验养护'],detailImages:['/uploads/example-detail-01.jpg','/uploads/example-detail-02.jpg']}]}})
    return route.fulfill({json:{valid:true,total:2,operations:count*2,storeCount:count,created:count*2,updated:0,skipped:0,imported:commit?count*2:0,previewToken:'isolated-preview-token',servicesSavedAsDraft:false,errors:[],rows:targets.flatMap(storeId=>[{storeId,storeName:storeId==='yuyao'?'余姚门店':'百乐门店',id:'service-227a55c2',name:'三年陈蕲艾条',action:'新增',enabled:true},{storeId,storeName:storeId==='yuyao'?'余姚门店':'百乐门店',id:'service-149a826d',name:'元气昼夜艾灸贴',action:'新增',enabled:true}])}})
  })
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept())
  await page.goto(server.base+'/admin');await page.locator('.operations').waitFor()
  const imports=page.getByRole('button',{name:'资料导入',exact:true})
  if(scope==='reader'){assert.equal(await imports.count(),0);return {page,state}}
  if(await page.getByRole('button',{name:'打开管理导航',exact:true}).isVisible()){
    await page.getByRole('button',{name:'打开管理导航',exact:true}).click();await page.locator('.ops-mobile-navigation').getByRole('button',{name:'资料导入',exact:true}).click();await page.locator('.ops-mobile-navigation').waitFor({state:'hidden'})
  }else await page.locator('.ops-sidebar').getByRole('button',{name:'资料导入',exact:true}).click()
  if(full){await page.getByRole('combobox',{name:'导入资料类型',exact:true}).click();await page.getByRole('option',{name:'门店品项资料',exact:true}).click()}
  await page.locator('.import-field-table tbody tr').first().waitFor()
  return {page,state}
}
async function attach(page){await page.getByLabel('导入文件',{exact:true}).setInputFiles({name:'two-products.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:file})}
async function precheck(page){await page.getByRole('button',{name:'预检文件',exact:true}).click();await page.getByRole('heading',{name:'资料预检通过',exact:true}).waitFor()}
async function choose(page,label,option){await page.getByRole('combobox',{name:label,exact:true}).click();await page.getByRole('option',{name:option,exact:true}).click()}
try{
  const hq=await fixture();await attach(hq.page)
  assert(await hq.page.getByRole('button',{name:'预检文件',exact:true}).isDisabled())
  await hq.page.getByRole('button',{name:'选择全部 2 家门店',exact:true}).click();await precheck(hq.page)
  assert.equal(hq.state.requests.length,1);assert.deepEqual(hq.state.requests[0].targets.sort(),['bailemen','yuyao']);assert.equal(hq.state.requests[0].commit,false)
  assert((await hq.page.locator('.import-result').innerText()).includes('文件 2 行 · 2 家门店 · 处理 4 项'))
  await hq.page.screenshot({path:resolve(output,'headquarters-desktop.png'),animations:'disabled'})
  await hq.page.getByRole('button',{name:'确认执行导入',exact:true}).click();await hq.page.getByRole('heading',{name:'资料导入完成',exact:true}).waitFor()
  assert.equal(hq.state.requests[1].commit,true);assert.equal(hq.state.requests[1].previewToken,'isolated-preview-token')
  assert.equal(await hq.page.getByRole('button',{name:'确认执行导入',exact:true}).count(),0)
  checks.push('总部选择多家门店，原八列表单及文件原样上传；预检先展示展开数量，确认请求携带预检凭据')
  await hq.page.getByRole('button',{name:'清空门店',exact:true}).click();assert.equal(await hq.page.locator('.import-result').count(),0)
  await choose(hq.page,'门店指定方式','按表格 storeId 列分别导入');await precheck(hq.page)
  assert.equal(hq.state.requests.at(-1).mode,'FILE');assert.deepEqual(hq.state.requests.at(-1).targets,[])
  await choose(hq.page,'门店指定方式','同一份资料导入选定门店');assert.equal(await hq.page.locator('.import-result').count(),0)
  await hq.page.getByRole('button',{name:'选择全部 2 家门店',exact:true}).click();await precheck(hq.page);hq.state.rejectCommit=true
  await hq.page.getByRole('button',{name:'确认执行导入',exact:true}).click();await hq.page.getByRole('alert').filter({hasText:'预检后发生变化'}).waitFor()
  assert.equal(await hq.page.getByRole('button',{name:'确认执行导入',exact:true}).count(),0)
  checks.push('切换门店或指定方式后旧预检立即失效；服务端冲突清空确认入口并显示重新预检提示')
  const branch=await fixture(390,'branch');await attach(branch.page);await precheck(branch.page)
  assert.deepEqual(branch.state.requests[0].targets,['bailemen']);assert(await branch.page.getByRole('combobox',{name:'导入目标门店',exact:true}).isDisabled())
  assert.equal(await branch.page.getByRole('combobox',{name:'门店指定方式',exact:true}).count(),0)
  await branch.page.getByRole('combobox',{name:'导入资料类型',exact:true}).click();assert.deepEqual(await branch.page.getByRole('option').allTextContents(),['门店品项资料']);await branch.page.keyboard.press('Escape')
  await branch.page.screenshot({path:resolve(output,'branch-phone.png'),animations:'disabled'})
  checks.push('获授权门店账号可进入资料导入，但只能选择本店及门店品项，不暴露总部会员与品牌导入')
  await fixture(390,'reader');const legacy=await fixture(1366,'legacy');await legacy.page.getByRole('combobox',{name:'导入资料类型',exact:true}).click();assert.equal(await legacy.page.getByRole('option',{name:'门店品项资料',exact:true}).count(),0)
  checks.push('只读品项账号没有导入入口；只有总部通用导入权限的账号不会获得门店品项写入权限')
  for(const width of [768,390,320]){
    const compact=await fixture(width);await compact.page.getByRole('button',{name:'选择全部 2 家门店',exact:true}).click();await attach(compact.page);await precheck(compact.page)
    assert(await compact.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page overflow '+width)
    assert(await compact.page.getByRole('button',{name:'确认执行导入',exact:true}).isVisible())
    await compact.page.screenshot({path:resolve(output,`headquarters-${width}.png`),animations:'disabled'})
  }
  checks.push('768/390/320 宽度无整页横向溢出，门店多选、预检结果及确认操作可见')
  if(detailFile){
    const hq=await fixture();const page=hq.page
    await page.getByRole('button',{name:'选择全部 2 家门店',exact:true}).click()
    await page.getByLabel('导入文件',{exact:true}).setInputFiles({name:detailName,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:detailFile})
    await precheck(page)
    const result=page.locator('.import-result')
    assert.deepEqual(await result.locator('td .import-service-content').allTextContents(),['到店沟通\n体验养护','/uploads/example-detail-01.jpg\n/uploads/example-detail-02.jpg'])
    await result.screenshot({path:resolve(output,'service-content-preview.png')})
    await page.getByRole('button',{name:'确认执行导入',exact:true}).click()
    await page.getByRole('heading',{name:'资料导入完成',exact:true}).waitFor()
    checks.push('品项详情导入文件原样上传，预检按输入顺序换行展示养护步骤和详情图路径，确认继续使用预检凭据')
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
}catch(error){failure=error;for(let i=0;i<contexts.length;i++){const page=contexts[i].pages()[0];await page?.screenshot({path:resolve(output,`failure-${i}.png`)}).catch(()=>{});await writeFile(resolve(output,`failure-${i}.txt`),await page?.locator('body').ariaSnapshot().catch(()=>'')||'')}}
finally{await browser.close();await server.close();await writeFile(resolve(output,'result.json'),JSON.stringify({status:failure?'failed':'passed',checks,errors,unknown,liveApisUsed:false,productionChanged:false,builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),failure:failure?.stack},null,2))}
if(failure)throw failure
console.log(JSON.stringify({checks,errors,unknown},null,2))
