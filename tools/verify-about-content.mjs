import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

// Real built UI, intercepted APIs only. No credentials or production writes.
const output=resolve('backups/about-content');await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true})
const checks=[],errors=[],contexts=[]
const photograph=await readFile('public/media/herb-field.webp')
const initial={version:1,brandName:'裕和堂',brandEnglish:'YU Health',tagline:'东方养护，自在有和。',theme:'sage',hero:{eyebrow:'A MOMENT FOR YOURSELF',title:'留一段时间\n好好照顾自己',subtitle:'让身体慢下来，让日常多一分从容。',image:'/media/store-07.webp',button:'预约一段好时光'},brandStory:'以东方养护智慧，照顾每一份日常。\n在裕和堂，让身体与心绪慢慢放松。',contact:{phone:'',wechat:'',message:'用心关照每一次到来。'},sections:[],stores:[],services:[],products:[],galleryGroups:[{id:'space',name:'空间美学',images:['/media/store-07.webp','/media/store-02.webp']}]}
async function fixture({hq=true,edit=true,upload=true,publish=true}={}){
  const context=await browser.newContext({viewport:{width:1440,height:1100}});contexts.push(context);await mockAdmin(context,hq)
  const state={draft:structuredClone(initial),published:structuredClone(initial),writes:[],uploads:[],assets:[{id:'a',title:'品牌草本基地',url:'/media/herb-field.webp'}]}
  const permissions=['content:read',...(edit?['content:write']:[]),...(publish?['content:publish']:[]),'assets:read',...(upload?['assets:write']:[])]
  await context.route('**/api/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname,method=req.method(),json=data=>route.fulfill({json:data})
    if(path==='/api/admin/me')return json({id:hq?'hq-user':'store-user',name:'品牌内容验证',hq,storeId:hq?'':'bailemen',roleIds:[],permissions})
    if(path==='/api/admin/content')return json(hq?state.draft:state.published)
    if(path==='/api/site')return json(state.published)
    if(path==='/api/admin/assets'&&method==='GET')return json(state.assets)
    if(path==='/api/admin/assets'&&method==='POST'){
      assert(hq&&edit&&upload);state.uploads.push(req.postDataBuffer().toString('utf8'))
      const asset={id:'uploaded',title:'独立品牌封面.webp',url:'/uploads/about-fixture.webp'};state.assets.push(asset);return json(asset)
    }
    if(/^\/api\/admin\/content\/(draft|publish)$/.test(path)&&method==='PUT'){
      assert(hq);const body=req.postDataJSON();state.writes.push({path,body})
      assert(path.endsWith('/draft')?edit:publish)
      state.draft={...(edit?body:state.draft),version:state.draft.version+1}
      if(path.endsWith('/publish'))state.published=structuredClone(state.draft)
      return json(state.draft)
    }
    return route.fallback()
  })
  await context.route('**/uploads/about-fixture.webp',route=>route.fulfill({contentType:'image/webp',body:photograph}))
  const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept())
  await page.goto(server.base+'/admin');await page.locator('.operations').waitFor()
  return {page,state}
}
async function about(page){
  await page.locator('.ops-sidebar').getByRole('button',{name:'品牌与内容',exact:true}).click()
  const entry=page.getByRole('button',{name:'品牌展示内容',exact:true});if(await entry.count())await entry.click()
  await page.getByRole('button',{name:'首页与品牌',exact:true}).click()
  await page.locator('.content-section-tabs').getByRole('button',{name:'关于裕和堂',exact:true}).click()
  await page.locator('.about-preview').waitFor()
}
const field=page=>page.getByRole('group',{name:'关于裕和堂封面',exact:true})
const cover=page=>page.locator('.about-preview-cover')
async function save(page,publish=false){const result=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/content/'+(publish?'publish':'draft')));await page.getByRole('button',{name:publish?'发布到小程序':'保存草稿',exact:true}).click();assert.equal((await result).status(),200)}
let failure
try{
  const {page,state}=await fixture();await about(page)
  assert.equal(await cover(page).getAttribute('src'),initial.hero.image)
  assert.match(await page.locator('.about-content-fields').innerText(),/当前图片与首页封面、空间美学相册相同/)
  assert.equal(state.writes.length,0);checks.push('旧内容兼容显示且不自动写库；重复封面明确提醒')

  await page.getByRole('textbox',{name:'关于裕和堂介绍',exact:true}).fill('关于裕和堂的独立介绍\n与空间相册分开维护。')
  await field(page).locator('input[type=file]').setInputFiles({name:'独立品牌封面.webp',mimeType:'image/webp',buffer:photograph})
  await field(page).getByRole('status').filter({hasText:'已上传并加入素材库'}).waitFor()
  assert.equal(state.assets.length,2);assert.equal(state.writes.length,0)
  assert.equal(await cover(page).getAttribute('src'),'/uploads/about-fixture.webp')
  assert.match(await page.locator('.about-preview-story').innerText(),/独立介绍/)
  assert.equal(await page.locator('.about-preview img').count(),1)
  assert(!(await page.locator('.about-content-fields').innerText()).includes('当前图片与'))
  checks.push('直接上传自动入素材库并回填；实时预览只使用独立图片和当前介绍')

  await save(page);assert.equal(state.draft.about.image,'/uploads/about-fixture.webp')
  assert.equal(state.published.about,undefined);assert.deepEqual(state.draft.hero,initial.hero);assert.deepEqual(state.draft.galleryGroups,initial.galleryGroups)
  await page.reload();await about(page);assert.equal(await cover(page).getAttribute('src'),'/uploads/about-fixture.webp')
  await save(page,true);assert.equal(state.published.about.image,'/uploads/about-fixture.webp')
  assert.match(state.published.brandStory,/独立介绍/);checks.push('草稿持久化但不提前发布，重新进入保留配置；正式发布不改变首页与空间相册')

  await page.getByRole('button',{name:'空间相册',exact:true}).click();assert.equal(await page.locator('.content-preview .gallery-cover img').count(),0) // gallery uses its own photo-grid
  assert.equal(await page.locator('.content-preview .about-preview').count(),0)
  await page.getByRole('button',{name:'首页与品牌',exact:true}).click();await page.locator('.content-section-tabs').getByRole('button',{name:'首页封面',exact:true}).click()
  const home=page.getByRole('group',{name:'首页封面图片',exact:true});await home.locator('summary').click();await home.getByRole('textbox').fill('/media/store-02.webp')
  await page.locator('.content-section-tabs').getByRole('button',{name:'关于裕和堂',exact:true}).click();assert.equal(await cover(page).getAttribute('src'),'/uploads/about-fixture.webp')
  checks.push('首页、关于、空间相册预览切换正确；更换首页封面不联动关于封面')

  await field(page).getByRole('button',{name:'从素材库选择',exact:true}).click()
  const picker=page.getByRole('dialog',{name:'从素材库选择图片',exact:true})
  await picker.getByRole('radio',{name:'品牌草本基地',exact:true}).click();await picker.getByRole('button',{name:'使用所选图片',exact:true}).click()
  assert.equal(await cover(page).getAttribute('src'),'/media/herb-field.webp')
  for(const width of [1440,768,390,320]){
    await page.setViewportSize({width,height:1100});await page.evaluate(()=>document.fonts.ready)
    await field(page).scrollIntoViewIfNeeded()
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Horizontal overflow at '+width)
    await page.screenshot({path:resolve(output,`about-${width}.png`),fullPage:true,animations:'disabled'})
  }
  await page.setViewportSize({width:1440,height:1100});checks.push('可从素材库选择；320/390/768/1440 像素下无页面横向溢出')

  await field(page).getByRole('button',{name:'移除当前图片',exact:true}).click()
  assert.equal(await cover(page).count(),0);await save(page,true);assert.equal(state.published.about.image,'')
  await page.reload();await about(page);assert.equal(await cover(page).count(),0);assert.equal(state.assets.length,2)
  checks.push('移除后只保留介绍，不再回退到首页；保存与重载保持空值且不删素材')

  const ro=await fixture({edit:false,publish:false,upload:false});await about(ro.page)
  assert(await field(ro.page).getByRole('button',{name:'从素材库选择',exact:true}).isDisabled())
  assert.equal(await ro.page.getByRole('button',{name:'保存草稿',exact:true}).count(),0)
  const branch=await fixture({hq:false});await about(branch.page)
  assert(await field(branch.page).getByRole('button',{name:'从素材库选择',exact:true}).isDisabled())
  assert.equal(await branch.page.getByRole('button',{name:'发布到小程序',exact:true}).count(),0)
  assert.equal(ro.state.writes.length+branch.state.writes.length,0)
  checks.push('权限继承现有 RBAC；只读岗位和门店仅预览，总部授权岗位维护发布')
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
}catch(error){failure=error;for(const [i,context] of contexts.entries())await context.pages()[0]?.screenshot({path:resolve(output,`failure-${i}.png`),fullPage:true}).catch(()=>{})}
finally{
  await browser.close();await server.close()
  await writeFile(resolve(output,'result.json'),JSON.stringify({status:failure?'failed':'passed',checks,errors,unknown,liveApisUsed:false,productionChanged:false,builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),failure:failure?.stack},null,2))
}
if(failure)throw failure
console.log(JSON.stringify({checks,output},null,2))
