// Disposable, seeded database only. Never provide a live connection.
const assert = require("node:assert/strict");
const { chromium } = require("@playwright/test");
module.exports = async function preview(db, peer) {
 const scope = await db.unsafe("select test.id('aru') as site, test.id('archived') as archived, test.id('manager') as actor")
 const site=scope[0].site
 const compete = (client,action) => client.begin(async tx=>{
  await tx.unsafe("SET LOCAL ROLE authenticated")
  await tx.unsafe("SELECT set_config('request.jwt.claim.sub',test.id($1)::text,true)",[client===db?'manager':'manager2'])
  return tx.unsafe("select public.cms_report_step(test.id('aru'),test.task(9),1,'Make Action',jsonb_build_object('action',$1::text,'reason','race'),gen_random_uuid())",[action])
 })
 const race=await Promise.allSettled([compete(db,'Suspend'),compete(peer,'Schedule Hearing')])
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
 assert.match(race.find(r=>r.status==='rejected').reason.message,/Changed by|^insufficient_privilege$/)
 const [winner]=await db.unsafe("SELECT version,stage,manager_id=test.id('manager') AS first FROM people_private.report_tasks WHERE id=test.task(9)")
 assert.equal(Number(winner.version),2)
 assert.equal(winner.stage,"HR")
 assert.equal(winner.first,race[0].status==="fulfilled")
 console.log('PASS two database sessions, one winner')
 await db.unsafe("RESET ROLE; RESET ALL; INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) SELECT test.id('ui'||g),test.id('aru'),'QA Dealer '||g,'Pit','Dealer',0 FROM generate_series(1,5) g").simple()
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-extensions']})
 const page=await browser.newPage({viewport:{width:1366,height:768}})
 let who='cctv'
 let issues=[]
 page.setDefaultTimeout(4500)
 page.on("pageerror",e=>{console.error("Browser issue",e.message);issues.push(e.message)})
 await page.addInitScript(id=>{window.fixtureSite=id},site)
 await page.addInitScript(id=>{window.fixtureArchived=id},scope[0].archived)
 await page.addInitScript(id=>{window.fixtureManager=id},scope[0].actor)
 await page.addInitScript(()=>{window.actor=sessionStorage.getItem('actor')||'surveillance';window.print=()=>{window.requested=true}})
 // The browser never supplies an identity. Bind each request to this test's
 // selected synthetic principal and return bytes only after PostgreSQL RLS.
 const acting=fn=>{
  const actor=who
  return db.begin(async tx=>{
   await tx.unsafe("SET LOCAL ROLE authenticated")
   await tx.unsafe("SELECT set_config('request.jwt.claim.sub',test.id($1)::text,true)",[actor])
   return fn(tx)
  })
 }
 await page.exposeFunction("labPhoto",async(bucket,path)=>{
  const [result]=await acting(tx=>tx.unsafe("SELECT encode(lab_png,'base64') AS png FROM storage.objects WHERE bucket_id=$1 AND name=$2",[bucket,path]))
  return result?.png||null
 })
 await page.exposeFunction("labRows",(start,end,ids)=>acting(tx=>tx.unsafe(
  `SELECT id,incident,incident_date::text,incident_time::text,photo_url,outcome FROM public.incidents
   WHERE casino_id=test.id('aru') AND incident LIKE 'Archive %' AND
   (CASE WHEN $1::text IS NULL THEN created_at<='2026-12-15T19:24:19.165553Z' ELSE id::text=ANY(string_to_array($1::text,',')) END)
   ORDER BY id LIMIT $2 OFFSET $3`,[ids?ids.join(","):null,end-start+1,start])).catch(e=>{console.log("archive rows",e.code,e.message);throw e}))
 const unchanged=async()=> (await db.unsafe(`SELECT
  (SELECT count(*) FROM people_private.cases) AS cases,
  (SELECT count(*) FROM people_private.matters) AS matters,
  (SELECT count(*) FROM people_private.report_tasks) AS tasks,
  (SELECT count(*) FROM people_private.report_events) AS events,
  (SELECT count(*) FROM people_private.report_evidence) AS copies,
  (SELECT md5(string_agg(row_to_json(i)::text,'|' ORDER BY id)) FROM public.incidents i) AS sources,
  (SELECT md5(string_agg(row_to_json(o)::text,'|' ORDER BY name)) FROM storage.objects o) AS files`))[0]
 let loseReply=true
 await page.exposeFunction("labRPC",async (rpc,args)=>{
  if (!/^cms_(archive_(staff|history)|report_(submit|step|board|photo|context)|people_capabilities|cctv_(feed|options|write)|case_(open_v2|file_download|link_options|inbox_v2|workflow|detail_v2|document_access))$/.test(rpc)) throw Error("Unsupported mock RPC "+rpc)
  const keys=Object.keys(args)
  if(!keys.every(k=>/^p_[a-z_]+$/.test(k))) throw Error("Bad key")
  try {
  const response=await db.begin(async tx=>{
   await tx.unsafe("SET LOCAL ROLE authenticated")
   await tx.unsafe("SELECT set_config('request.jwt.claim.sub',test.id($1)::text,true)",[who])
   const q="SELECT public."+rpc+"("+keys.map((k,i)=>k+"=>$"+(i+1)).join(",")+") AS v"
   return (await tx.unsafe(q,keys.map(k=>k==="p_casino"?site:args[k])))[0].v
  })
  if(rpc==="cms_report_submit" && loseReply){loseReply=false;throw Error("Simulated lost response")}
  return response
  }catch(e){if(e.code==="42501")throw Error("SQLSTATE 42501");console.log("RPC",rpc,e.message);throw e}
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
 const as=async (role,path)=>{who=role;await page.evaluate(r=>sessionStorage.setItem("actor",r),role==="cctv"?"surveillance":role);await page.goto(root+path)}
 const checkWidth=async()=>assert.equal(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('main,.ri-list,.ri-detail,.ri-form')].every(x=>x.scrollWidth<=x.clientWidth+2)),true)
 const shot=async name=>{await checkWidth();await page.screenshot({animations:'disabled',path:'dist-report-lab/'+name+'.png'})}
 try{
 const fixture=await page.evaluate(()=>{
   const canvas=document.createElement("canvas")
   canvas.width=360;canvas.height=180
   const ctx=canvas.getContext("2d")
   ctx.fillStyle="#18485a";ctx.fillRect(0,0,360,180)
   ctx.fillStyle="#e5ae48";ctx.fillRect(0,0,10,180)
   ctx.fillStyle="white";ctx.font="bold 23px sans-serif";ctx.fillText("Synthetic report photo",25,85)
   ctx.font="16px sans-serif";ctx.fillText("Offline QA only",25,115)
   return canvas.toDataURL("image/png").split(",")[1]
 })
 await db.unsafe("UPDATE storage.objects SET lab_png=decode($1,'base64') WHERE bucket_id='incident-photos'",[fixture])
 await page.goto(root+'/incidents')
 await page.getByLabel("Report view").selectOption("Journal")
 await page.getByText("Table check 1",{exact:true}).first().waitFor()
 await page.getByLabel("Journal period").selectOption("month")
 await page.getByRole('searchbox',{name:"Search journal"}).fill('Table check 8')
 assert.equal(await page.locator('tbody tr').count(),1)
 await page.getByRole('searchbox',{name:"Search journal"}).fill('')
 await page.getByLabel("Search journal").blur()
 await page.locator(".ct-expand").first().click()
 await page.locator(".ct-detail").first().waitFor()
 await page.locator(".ct-expand").first().click()
 await click('Date · EAT')
 assert.match(await page.locator(".ct-expand").first().innerText(),/Table check 1/)
 await click('Date · EAT')
 assert.match(await page.locator(".ct-expand").first().innerText(),/Table check 9/)
 await shot("journal")
 await page.setViewportSize({width:390,height:844})
 await page.getByLabel("Sort journal").selectOption("people")
 await click("Sort ascending")
 assert.match(await page.locator(".ct-expand").first().innerText(),/Table check 1/)
 await shot("journal-phone")
 await page.getByLabel('Report view',{exact:true}).selectOption('Reports')
 await page.getByLabel("Search CCTV").waitFor()
 await page.goBack()
 await page.getByLabel("Journal period").waitFor()
 await page.setViewportSize({width:1366,height:768})
 console.log("PASS journal, search, view switch and return on phone")
 await click('New report')
 const form=page.locator('.ct-form')
 await form.locator('input[type=datetime-local]').fill('2026-10-12T00:10')
 await form.getByLabel(/^\s*Type/).selectOption({label:'Wrong payout'})
 const duty=form.getByLabel('Manager on duty');assert.equal(await duty.locator('option').count(),15);await duty.selectOption({index:1})
 await form.getByLabel(/Matrix code/).selectOption('TEST')
 await form.getByText('Demo only',{exact:true}).waitFor()
 for(let g=1;g<=5;g++){
  const select=form.getByLabel(/Participants/)
  const id=await select.locator('option').filter({hasText:'QA Dealer '+g}).getAttribute('value')
  await select.selectOption(id)
 }
 await form.locator('textarea').fill('Synthetic table observation for review')
 const beforeUpload=await unchanged()
 await form.locator('input[type=file]').setInputFiles({name:'broken.png',mimeType:'image/png',buffer:Buffer.from('bad image')})
 await form.getByText(/Photo could not be prepared/).waitFor()
 assert.ok(await button('Submit report').isDisabled())
 assert.deepEqual(await unchanged(),beforeUpload)
 console.log('PASS corrupt image stops submit with no upload')
 await form.locator('input[type=file]').setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from(fixture,'base64')})
 await form.getByText(/Photo attached/).waitFor()
 await page.waitForFunction(()=>document.querySelector('img[alt="Selected report photo"]')?.naturalWidth===360)
 await click('Submit report')
 await form.getByText(/Simulated lost response/).waitFor()
 const committed=await unchanged()
 await click('Submit report')
 await page.getByText(/Sent to Manager Inbox/).waitFor()
 assert.deepEqual(await unchanged(),committed)
 console.log('PASS retry after lost response, no duplicate source, tasks or JPEG')
 console.log('PASS /incidents new report + 5 participants + JPEG')
 const [target]=await db.unsafe("SELECT id::text AS key FROM public.incidents WHERE casino_id=test.id('aru') AND incident='Synthetic table observation for review'")
 if(!target) throw Error("No test report")
 const afterUpload=await unchanged()
 assert.equal(afterUpload.files,beforeUpload.files)
 assert.equal(Number(afterUpload.copies),Number(beforeUpload.copies)+1)
 assert.equal(Number(afterUpload.tasks),Number(beforeUpload.tasks)+5)
 assert.equal(afterUpload.cases,beforeUpload.cases)
 assert.equal((await db.unsafe('SELECT photo_url FROM public.incidents WHERE id=$1',[target.key]))[0].photo_url,null)
 console.log('PASS one private JPEG, no URL or bucket copy, five tasks and no case')
 for(const role of ['cctv','hr','shift_manager','pitrole']){
   who=role
   await page.evaluate(a=>sessionStorage.setItem("actor",a),role==='pitrole'?'pit':role==='cctv'?'surveillance':role)
   await page.goto(root+'/incidents')
   if(role==="cctv")await page.getByLabel("Report view").selectOption("Report photos")
   else await page.getByText("Report photos",{exact:true}).filter({visible:true}).first().click()
   await page.locator('.ri-list article').first().waitFor()
   const options=await page.locator('.ri-list article').allTextContents()
   const hit=options.findIndex(x=>x.toLowerCase().includes(target.key.slice(0,8).toLowerCase()))
   if(hit<0) throw Error("test photo not in "+role+" sample "+options.map(x=>x.slice(0,12)))
   await page.locator('.ri-list article').nth(hit).getByRole('button',{name:/Open photo/}).click()
   await page.waitForFunction(()=>document.querySelector('[role=dialog] img')?.naturalWidth===360,null,{timeout:5500})
   await page.keyboard.press("Escape")
   await page.getByRole('dialog').waitFor({state:"hidden"})
   console.log("PASS popup "+role)
 }
 await as('manager','/incidents')
 await assert.rejects(acting(tx=>tx.unsafe("SELECT public.cms_cctv_feed(test.id('aru'),'2026-10-01','2026-11-01',test.id('ui1'))")),/history restricted/)
 who="hr"
 const [linked]=await acting(tx=>tx.unsafe("SELECT count(*) AS n FROM generate_series(1,5) g CROSS JOIN LATERAL jsonb_array_elements(public.cms_cctv_feed(test.id('aru'),'2026-10-01','2026-11-01',test.id('ui'||g))) r WHERE r->>'id'=$1 AND r->>'employee'=test.id('ui'||g)::text",[target.key]))
 who="manager"
 assert.equal(Number(linked.n),5)
 console.log("PASS profile history for each of five selected employee IDs")
 await page.getByRole('link',{name:'Inbox',exact:true}).click()
 const row=i=>page.locator('.ri-list article').filter({hasText:'QA Dealer '+i})
 await row(1).waitFor()
 await row(1).getByRole('button',{name:/Open photo/}).click()
 await page.waitForFunction(()=>document.querySelector('[role=dialog] img')?.naturalWidth===360)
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
 await row(1).getByText(/ EAT$/).first().waitFor()
 await shot('hr-phone')
 const prior=await unchanged()
 await click("Historical reports")
 await page.getByLabel("Sort reports").selectOption("staff")
 await shot("review-phone")
 await page.setViewportSize({width:1366,height:768})
 await shot("review-desktop")
 await page.setViewportSize({width:390,height:844})
 await page.getByText(/292 of 292 reports/).waitFor()
 await page.getByLabel("Search reports").fill("Archive observation 292")
 await page.locator(".ir-item button").first().click()
 await page.getByLabel("Role on report").selectOption("Dealer")
 await page.getByLabel("Staff on report date").selectOption({label:"Test 1 · Dealer · Pit"})
 await click("Link to employee")
 await page.getByText("Added to employee history.").waitFor()
 await checkWidth()
 await click("Remove link")
 await page.getByLabel("Reason for removal").fill("Synthetic correction")
 await click("Confirm removal")
 await page.getByText("Link removed. Original report unchanged.").waitFor()
 assert.deepEqual(await unchanged(),prior)
 console.log("PASS mobile HR links & unlinks archive, no source change or case")
 await click("Review for a new case")
 await page.getByText("Verify the employee in Staff Master").waitFor()
 await page.getByRole('dialog').getByText("Verify manually").first().waitFor()
 assert.equal(await page.getByRole("dialog").getByRole("combobox",{name:"Employee",exact:true}).inputValue(),"")
 await page.keyboard.press("Escape")
 await page.getByRole("dialog").waitFor({state:"hidden"})
 await page.getByRole("button",{name:/HR Inbox/}).click()
 await row(1).waitFor()
 assert.deepEqual(await unchanged(),prior)
 console.log("PASS 292 synthetic sources visible across pages, no preselection, no case opened")
 await page.setViewportSize({width:1366,height:768})
 for(let i=1;i<=5;i++){
  await row(i).locator('.ri-toggle').click()
  const detail=row(i).locator('.ri-detail')
  await detail.getByText([/dated conversation/,/Print the request/,/Print the approved warning/,/Set a date and chair/,/Record the approved period/][i-1]).waitFor()
  await row(i).scrollIntoViewIfNeeded()
  await shot('HR-'+i)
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
 await shot('HR-period')
 await click('Record suspension')
 await row(5).locator('.ri-toggle b').filter({hasText:'Next Action'}).waitFor()
 await row(5).scrollIntoViewIfNeeded()
 await shot('HR-next')
 console.log('PASS private case upload + dated follow-up')
 await db.unsafe("SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);SELECT test.command(test.matter(2),'begin_review','{\"note\":\"Synthetic review\"}'); SELECT test.command(test.matter(2),'facts_review','{\"facts\":\"Synthetic factual check\",\"allegations\":\"Alleged synthetic conduct\",\"rule_reference\":\"Synthetic procedure v1\",\"evidence_review\":\"Synthetic records only\",\"hearing_required\":true}');SELECT test.command(test.matter(2),'document_prepare','{\"kind\":\"explanation_request\",\"response_due\":\"2026-10-15T09:00:00Z\",\"allegations\":\"Synthetic allegation\",\"evidence_access\":\"Synthetic private review room\",\"understood_language\":\"Kiswahili\"}');RESET ROLE;").simple()
 const [link]=await db.unsafe("select test.matter(2) m,test.id('lab2') e")
 await as('hr','/people/cases?employee='+link.e+'&matter='+link.m)
 await page.getByRole('tab',{name:/Documents/}).click()
 await shot('HR-print')
 await click('Preview / print')
 await click('Print / save PDF')
 await page.waitForFunction(()=>window.requested===true)
 await page.pdf({path:'dist-report-lab/print.pdf',format:'A4'})
 await click('Close document preview')
 await page.getByText('Delivery not recorded').waitFor()
 console.log('PASS document preview + A4 PDF, no delivery')
 await page.getByRole('tab',{name:/Attachments/}).click()
 const cat=page.getByLabel(/Document \/ evidence type/)
 await cat.selectOption("explanation_signed")
 await shot("HR-explanation-upload")
 await cat.selectOption("hearing_record")
 await shot("HR-hearing-upload")
 await db.unsafe(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
 INSERT INTO test.results SELECT 'newscan',test.command(test.matter(2),'file_upload','{"category":"service_scan","filename":"service.pdf","mime":"application/pdf","base64":"JVBERi0xLjcKc3ludGhldGlj"}');
 SELECT test.command(test.matter(2),'service_record',jsonb_build_object('document_id',public.cms_case_detail_v2(test.matter(2))->'documents'->0->>'id','occurred_at','2026-10-14T09:00:00Z','served_by','Synthetic reviewer','method','signed','signature_attested',true,'scan_id',(SELECT v->>'file_id' FROM test.results WHERE k='newscan')));
 INSERT INTO test.results SELECT 'newreply',test.command(test.matter(2),'file_upload','{"category":"explanation_signed","filename":"reply.pdf","mime":"application/pdf","base64":"JVBERi0xLjcKc3ludGhldGlj"}');
 SELECT test.command(test.matter(2),'explanation_record',jsonb_build_object('kind','signed','occurred_at','2026-10-14T09:00:00Z','note','Synthetic response','file_id',(SELECT v->>'file_id' FROM test.results WHERE k='newreply'),'employee_signature_attested',true,'manager_receipt_only',true));
 RESET ROLE;`).simple()
 await as('hr','/people/cases?employee='+link.e+'&matter='+link.m)
 await page.getByText('Arrange the hearing',{exact:true}).waitFor()
 const date=page.locator('input[type=datetime-local]').first()
 await date.fill('2026-10-19T11:30')
 await date.scrollIntoViewIfNeeded()
 await shot('HR-hearing-date')
 console.log("PASS HR guidance, print, upload options, hearing date")
 await as('pit','/people/cases?employee='+link.e+'&matter='+link.m)
 await page.getByText(/Disciplinary cases are unavailable/).waitFor()
 assert.equal(await page.getByText(/Attachments|Grounds ·|Preview \/ print/).count(),0)
 console.log('PASS direct case URL blocked for Pit')
 const baseline=await unchanged()
 const [file]=await db.unsafe("SELECT v->>'file_id' AS id FROM test.results WHERE k='newreply'")
 assert.ok(file.id)
 for(const role of ["cctv","manager","hr","shift_manager","pitrole","pit_no_acl","foreign","reception","finance","finance_no_cap","finance_no_module","finance_no_storage","foreign_finance"]){
  await as(role,"/test/photo?id="+target.key)
  await page.getByRole("button",{name:/Open photo/}).click()
  const allowed=["cctv","manager","hr","shift_manager","pitrole"].includes(role)
  if(allowed){
   await page.waitForFunction(()=>document.querySelector('[role=dialog] img')?.naturalWidth===360)
  }else{
   await page.getByText(/Photo unavailable/).waitFor()
   assert.equal(await page.locator('[role=dialog] img').count(),0)
   assert.equal(await page.evaluate(async id=>{
    try {await window.labRPC("cms_report_photo",{p_casino:"synthetic-casino",p_incident:id});return false}
    catch(e){return /SQLSTATE 42501/.test(e.message)}
   },target.key),true)
  }
  if(role==="manager"){
   await page.keyboard.press("Escape")
   await page.getByRole("dialog").waitFor({state:"hidden"})
   who="reception"
   await page.getByRole("button",{name:/Open photo/}).click()
   await page.getByText(/Photo unavailable/).waitFor()
   assert.equal(await page.locator('[role=dialog] img').count(),0)
   who=role
   console.log("PASS re-open reauthorizes and hides previously viewed JPEG")
  }
  const canRead=await page.evaluate(async id=>{
   try {const result=await window.labRPC("cms_case_file_download",{p_file:id,p_request:crypto.randomUUID()});return !!result.base64}
   catch(e){if(!/SQLSTATE 42501/.test(e.message))throw e;return false}
  },file.id)
  assert.equal(canRead,role==="manager"||role==="hr",role+" private document access")
  await page.keyboard.press("Escape")
  console.log("PASS private Report photo + private document",role,allowed,canRead)
 }
 await as('admin','/test/legacy')
 await page.waitForFunction(()=>document.querySelector('img[alt="Original journal image"]')?.naturalWidth===360)
 await as("foreign","/test/other")
 await page.waitForFunction(()=>document.querySelector('img[alt="Other site"]')?.naturalWidth===360)
 console.log("PASS prior viewers in Arusha and other site, same basename")
 assert.deepEqual(await unchanged(),baseline)
 console.log("PASS read-only review: no new cases, events, evidence, tasks or changes to reports/files")
 // Use the deployed, non-routed mode and verify both manual handoffs separately.
 await db.unsafe("RESET ROLE; RESET ALL; UPDATE people_private.report_rules SET enabled=false WHERE casino_id=test.id('aru'); INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) SELECT test.id('demo'||g),test.id('aru'),'Test person '||g,'Pit','Dealer',0 FROM generate_series(6,7) g").simple()
 const [reviewer]=await db.unsafe("SELECT test.id('hr') AS hr")
 for(const i of [6,7]){
   const direct=i===7
   await page.setViewportSize({width:direct?390:1366,height:direct?844:768})
   await as(direct?'manager':'cctv','/incidents')
   await button(direct?"New incident":"New report").waitFor()
   assert.equal(await button(direct?"New report":"New incident").count(),0)
   await page.getByLabel('Search reports').waitFor()
   assert.equal(await page.getByLabel("Review topic").count(),0)
   await click("Filters")
   await page.getByLabel("Review topic").waitFor()
   await click("Filters")
   assert.equal(await page.getByLabel("Review topic").count(),0)
   if(!direct) {
     await page.getByLabel("Report view").selectOption("Reports")
     await page.getByLabel("Search CCTV").waitFor()
     await page.getByRole("link",{name:"Reports",exact:true}).click()
     await page.getByLabel("Search reports").waitFor()
   }
   await shot(direct?'direct-manager-phone':'report-cctv')
   await click(direct?"New incident":"New report")
   const entry=page.locator('.ct-form')
   await entry.locator('input[type=datetime-local]').fill('2026-10-12T00:10')
   await entry.getByLabel(/^\s*Type/).selectOption({label:'Wrong payout'})
   const person=entry.getByLabel(/Participants/)
   const employee=await person.locator('option').filter({hasText:'Test person '+i}).getAttribute('value')
   await person.selectOption(employee)
   await entry.locator('textarea').fill('Test description '+i)
   const initial=await unchanged()
   await click(direct?'Save & choose HR':'Send to manager')
   if(!direct){
     await page.getByText(/Sent for manager review/).waitFor()
     await as('manager','/incidents')
     await page.getByRole('link',{name:'Inbox',exact:true}).click()
     await click("Filters")
     await page.getByLabel(/Through/).fill('2026-10-12')
     await page.locator('tbody tr').filter({hasText:'Test person '+i}).getByRole('button',{name:/^Review/}).click()
     await click('Send to HR…')
   }
   const dialog=page.getByRole('dialog')
   await dialog.waitFor()
   assert.equal(await dialog.getByLabel('Employee',{exact:true}).inputValue(),employee)
   assert.equal(await dialog.getByLabel('Responsible manager').inputValue(),scope[0].actor)
   assert.equal((await unchanged()).cases,initial.cases)
   await dialog.getByLabel('HR controller').selectOption(reviewer.hr)
   await click('Create case & send to HR')
   await dialog.waitFor({state:'hidden'})
   const after=await unchanged()
   assert.equal(Number(after.cases),Number(initial.cases)+1)
   assert.equal(Number(after.matters),Number(initial.matters)+1)
   await as('hr','/people/cases')
   await page.getByText('Test person '+i,{exact:true}).first().click()
   await page.getByText('Test description '+i,{exact:true}).waitFor()
   const [link]=await db.unsafe("SELECT matter_id AS m FROM people_private.cases WHERE employee_id=$1",[employee])
   for(const section of ['history','documents','files']){
     await as('hr','/people/cases?employee='+employee+'&matter='+link.m+'&section='+section)
     const current=page.getByRole('tab',{selected:true,name:section==='history'?/History/:section==='documents'?/Documents/:/Attachments/})
     await current.waitFor()
     if(section==='history')await page.getByText('Test description '+i,{exact:true}).waitFor()
   }
   console.log('PASS',direct?'Manager incident to HR':'CCTV report to Manager to HR','one confirmed case, facts, documents, attachments')
 }
 assert.deepEqual(issues,[])
 }catch(e){console.log('Alerts',await page.getByRole('alert').allTextContents());console.log('QA screen', (await page.locator('body').innerText()).slice(0,580),issues.slice(0,2));console.log(e.stack.slice(0,560));throw e}
 finally{await browser.close()}
}
