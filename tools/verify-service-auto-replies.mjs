import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

const output=resolve('backups/service-auto-replies'),base='/api/admin/service-replies'
await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true}),contexts=[],checks=[],errors=[]
async function fixture(width=1366,kind='edit'){
  const context=await browser.newContext({viewport:{width,height:980}});contexts.push(context);await mockAdmin(context,kind!=='branch');context.setDefaultTimeout(12000)
  const permissions=['service-replies:read',...(kind!=='read'?['service-replies:write']:[])]
  await context.route('**/api/admin/me',route=>route.fulfill({json:{id:'auto-reply-'+kind,name:'自动回复测试',hq:kind!=='branch',storeId:kind==='branch'?'bailemen':'',roleIds:[],permissions}}))
  const state={failSave:false,writes:[],previews:[],revision:0,config:{enabled:true,balance:{mode:'QUERY',content:'您好，会员余额请咨询门店。'},welcome:{enabled:true,content:'欢迎关注裕和堂 YU Health。'},fallback:{enabled:false,content:''},rules:[{id:'hours',name:'营业时间',enabled:true,kind:'KEYWORD',match:'EXACT',keywords:['营业时间','几点开门'],content:'各店营业时间请在预约小程序的门店详情中查看。'}]}}
  const response=()=>({revision:state.revision,config:state.config,savedAt:state.revision?'2026-11-25T14:00:00+08:00':'',serviceAppId:'wxf9ad4dfd7684097a',callbackConfigured:kind!=='missing',callbackUrl:'https://mp-admin.hetuonian.cn/api/wechat/service/messages',secureMode:true,recent:[{triggerType:'TEXT',ruleName:'营业时间',replied:true,createdAt:'2026-11-25T14:01:00+08:00'},{triggerType:'TEXT',ruleName:'未匹配文字回复已关闭',replied:false,createdAt:'2026-11-25T14:02:00+08:00'}]})
  await context.route('**/api/admin/service-replies**',async route=>{
    const request=route.request(),body=request.method()==='GET'?null:request.postDataJSON()
    if(request.method()==='GET')return route.fulfill({json:response()})
    if(new URL(request.url()).pathname.endsWith('/preview')){
      state.previews.push(body)
      let content='',ruleName='未匹配文字回复已关闭',systemCommand=false
      if(body.text==='余额'){
        if(body.config.balance.mode==='CONTACT'){content=body.config.balance.content;ruleName='会员余额咨询门店'}
        else{content='由现有会员余额流程处理';ruleName='系统会员指令';systemCommand=true}
      }
      else if(body.config.enabled){
        if(body.type==='SUBSCRIBE'&&body.config.welcome.enabled){content=body.config.welcome.content;ruleName='关注欢迎语'}
        else for(const rule of body.config.rules){if(rule.enabled&&rule.keywords.includes(body.text)){content=rule.content;ruleName=rule.name;break}}
      }
      return route.fulfill({json:{content,ruleName,willReply:!!content,systemCommand,simulated:true}})
    }
    assert.equal(request.method(),'PUT');state.writes.push(body)
    if(state.failSave)return route.fulfill({status:409,json:{message:'自动回复配置已被其他人修改，请重新加载后核对再保存。'}})
    assert.equal(body.revision,state.revision);state.revision++;state.config=body.config;return route.fulfill({json:response()})
  })
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(server.base+'/admin');await page.locator('.operations').waitFor()
  if(kind==='branch'){await page.getByText('当前账号尚未分配可用模块，请联系总部管理员配置角色权限。',{exact:true}).waitFor();return {page,state}}
  await page.locator('.service-auto-replies').waitFor();return {page,state}
}
async function save(page){await page.getByRole('button',{name:'保存回复配置',exact:true}).click();const dialog=page.getByRole('dialog',{name:'保存并应用这份回复配置？',exact:true});await dialog.waitFor();await dialog.getByRole('button',{name:'确认保存',exact:true}).click();await dialog.waitFor({state:'hidden'});}
let failure
try{
  const {page,state}=await fixture();assert.equal(state.writes.length,0)
  assert((await page.locator('.sar-account').innerText()).includes('若还指向酷鼠'))
  for(const width of [1366,768,390,320]){await page.setViewportSize({width,height:980});await page.locator('.sar-account').scrollIntoViewIfNeeded();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow '+width);await page.screenshot({path:resolve(output,`replies-${width}.png`),fullPage:true,animations:'disabled'});await page.locator('.sar-rules').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(output,`rules-${width}.png`),fullPage:true,animations:'disabled'})}
  checks.push('首次打开不保存或发送消息；1366/768/390/320布局无整页横向溢出，回调地址可换行')
  await page.setViewportSize({width:1366,height:980});await page.getByLabel('关注欢迎语内容',{exact:true}).fill('自定义欢迎语\n请发送关键词查询。')
  await page.getByRole('combobox',{name:'测试场景',exact:true}).click();await page.getByRole('option',{name:'新关注服务号',exact:true}).click();await page.getByRole('button',{name:'测试当前配置',exact:true}).click();await page.locator('.sar-test-result').filter({hasText:'自定义欢迎语'}).waitFor();assert.equal(state.writes.length,0);assert.equal(state.config.welcome.content,'欢迎关注裕和堂 YU Health。')
  await save(page);assert.equal(state.config.welcome.content,'自定义欢迎语\n请发送关键词查询。');assert.equal(state.revision,1)
  checks.push('编辑欢迎语可先测试未保存内容；仅在二次确认后保存，预览不修改已生效配置')
  await page.getByRole('button',{name:'添加规则',exact:true}).click();await page.getByLabel('规则名称 2',{exact:true}).fill('门店位置');await page.getByLabel('匹配词 2',{exact:true}).fill('地址\n怎么走');await page.getByLabel('回复内容 2',{exact:true}).fill('请在小程序查看门店地址。')
  await page.getByRole('button',{name:'上移规则 2',exact:true}).click();assert.equal(await page.getByLabel('规则名称 1',{exact:true}).inputValue(),'门店位置');await save(page);assert.deepEqual(state.config.rules[0].keywords,['地址','怎么走']);assert(!('wordsText' in state.config.rules[0]))
  checks.push('新增、多行关键词、排序和保存使用结构化规则；客户端编辑字段不写入服务端配置')
  await page.getByRole('switch',{name:'启用服务号自动回复',exact:true}).click();await save(page);assert.equal(state.config.enabled,false)
  await page.getByRole('combobox',{name:'测试场景',exact:true}).click();await page.getByRole('option',{name:'客户发送文字',exact:true}).click();await page.getByLabel('模拟客户消息',{exact:true}).fill('余额');await page.getByRole('button',{name:'测试当前配置',exact:true}).click();await page.locator('.sar-test-result').filter({hasText:'系统会员指令'}).waitFor()
  checks.push('普通自动回复总开关可关闭；余额系统指令保留并明确提示不返回真实余额')
  await page.getByRole('combobox',{name:'余额处理方式',exact:true}).click();await page.getByRole('option',{name:'回复咨询门店',exact:true}).click();await page.getByLabel('余额咨询回复内容',{exact:true}).fill('余额及消费明细请咨询门店。')
  await page.getByRole('button',{name:'测试当前配置',exact:true}).click();await page.locator('.sar-test-result').filter({hasText:'余额及消费明细请咨询门店。'}).waitFor();assert.equal(state.config.balance.mode,'QUERY')
  await save(page);assert.equal(state.config.balance.mode,'CONTACT');assert.equal(state.config.enabled,false);assert.equal(state.config.balance.content,'余额及消费明细请咨询门店。')
  for(const width of [1366,768,390,320]){await page.setViewportSize({width,height:980});await page.locator('.sar-balance').scrollIntoViewIfNeeded();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'balance overflow '+width);await page.screenshot({path:resolve(output,`balance-${width}.png`),fullPage:true,animations:'disabled'})}
  checks.push('余额独立切换咨询门店、编辑文案、未保存预览与保存生效；普通总开关关闭时仍保留所选方式，四档宽度无横向溢出')
  await page.getByLabel('余额咨询回复内容',{exact:true}).fill('');assert(await page.getByRole('button',{name:'保存回复配置',exact:true}).isDisabled());await page.getByLabel('余额咨询回复内容',{exact:true}).fill('汉'.repeat(667));assert(await page.getByRole('button',{name:'保存回复配置',exact:true}).isDisabled());await page.getByLabel('余额咨询回复内容',{exact:true}).fill('余额及消费明细请咨询门店。')
  checks.push('咨询门店模式必须填写文案且遵守字节上限，不允许保存空回复')
  state.failSave=true;await page.getByLabel('关注欢迎语内容',{exact:true}).fill('未保存的新文案');await save(page);await page.getByText('自动回复配置已被其他人修改，请重新加载后核对再保存。',{exact:true}).waitFor();assert.equal(await page.getByLabel('关注欢迎语内容',{exact:true}).inputValue(),'未保存的新文案');assert.notEqual(state.config.welcome.content,'未保存的新文案')
  checks.push('版本冲突显示错误，未伪装保存成功，保留编辑区等待核对')
  const reader=await fixture(390,'read');assert.equal(await reader.page.getByRole('button',{name:'保存回复配置',exact:true}).count(),0);assert(await reader.page.getByLabel('关注欢迎语内容',{exact:true}).isDisabled());assert.equal(await reader.page.getByRole('button',{name:'添加规则',exact:true}).count(),0)
  assert(await reader.page.getByRole('combobox',{name:'余额处理方式',exact:true}).isDisabled())
  const branch=await fixture(390,'branch');assert.equal(await branch.page.getByRole('button',{name:'服务号自动回复',exact:true}).count(),0)
  const missing=await fixture(390,'missing');await missing.page.getByText('本机回调参数待配置',{exact:true}).waitFor()
  checks.push('只读角色不可修改；分店即便带权限也无总部入口；缺少参数时显示待配置而不宣称已接通')
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
}catch(error){failure=error;for(let i=0;i<contexts.length;i++)await contexts[i].pages()[0]?.screenshot({path:resolve(output,`failure-${i}.png`),fullPage:true}).catch(()=>{})}
finally{await browser.close();await server.close();await writeFile(resolve(output,'result.json'),JSON.stringify({status:failure?'failed':'passed',checks,errors,unknown,liveApisUsed:false,productionChanged:false,builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),failure:failure?.stack},null,2))}
if(failure)throw failure
console.log(JSON.stringify({status:'passed',checks:checks.length,output},null,2))
