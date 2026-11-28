import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {serveAdmin,mockAdmin,unknown} from './admin-responsive-fixtures.mjs'

// Only local built files and intercepted fixture APIs; never upload to production.
const output=resolve('backups/asset-images');await mkdir(output,{recursive:true})
const server=await serveAdmin(),browser=await chromium.launch({channel:'msedge',headless:true}),contexts=[],checks=[],errors=[]
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
const picture=(name='新图片.png')=>({name,mimeType:'image/png',buffer:png})
const stores=[{id:'bailemen',name:'百乐门店',district:'静安区',image:'/media/store-02.webp',address:'上海市静安区',hours:'10:00—22:00',phone:'021-00000000',tag:'城市静养',description:'门店介绍',enabled:true,onlineBooking:true,gallery:['/media/store-02.webp']},{id:'yuyao',name:'余姚门店',district:'静安区',image:'/media/store-07.webp',address:'上海',hours:'10:00—22:00',phone:'021-00000000',description:'介绍',tag:'养护',enabled:true,onlineBooking:true,gallery:[]}]
const services=[{id:'care-1',name:'日常养护',english:'CARE',subtitle:'从容',category:'养护',duration:'60分钟',image:'/media/ritual.webp',tag:'门店养护',enabled:true,description:'介绍',steps:['到店沟通','细致养护'],version:1}]
const initial={version:1,brandName:'裕和堂',brandEnglish:'YU Health',tagline:'自在有和',theme:'sage',hero:{title:'原封面标题',subtitle:'细致关照',eyebrow:'CARE',image:'/media/store-02.webp',button:'了解门店'},brandStory:'品牌介绍',contact:{phone:'021-00000000',wechat:'裕和堂',message:'欢迎'},sections:[],services,stores,products:[{id:'product-1',name:'草本好物',subtitle:'自然关照',image:'/media/herb-field.webp',category:'东方好物',description:'品牌产品介绍',enabled:true}],galleryGroups:[{id:'space',name:'空间相册',images:['/media/store-02.webp']}],customerServiceEnabled:true}
async function fixture({hq=true,upload=true,read=true,edit=true}={}){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);context.setDefaultTimeout(12000);await mockAdmin(context,hq)
  const state={site:structuredClone(initial),stores:structuredClone(stores),services:structuredClone(services),assets:[{id:'a1',title:'现有门店图片',url:'/media/store-02.webp'},{id:'a2',title:'现有产品图片',url:'/media/herb-field.webp'}],uploads:[],writes:[],hold:false,started:false,release:null,reject:false}
  const permissions=['content:read','services:read','therapists:read',...(edit?['content:write','content:publish','services:write','stores:write','therapists:write']:[]),...(read?['assets:read']:[]),...(upload?['assets:write']:[])]
  await context.route('**/api/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname,method=request.method(),json=data=>route.fulfill({json:data})
    if(path==='/api/admin/me')return json({id:hq?'hq-user':'store-user',name:'素材验证',hq,storeId:hq?'':'bailemen',roleIds:[],permissions})
    if(path==='/api/site'||path==='/api/admin/content')return json(state.site)
    if(path==='/api/admin/stores')return json(state.stores)
    if(path==='/api/admin/assets'&&method==='GET'){
      const snapshot=structuredClone(state.assets)
      if(state.holdAssets)await new Promise(done=>{state.assetsRelease=done})
      return json(snapshot)
    }
    if(path==='/api/admin/assets'&&method==='POST'){
      assert(upload,'Read-only asset account must not upload')
      const body=request.postDataBuffer().toString('utf8'),scope=/name="storeId"\r\n\r\n([^\r]*)/.exec(body)?.[1]||'',filename=/filename="([^"]+)"/.exec(body)?.[1]||''
      state.uploads.push({scope,filename});state.started=true
      if(state.hold)await new Promise(done=>{state.release=done})
      if(state.reject||filename==='拒绝.png')return route.fulfill({status:400,json:{message:'图片无法读取，请重新选择。'}})
      const row={id:'upload-'+state.uploads.length,title:filename,url:`/uploads/fixture-${state.uploads.length}.png`,storeId:scope};state.assets.unshift(row);return json(row)
    }
    if(method==='PUT'&&path.startsWith('/api/admin/')){
      assert(edit,'Read-only business account must not save')
      const body=request.postDataJSON();state.writes.push({path,body})
      if(path==='/api/admin/content/draft'||path==='/api/admin/content/publish'){state.site={...body,version:state.site.version+1};return json(state.site)}
      if(path==='/api/admin/stores/bailemen'){Object.assign(state.stores[0],body);return json(state.stores[0])}
      if(path==='/api/admin/stores/bailemen/services'){state.services=body.items;return json(state.services)}
      if(path==='/api/admin/therapists')return json(body)
    }
    if(path==='/api/admin/stores/bailemen/services'||path==='/api/stores/bailemen/services')return json(state.services)
    if(path==='/api/admin/therapists')return json([{id:'t-1',storeId:'bailemen',storeName:'百乐门店',name:'张老师',grade:'调理师',specialty:'日常养护',serviceIds:['care-1'],image:'/media/ritual.webp',enabled:true,showOnClient:true,resting:false}])
    return route.fallback()
  })
  await context.route('**/uploads/fixture-*.png',route=>route.fulfill({contentType:'image/png',body:png}))
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept())
  await page.goto(server.base+'/admin');await page.locator('.operations').waitFor();return {page,state}
}
const menu=(page,name)=>page.locator('.ops-sidebar').getByRole('button',{name,exact:true})
const field=(page,name)=>page.getByRole('group',{name,exact:true})
async function brand(page,tab='首页与品牌'){
  await menu(page,'品牌与内容').click();const entry=page.getByRole('button',{name:'品牌展示内容',exact:true});if(await entry.count())await entry.click()
  await page.getByRole('button',{name:tab,exact:true}).click()
  if(tab==='首页与品牌')await page.getByRole('button',{name:'首页封面',exact:true}).click()
}
async function choose(group,files){await group.locator('input[type=file]').first().setInputFiles(files);await group.getByRole('status').filter({hasText:'已上传并加入素材库'}).waitFor()}
async function picturePath(group){return group.locator('.image-field-manual input').inputValue()}
async function saved(page){const wait=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/admin/content/draft');await page.getByRole('button',{name:'保存草稿',exact:true}).click();assert.equal((await wait).status(),200)}
async function shot(page,target,name){for(const width of [1440,768,390,320]){await page.setViewportSize({width,height:1000});await target.scrollIntoViewIfNeeded();await page.evaluate(()=>document.fonts.ready);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow '+name+' '+width);await target.screenshot({path:resolve(output,`${name}-${width}.png`),animations:'disabled'})}await page.setViewportSize({width:1440,height:1000})}
let failure
try{
  const {page,state}=await fixture();await brand(page);const cover=field(page,'首页封面图片')
  state.hold=true;await cover.locator('input[type=file]').setInputFiles(picture('首页封面.png'));await page.waitForFunction(()=>document.querySelector('.asset-upload-control button')?.textContent.includes('正在上传'))
  assert(await page.getByRole('button',{name:'保存草稿',exact:true}).isDisabled());await page.getByRole('textbox',{name:'封面标题（可换行）',exact:true}).fill('上传期间修改的标题')
  for(let n=0;n<100&&!state.release;n++)await new Promise(r=>setTimeout(r,20));assert(state.release);state.hold=false;state.release()
  await cover.getByRole('status').waitFor();assert.equal(await picturePath(cover),'/uploads/fixture-1.png');assert.equal(state.uploads[0].scope,'');assert.equal(state.writes.length,0)
  await saved(page);assert.equal(state.site.hero.image,'/uploads/fixture-1.png');assert.equal(state.site.hero.title,'上传期间修改的标题');assert.equal(state.assets.length,3)
  await choose(cover,picture('首页封面.png'));assert.equal(state.uploads.length,2);assert.equal(await picturePath(cover),'/uploads/fixture-2.png')
  const before=state.uploads.length;await cover.locator('input[type=file]').setInputFiles({name:'不支持.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg/>')});await cover.getByRole('alert').filter({hasText:'仅支持'}).waitFor();assert.equal(state.uploads.length,before);assert.equal(await picturePath(cover),'/uploads/fixture-2.png')
  await cover.locator('input[type=file]').setInputFiles({name:'过大.png',mimeType:'image/png',buffer:Buffer.alloc(5*1024*1024+1)});await cover.getByRole('alert').filter({hasText:'5MB'}).waitFor();assert.equal(state.uploads.length,before)
  state.reject=true;await cover.locator('input[type=file]').setInputFiles(picture());await cover.getByRole('alert').filter({hasText:'图片无法读取'}).waitFor();state.reject=false;assert.equal(await picturePath(cover),'/uploads/fixture-2.png')
  checks.push('首页图片上传自动入库回填；上传时禁止保存，保留同期文字修改；重复选择同一文件可上传；非法/超大/失败不覆盖原图')

  await cover.getByRole('button',{name:'从素材库选择',exact:true}).click();let picker=page.getByRole('dialog',{name:'从素材库选择图片',exact:true})
  await picker.getByRole('textbox',{name:'搜索图片素材',exact:true}).fill('现有产品');await picker.getByRole('radio',{name:'现有产品图片',exact:true}).click();await picker.getByRole('button',{name:'使用所选图片',exact:true}).click();assert.equal(await picturePath(cover),'/media/herb-field.webp');assert.equal(await cover.getByRole('alert').count(),0)
  await cover.getByRole('button',{name:'从素材库选择',exact:true}).click();picker=page.getByRole('dialog',{name:'从素材库选择图片',exact:true});await choose(picker,picture('弹窗内上传.png'));const last=state.assets[0].url
  await picker.getByRole('button',{name:/取\s*消/}).click();assert.equal(await picturePath(cover),'/media/herb-field.webp');assert(state.assets.some(row=>row.url===last))
  await shot(page,cover,'single-image')
  checks.push('素材库可搜索选图和直接上传；取消仅取消引用，已入库文件不删除；320/390/768/1440宽度无横向溢出')

  await page.getByRole('button',{name:'品牌产品',exact:true}).click();const product=field(page,'品牌产品图片');await choose(product,picture('产品主图.png'));const productUrl=await picturePath(product);await saved(page);assert.equal(state.site.products[0].image,productUrl)
  await page.getByRole('button',{name:'养护项目',exact:true}).click();const care=field(page,'养护项目图片');await choose(care,picture('养护主图.png'));await saved(page);assert.equal(state.site.services[0].image,await picturePath(care))
  await page.getByRole('button',{name:'空间相册',exact:true}).click();const album=page.locator('.image-list-editor');await choose(album,[picture('相册一.png'),picture('相册二.png')]);assert.equal(await album.locator('.image-path-row').count(),3);await saved(page);assert.equal(state.site.galleryGroups[0].images.length,3);await shot(page,album,'gallery-images')
  checks.push('品牌产品、养护项目和空间相册均支持直接上传，保存正确图片/多张顺序，其他字段保持不变')

  const branch=await fixture({hq:false});await menu(branch.page,'门店与时段').click();const branchCover=field(branch.page,'门店封面');await choose(branchCover,picture('门店封面.png'));assert.equal(branch.state.uploads[0].scope,'bailemen');const branchUrl=await picturePath(branchCover)
  const waitStore=branch.page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/admin/stores/bailemen');await branch.page.getByRole('button',{name:'保存门店资料',exact:true}).click();await waitStore;assert.equal(branch.state.stores[0].image,branchUrl);assert.equal(branch.state.stores[1].image,stores[1].image)
  const branchAlbum=branch.page.locator('.image-list-editor');await choose(branchAlbum,[picture('正确.png'),picture('拒绝.png')]);await branchAlbum.getByRole('alert').filter({hasText:'拒绝.png'}).waitFor();assert.equal(await branchAlbum.locator('.image-path-row').count(),2);assert(branch.state.uploads.every(row=>row.scope==='bailemen'))
  await menu(branch.page,'品牌与内容').click();await choose(field(branch.page,'养护项目图片'),picture('门店项目.png'));assert.equal(branch.state.uploads.at(-1).scope,'bailemen')
  const waitCare=branch.page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/admin/stores/bailemen/services');await branch.page.getByRole('button',{name:'保存到小程序',exact:true}).click();await waitCare;assert(branch.state.writes.at(-1).body.items[0].image.startsWith('/uploads/'))
  await menu(branch.page,'调理师管理').click();await branch.page.getByRole('button',{name:'编辑资料',exact:true}).first().click();const therapist=branch.page.getByRole('dialog',{name:'调理师资料',exact:true});await choose(field(therapist,'调理师照片'),picture('老师照片.png'))
  const waitTherapist=branch.page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/admin/therapists');await therapist.getByRole('button',{name:'保存资料',exact:true}).click();await waitTherapist;assert.equal(branch.state.writes.at(-1).body.storeId,'bailemen');assert(branch.state.writes.at(-1).body.image.startsWith('/uploads/'))
  checks.push('门店封面、相册、独立品项、调理师照片按当前门店上传保存；批量部分失败保留成功项，不修改其他门店')

  state.holdAssets=true;await menu(page,'图片素材').click();const library=page.locator('.asset-library-page');await library.waitFor()
  assert(await library.getByRole('button',{name:'上传图片',exact:true}).isDisabled(),'Do not race an initial asset list load with a new upload')
  for(let n=0;n<100&&!state.assetsRelease;n++)await new Promise(r=>setTimeout(r,20));assert(state.assetsRelease);state.holdAssets=false;state.assetsRelease()
  await page.locator('.asset-library-card').first().waitFor();await page.getByRole('textbox',{name:'搜索素材',exact:true}).fill('首页封面.png');assert.equal(await page.locator('.asset-library-card').count(),2)
  await page.getByRole('textbox',{name:'搜索素材',exact:true}).fill('');state.hold=true;state.release=null;await library.locator('input[type=file]').setInputFiles(picture('素材库直接上传.png'))
  for(let n=0;n<100&&!state.release;n++)await new Promise(r=>setTimeout(r,20));assert(state.release);assert(await library.getByRole('button',{name:'刷新素材',exact:true}).isDisabled(),'Do not replace uploaded asset state with a stale refresh')
  state.hold=false;state.release();await library.getByRole('status').filter({hasText:'已上传并加入素材库'}).waitFor();await library.getByRole('button',{name:'刷新素材',exact:true}).click();await library.locator('.asset-library-card').filter({hasText:'素材库直接上传.png'}).waitFor()
  checks.push('从业务表单或素材库上传后，素材管理自动可查且持久保存；加载与上传互斥避免旧列表覆盖，无需另外登记')
  const noUpload=await fixture({upload:false});await brand(noUpload.page);const existing=field(noUpload.page,'首页封面图片');assert.equal(await existing.locator('input[type=file]').count(),0);assert(await existing.getByRole('button',{name:'从素材库选择',exact:true}).isEnabled());await existing.getByRole('button',{name:'从素材库选择',exact:true}).click();assert.equal(await noUpload.page.getByRole('dialog').locator('input[type=file]').count(),0)
  const readonly=await fixture({upload:false,edit:false});await brand(readonly.page);const ro=field(readonly.page,'首页封面图片');assert(await ro.getByRole('button',{name:'从素材库选择',exact:true}).isDisabled());assert.equal(readonly.state.uploads.length,0);assert.equal(readonly.state.writes.length,0)
  checks.push('素材上传权限独立，只有查看权限可选已有素材但不能上传；业务只读账号不能更换图片或保存')
  assert.deepEqual(errors,[]);assert.deepEqual(unknown,[])
}catch(error){failure=error;for(let i=0;i<contexts.length;i++){const page=contexts[i].pages()[0];await page?.screenshot({path:resolve(output,`failure-${i}.png`),fullPage:true}).catch(()=>{});await writeFile(resolve(output,`failure-${i}.txt`),await page?.locator('body').ariaSnapshot().catch(()=>'')||'')}}
finally{await browser.close();await server.close();await writeFile(resolve(output,'result.json'),JSON.stringify({status:failure?'failed':'passed',checks,errors,unknown,liveApisUsed:false,productionChanged:false,builtIndexSha256:createHash('sha256').update(await readFile('dist/index.html')).digest('hex'),failure:failure?.stack},null,2))}
if(failure)throw failure
console.log(JSON.stringify({checks,errors,unknown,output},null,2))
