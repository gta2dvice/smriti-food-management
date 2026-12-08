const {chromium}=require(process.env.TEST_MODULES+'/playwright-core');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.join(process.cwd(),'frontend');
const output=process.argv[2];
process.env.VITE_SUPABASE_URL='https://fixture-smriti.example.com';
process.env.VITE_SUPABASE_ANON_KEY='sb_publishable_smriti_fixture_only';
const shop={id:'campus',name_en:'Campus Canteen',name_hi:'कैंपस कैंटीन'};
const item=(id,name,price,prep)=>({id,shop_id:shop.id,name_en:name,price_paise:price,estimated_prep_minutes:prep,is_available:true});
const fixtures={get_public_menu:{shops:[shop],categories:[],items:[item('samosa','Samosa',2500,3),item('dosa','Masala Dosa',7000,6),item('rice','Fried Rice',4500,12)]},
get_public_shop_workload:{shops:[{shop_id:shop.id,workload_level:'LESS_BUSY',wait_min_minutes:1,wait_max_minutes:2,estimate_available:true}]},
get_public_food_polls:[{id:'poll',shop_id:shop.id,question_en:'Which snack should we add?',is_open:true,total_votes:0,options:[]}],
get_public_surplus_offers:{offers:[]}};
(async()=>{
 const {createServer}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')));
 const server=await createServer({root,server:{host:'127.0.0.1',port:4178,strictPort:true}});
 let browser;
 try {
  await server.listen();
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  for(const [width,height] of [[360,820],[768,1024],[1440,960]]) {
   const page=await browser.newPage({viewport:{width,height},locale:'en-IN'});
   const errors=[];
   page.on('pageerror',err=>errors.push(err.message));
   await page.route('https://fixture-smriti.example.com/**',route=>route.fulfill({json:fixtures[new URL(route.request().url()).pathname.split('/').pop()]??{},headers:{'access-control-allow-origin':'*'}}));
   await page.goto('http://127.0.0.1:4178');
   await page.getByRole('heading',{name:'Samosa',exact:true}).waitFor({timeout:15000});
   const elements=[page.getByRole('heading',{name:/live canteen/i}),page.getByRole('button',{name:/quickbreak/i}),page.getByRole('searchbox'),page.getByRole('heading',{name:'Samosa',exact:true}),page.getByRole('heading',{name:'Which snack should we add?'})];
   const ys=await Promise.all(elements.map(async el=>(await el.boundingBox()).y));
   assert.deepEqual(ys,[...ys].sort((a,b)=>a-b));
   assert.equal(await page.locator('nav:visible a').count(),4);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.screenshot({path:path.join(output,'smriti-menu-'+width+'.png')});
   await page.getByRole('button',{name:/quickbreak/i}).click();
   await page.locator('#student-feature-quickBreak select').selectOption('10');
   const budget=page.getByRole('button',{name:/budget save money/i});
   await budget.click();
   await page.locator('#student-feature-budget select').selectOption('5000');
   await budget.click();
   assert.equal(await page.getByRole('heading',{name:'Masala Dosa',exact:true}).count(),0);
   assert.equal(await page.getByRole('heading',{name:'Fried Rice',exact:true}).count(),0);
   await page.getByRole('button',{name:'Clear all',exact:true}).click();
   await page.getByRole('heading',{name:'Masala Dosa',exact:true}).waitFor();
   await page.getByRole('button',{name:/savefood/i}).click();
   assert.equal(await page.locator('#student-feature-saveFood').isVisible(),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.deepEqual(errors,[]);
   console.log(width+'px layout and interaction checks passed');
   await page.close();
  }
 } finally {await browser?.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
