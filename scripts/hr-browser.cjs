const {webkit}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('assert/strict');
(async()=>{const b=await webkit.launch({executablePath:process.env.HR_TEST_WEBKIT||undefined});try{
const page=await b.newPage();page.setDefaultTimeout(5500);page.on('pageerror',e=>console.log(e.message.slice(0,100)));
await page.route('**/*',async r=>{let u=new URL(r.request().url());if(u.origin!=='http://localhost')return r.abort();let p=path.resolve('.hr-browser','.'+(u.pathname.startsWith('/assets/')?u.pathname:'/tests/hr/index.html'));if(!p.startsWith(path.resolve('.hr-browser')+path.sep)||!fs.existsSync(p))return r.abort();return r.fulfill({path:p})});
const role=(role,name)=>page.getByRole(role,{name,exact:true}),click=async name=>role("button",name).click();
for(const [width,height] of [[1366,768],[390,844]]){
 await page.setViewportSize({width,height});
 await page.goto("http://localhost/attendance/monthly");
 await role("table","Monthly attendance").waitFor();
 assert.equal(await role("table","Monthly attendance").locator("tbody tr").count(),18);
 console.log(width,await page.evaluate(()=>({rows:document.querySelectorAll('tbody tr').length,page:document.documentElement.scrollWidth})));
 await page.screenshot({path:".hr-browser/month-"+width+".png"});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
 const head=page.locator("thead th button"),first=()=>page.locator("tbody tr").first().locator("td").first().innerText();
 await head.first().click();assert.match(await first(),/18/);await head.first().click();assert.match(await first(),/01/);
 await click("Needs review · 5");assert.equal(await page.locator("tbody tr").count(),5);await click("Reset");
 await role("combobox","Department").selectOption({label:"Floor"});await head.nth(12).click();assert.match(await first(),/03/);await head.nth(12).click();assert.match(await first(),/01/);
 await click("Reset");await head.first().click();
 for(const h of await head.all()){if(await h.isVisible()){await h.click();const d=await h.locator("..").getAttribute("aria-sort");await h.click();assert.notEqual(await h.locator("..").getAttribute("aria-sort"),d)}}
 await role("combobox","Department").selectOption({label:"Security"});
 await page.getByPlaceholder("Search staff").fill("02");
 assert.equal(await page.locator("tbody tr").count(),1);
 await click("Actual");await click("Difference");await click("Plan");await click("Summary");
 await click("Demo employee 02");await page.screenshot({path:".hr-browser/shift-"+width+".png"});await click("Request correction");await role("dialog","New correction").waitFor();
 assert.equal(await role("button","Send for review").isEnabled(),false);
 await click("Cancel");await click("← Back");await click("Reset");
 await click("Leave");await click("New leave request");await page.getByText("Chargeable days").waitFor();await click("Back");
 await click("Rota preview");await page.screenshot({path:".hr-browser/rota-"+width+".png"});await page.locator("tbody input").first().fill("N");await click("Reset draft");assert.equal(await page.locator("tbody input").first().inputValue(),"D");
 await page.goto("http://localhost/attendance/monthly?view=preview&role=hr");
 await role("table","Monthly attendance").waitFor();
 assert.equal(await role("button","Rota preview").count(),0);
 await page.goto("http://localhost/staff/master");
 await page.locator("thead th button").first().click();assert.match(await first(),/18/);await page.locator("thead th button").first().click();assert.match(await first(),/01/);
 await role("link","Demo employee 02").click();
 await page.getByText("Documents & equipment").waitFor();
 assert.equal(await page.getByRole("dialog").count(),0);
 await page.screenshot({path:".hr-browser/profile-"+width+".png"});
 await click("← Employees");console.log(width,"profile, leave, corrections, filters, preview and HR separation OK");
}
}finally{await b.close()}})().catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1})