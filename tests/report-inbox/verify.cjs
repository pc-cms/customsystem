// Disposable, seeded database only. Never provide a live connection.
const assert = require("node:assert/strict");
const { chromium } = require("@playwright/test");
module.exports = async function preview(db, peer) {
 const scope = await db.unsafe("select test.id('aru') as site, test.id('manager') as actor")
 const site=scope[0].site
 const compete = (client,action) => client.begin(async tx=>{
  await tx.unsafe("SET LOCAL ROLE authenticated")
  await tx.unsafe("SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true)")
  return tx.unsafe("select public.cms_report_step(test.id('aru'),test.task(7),1,'Make Action',jsonb_build_object('action',$1::text,'reason','race'),gen_random_uuid())",[action])
 })
 const race=await Promise.allSettled([compete(db,'Suspend'),compete(peer,'Schedule Hearing')])
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
 assert.match(race.find(r=>r.status==='rejected').reason.message,/Changed by/)
 console.log('PASS two database sessions, one winner')
 await db.unsafe("RESET ROLE; RESET ALL; INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) SELECT test.id('ui'||g),test.id('aru'),'QA Dealer '||g,'Pit','Dealer',0 FROM generate_series(1,5) g").simple()
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-extensions']})
 const page=await browser.newPage({viewport:{width:1366,height:768}})
 let who='cctv'
 let issues=[]
 page.setDefaultTimeout(4500)
 page.on("pageerror",e=>issues.push(e.message))
 await page.addInitScript(()=>{window.actor=sessionStorage.getItem('actor')||'surveillance';window.print=()=>{window.requested=true}})
 await page.exposeFunction("labRPC",async (rpc,args)=>{
  if (!/^cms_(report_(submit|step|board|photo|context)|people_capabilities|cctv_(feed|options)|case_(link_options|inbox_v2|workflow|detail_v2|document_access))$/.test(rpc)) throw Error("Unsupported mock RPC "+rpc)
  const keys=Object.keys(args)
  if(!keys.every(k=>/^p_[a-z_]+$/.test(k))) throw Error("Bad key")
  try {
  return await db.begin(async tx=>{
   await tx.unsafe("SET LOCAL ROLE authenticated")
   await tx.unsafe("SELECT set_config('request.jwt.claim.sub',test.id($1)::text,true)",[who])
   const q="SELECT public."+rpc+"("+keys.map((k,i)=>k+"=>$"+(i+1)).join(",")+") AS v"
   return (await tx.unsafe(q,keys.map(k=>k==="p_casino"?site:args[k])))[0].v
  })
  }catch(e){console.log("RPC",rpc,e.message);throw e}
 })
 const root='http://127.0.0.1:58976'
 await page.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.origin!==root)return route.abort()
  const path=/^\/assets\/[\w.-]+\.(js|css)$/.test(url.pathname)?url.pathname:'/tests/report-inbox/index.html'
  return route.fulfill({path:'dist-report-lab'+path,headers:{'content-security-policy':"default-src 'self'; connect-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'"}})
 })
 const button=(name)=>page.getByRole('button',{name,exact:true})
 const click=async name=>button(name).click()
 const as=async (role,path)=>{who=role;await page.evaluate(r=>sessionStorage.setItem("actor",r),role);await page.goto(root+path)}
 const checkWidth=async()=>assert.equal(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('main,.ri-list,.ri-detail,.ri-form')].every(x=>x.scrollWidth<=x.clientWidth+2)),true)
 const shot=async name=>{await checkWidth();await page.screenshot({path:'dist-report-lab/'+name+'.png'})}
 try{
 await page.goto(root+'/incidents')
 await click('New report')
 const form=page.locator('.ct-form')
 await form.locator('input[type=datetime-local]').fill('2026-10-12T00:10')
 await form.getByLabel(/^\s*Type/).selectOption({label:'Wrong payout'})
 await form.getByLabel(/Matrix code/).selectOption('TEST')
 await form.getByText('Demo only',{exact:true}).waitFor()
 for(let g=1;g<=5;g++){
  const select=form.getByLabel(/Participants/)
  const id=await select.locator('option').filter({hasText:'QA Dealer '+g}).getAttribute('value')
  await select.selectOption(id)
 }
 await form.locator('textarea').fill('Synthetic table observation for review')
 await form.locator('input[type=file]').setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')})
 await form.getByText(/Photo attached/).waitFor()
 await click('Submit report')
 await page.getByText(/Original in All records/).waitFor()
 console.log('PASS /incidents new report + 5 participants + JPEG')
 await as('manager','/incidents')
 await click('Manager Inbox')
 const row=i=>page.locator('.ri-list article').filter({hasText:'QA Dealer '+i})
 await row(1).waitFor()
 await row(1).getByRole('button',{name:/Open photo/}).click()
 await page.waitForFunction(()=>document.querySelector('[role=dialog] img')?.naturalWidth>0)
 await page.keyboard.press("Escape")
 await page.getByRole('dialog').waitFor({state:'hidden'})
 await shot('manager')
 const actions=['Verbal Warning','Request Written Explanation','Written Warning (Notification)','Schedule Hearing','Suspend']
 for(let i=1;i<=5;i++){
  if(i===4)await page.setViewportSize({width:390,height:844})
  const item=row(i)
  await item.locator('.ri-toggle').press("Enter")
  await item.locator('[name=action]').selectOption(actions[i-1])
  if(i===1)await item.locator('[name=spoken]').fill('2026-10-12T07:00')
  await item.locator('[name=reason]').fill('Synthetic review '+i)
  if(i===4){await item.scrollIntoViewIfNeeded();await shot('phone')}
  await click('Make Action')
  await item.locator('.ri-toggle b').filter({hasText:/^HR$/}).waitFor()
  console.log('PASS',actions[i-1])
 }
 await as('hr','/people/cases?view=inbox')
 await row(1).waitFor()
 await shot('hr-phone')
 await page.setViewportSize({width:1366,height:768})
 for(let i=1;i<=5;i++){
  await row(i).locator('.ri-toggle').click()
  await row(i).locator('form:visible [name=reason]:visible').fill('Independent review')
  await click('Review & open case')
  await row(i).getByText(/Open case · queued/).waitFor()
 }
 await shot('hr')
 console.log('PASS HR linked five separate subjects')
 await row(5).getByText(/Open case · queued/).click()
 await page.getByText(/Grounds · Synthetic review 5/).waitFor()
 await page.getByRole('tab',{name:/Attachments/}).click()
 await page.locator('input[type=file]').setInputFiles({name:'authority.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nsynthetic')})
 await click('Upload private attachment')
 await page.getByRole("tab",{name:"Attachments (1)"}).click()
 await page.getByText(/authority.pdf/).waitFor()
 await as('hr','/people/cases?view=inbox')
 await row(5).locator('.ri-toggle').click()
 await row(5).locator('[name=start]').fill('2026-10-14T10:00')
 await row(5).locator('[name=end]').fill('2026-10-14T11:00')
 await row(5).locator('[name=file]').selectOption({label:'authority.pdf'})
 await row(5).locator('[name=reason]').fill('Approved period tracking only')
 await click('Record suspension')
 await row(5).locator('.ri-toggle b').filter({hasText:'Next Action'}).waitFor()
 console.log('PASS private case upload + dated follow-up')
 await db.unsafe("SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);SELECT test.command(test.matter(2),'begin_review','{\"note\":\"Synthetic review\"}'); SELECT test.command(test.matter(2),'facts_review','{\"facts\":\"Synthetic factual check\",\"allegations\":\"Alleged synthetic conduct\",\"rule_reference\":\"Synthetic procedure v1\",\"evidence_review\":\"Synthetic records only\",\"hearing_required\":true}');SELECT test.command(test.matter(2),'document_prepare','{\"kind\":\"explanation_request\",\"response_due\":\"2026-10-15T09:00:00Z\",\"allegations\":\"Synthetic allegation\",\"evidence_access\":\"Synthetic private review room\",\"understood_language\":\"Kiswahili\"}');RESET ROLE;").simple()
 const [link]=await db.unsafe("select test.matter(2) m,test.id('lab2') e")
 await as('manager','/people/cases?employee='+link.e+'&matter='+link.m)
 await page.getByRole('tab',{name:/Documents/}).click()
 await click('Preview / print')
 await click('Print / save PDF')
 await page.waitForFunction(()=>window.requested===true)
 await page.pdf({path:'dist-report-lab/print.pdf',format:'A4'})
 await click('Close document preview')
 await page.getByText('Delivery not recorded').waitFor()
 console.log('PASS document preview + A4 PDF, no delivery')
 await as('pit','/people/cases?employee='+link.e+'&matter='+link.m)
 await page.getByText(/Disciplinary cases are unavailable/).waitFor()
 assert.equal(await page.getByText(/Attachments|Grounds ·|Preview \/ print/).count(),0)
 console.log('PASS direct case URL blocked for Pit')
 assert.deepEqual(issues,[])
 }catch(e){console.log('QA screen', (await page.locator('body').innerText()).slice(0,580),issues.slice(0,2));console.log(e.stack.slice(0,560));throw e}
 finally{await browser.close()}
}
