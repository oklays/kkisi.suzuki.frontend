// Dependency-free headless browser check against ONLY the disposable synthetic POS environment.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PrismaClient} from '@prisma/client';
import {InventoryManagement} from '@koperasi/application/inventory';
import {assertInventoryTarget} from './helpers/inventory-fixture.mjs';
assertInventoryTarget(process.env.POS_TEST_DATABASE_URL);
const db=new PrismaClient({datasources:{db:{url:process.env.POS_TEST_DATABASE_URL}}});
const {PrismaInventoryRepository}=await import('../src/infrastructure/repositories/prisma-inventory.repository.ts');
const base=process.env.POS_URL??'http://127.0.0.1:3126';
assert.equal(new URL(base).hostname,'127.0.0.1');assert.equal(new URL(base).port,'3126');
const profile=await mkdtemp(join(tmpdir(),'kkisi-inventory-scan-browser-'));
const browser=spawn(process.env.CHROME_BIN??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-sandbox','--disable-gpu','--disable-background-networking','--no-first-run','--remote-debugging-port=9256',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let socket;let nextId=0;const pending=new Map();let interception;const exceptions=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++nextId;const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP timed out: ${method}`));},15000);pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});socket.send(JSON.stringify({id,method,params}));});
let evaluate;let waitFor;
try{
 let target;for(let i=0;i<100;i++){try{target=(await(await fetch('http://127.0.0.1:9256/json/list')).json()).find(t=>t.type==='page');if(target)break;}catch{}await sleep(100);}assert.ok(target,'headless browser started');
 socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
 socket.addEventListener('message',async event=>{const data=JSON.parse(event.data);if(data.id){const p=pending.get(data.id);if(p){pending.delete(data.id);if(data.error)p.reject(new Error(data.error.message));else p.resolve(data.result);}}else if(data.method==='Runtime.exceptionThrown')exceptions.push(data.params.exceptionDetails.text);else if(data.method==='Fetch.requestPaused'){try{if(interception)await interception(data.params);else await send('Fetch.continueRequest',{requestId:data.params.requestId});}catch(e){exceptions.push(e.message);}}});
 evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;};
 waitFor=async expression=>{for(let i=0;i<150;i++){if(await evaluate(expression))return;await sleep(100);}throw new Error(`UI condition timed out: ${expression}`);};
 const set=async(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing input');Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 const click=async selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const clickText=async(selector,text)=>evaluate(`(()=>{const e=Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Button missing');e.click();})()`);
 const select=async(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 const submit=async selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).requestSubmit()`);
 socket.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Page.javascriptDialogOpening')void send('Page.handleJavaScriptDialog',{accept:true});});
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:`${base}/inventory`});await waitFor("!!document.querySelector('.login-card button')");await sleep(400);
 await set('input[name="username"]','syntheticadmin');await set('input[name="password"]','Synthetic-Pos-1');await click('.login-card button');
 await waitFor("document.querySelectorAll('.pos-product-card').length===25");
 assert.equal(await evaluate("document.querySelectorAll('.pos-tabs [role=tab]').length"),2);
 await click('a[href="/inventory"]');await waitFor("!!document.querySelector('.inventory-content') && !document.body.textContent.includes('Memuat dokumen…')");

 const rows=()=>evaluate("Array.from(document.querySelectorAll('.inventory-count-table tbody tr')).map(r=>r.innerText.replace(/\\s+/g,' ').trim())");
 const scan=async code=>{await set('input[aria-label="Cari atau scan produk stock opname"]',code);await evaluate(`document.querySelector('input[aria-label="Cari atau scan produk stock opname"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);};
 const upload=(name,text)=>evaluate(`(()=>{const i=document.querySelector('input[type=file]');const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(text)}],${JSON.stringify(name)},{type:'text/csv'}));i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 const saveCount=async(qty)=>{await set('input[aria-label="Jumlah fisik"]',String(qty));await submit('.inventory-count-form');};
 await clickText('.inventory-button','Buat draft');await waitFor("!!document.querySelector('input[name=period]')");
 await set('input[name=period]','Opname scan UAT');await submit('.inventory-form');
 await waitFor("!!document.querySelector('input[aria-label=\"Cari atau scan produk stock opname\"]')");

 // 1. Scanner flow: barcode + Enter opens the quantity field with focus, no mouse needed.
 await scan('ZZ31');await waitFor("document.activeElement?.getAttribute('aria-label')==='Jumlah fisik'");
 assert.match(await evaluate("document.querySelector('.inventory-count-form strong').textContent"),/ZZ 31|ZZ SYNTHETIC 31/);
 // 2. Add mode accumulates like the legacy scanner; focus returns to the search box after saving.
 await evaluate("document.querySelector('input[name=count-mode][type=radio]:not(:checked)').click()");
 await saveCount(3);await waitFor("document.querySelectorAll('.inventory-count-table tbody tr').length===1");
 await waitFor("document.activeElement?.getAttribute('aria-label')==='Cari atau scan produk stock opname'");
 assert.equal(await evaluate("document.querySelector('input[aria-label=\"Cari atau scan produk stock opname\"]').value"),'');
 await scan('ZZ31');await waitFor("document.activeElement?.getAttribute('aria-label')==='Jumlah fisik'");
 assert.match(await evaluate("document.querySelector('.inventory-mode-hint').textContent"),/Sudah dihitung: 3/);
 await saveCount(4);await waitFor("document.querySelector('.inventory-count-table tbody tr td:nth-child(3)')?.textContent.trim()==='7'");
 console.log('PASS: scan + Enter focuses quantity, add mode accumulates 3+4=7 and focus returns to scanning');
 // an unknown code reports itself instead of opening a form
 await scan('NO-SUCH-CODE');await waitFor("document.querySelector('.inventory-item-options')?.textContent.includes('Produk tidak ditemukan')");
 assert.equal(await evaluate("!!document.querySelector('.inventory-count-form')"),false);

 // 3. CSV import: a bad row blocks the whole file; nothing is written; a clean file is applied.
 await upload('hitung.csv','barcode,qty,catatan\nZZ32,5,rak A\nZZ33,2\nNOPE,1\nZZ34,x\n');
 await waitFor("!!document.querySelector('.inventory-import.has-issues')");
 const panel=await evaluate("document.querySelector('.inventory-import').innerText");
 assert.match(panel,/Baris 5: Jumlah harus bilangan bulat/);assert.match(panel,/Baris 4 \(NOPE\): Barcode tidak ditemukan/);
 assert.equal(await evaluate("Array.from(document.querySelectorAll('.inventory-import button')).find(b=>/^Simpan/.test(b.textContent)).disabled"),true);
 assert.equal((await rows()).length,1);
 await clickText('.inventory-import button','Tutup');
 await upload('hitung-bersih.csv','ZZ32;5;rak A\nZZ33;2\n');
 await waitFor("!!document.querySelector('.inventory-import') && !document.querySelector('.inventory-import.has-issues')");
 await clickText('.inventory-import button','Simpan 2 hitungan');
 await waitFor("document.querySelectorAll('.inventory-count-table tbody tr').length===3");
 assert.ok((await rows()).some(r=>/ZZ32/.test(r)&&/rak A/.test(r)));
 console.log('PASS: CSV import blocks bad files with line numbers, then applies a clean file atomically');

 // 4. CSV export is spreadsheet-safe and offers a named file.
 await evaluate("window.__dl=null;window.__blob=null;const o=URL.createObjectURL.bind(URL);URL.createObjectURL=b=>{window.__blob=b;return o(b);};HTMLAnchorElement.prototype.click=function(){window.__dl=this.download;};");
 await clickText('.inventory-tools button','Ekspor CSV');
 const csv=await evaluate("window.__blob.text()");assert.deepEqual(await evaluate("window.__blob.arrayBuffer().then(b=>Array.from(new Uint8Array(b).slice(0,3)))"),[239,187,191],'UTF-8 BOM so spreadsheets read accents');assert.match(csv,/^Barcode,Produk,Stok sistem,Fisik,Selisih/);assert.match(csv,/ZZ31,.*,10,7,-3/);
 assert.match(await evaluate("window.__dl"),/^stock-opname-NXT-SO-.*\.csv$/);
 console.log('PASS: count sheet exports as CSV');

 // Use 27 products from the disposable fixture, leaving ZZ40 free for the next draft.
 await upload('pages.csv',Array.from({length:24},(_,i)=>'ZZ'+(i+34+(i>=6?1:0))+';1').join('\n'));
 await waitFor("!!document.querySelector('.inventory-import') && !document.querySelector('.inventory-import.has-issues')");
 await clickText('.inventory-import button','Simpan 24 hitungan');
 await waitFor("document.querySelectorAll('.inventory-count-table tbody tr').length===27");
 assert.equal(await evaluate("document.querySelector('.inventory-pagination select').value"),'50');
 await evaluate("const limitSelect=document.querySelector('.inventory-pagination select');limitSelect.value='25';limitSelect.dispatchEvent(new Event('change',{bubbles:true}))");
 await waitFor("document.querySelectorAll('.inventory-count-table tbody tr').length===25");
 await clickText('.inventory-pagination button','Berikutnya');
 await waitFor("document.querySelectorAll('.inventory-count-table tbody tr').length===2");
 await clickText('.inventory-pagination button','Sebelumnya');
 await waitFor("document.querySelectorAll('.inventory-count-table tbody tr').length===25");

 // 5. A draft by another user: the supervisor (role 2) can approve it and edit it, cancellation stays with creator.
 const repo=new PrismaInventoryRepository(db,db);const owner=new InventoryManagement(repo);
 const cashier={userId:1,companyId:1,canSwitchBranch:false},now=new Date();
 const other=await owner.create(cashier,{requestKey:crypto.randomUUID(),period:'Draft kasir synthetic1',startDate:'2026-11-30',endDate:'2026-11-30',remarks:''},now);
 await owner.count(cashier,{id:other.id,itemId:40,actualQty:4,note:'',mode:'set'},now);
 await send('Page.reload');await waitFor("document.body.textContent.includes('Draft kasir synthetic1')");
 await evaluate("Array.from(document.querySelectorAll('.inventory-document-list button')).find(b=>b.textContent.includes('Draft kasir synthetic1')).click()");
 await waitFor("document.querySelector('.inventory-detail h2')?.textContent==='Draft kasir synthetic1'");
 assert.equal(await evaluate("!!document.querySelector('input[aria-label=\"Cari atau scan produk stock opname\"]')"),true,'shared count input');

 const buttons=await evaluate("Array.from(document.querySelectorAll('.inventory-detail .inventory-actions button')).map(b=>b.textContent.trim())");
 assert.deepEqual(buttons,['Setujui & perbarui stok']);
 await clickText('.inventory-actions button','Setujui & perbarui stok');await waitFor("document.querySelector('.inventory-confirm')?.open");await clickText('.inventory-confirm button','Ya, setujui');
 await waitFor("document.querySelector('.inventory-detail .inventory-badge')?.textContent==='Disetujui'");
 assert.match(await evaluate("document.querySelector('.inventory-remarks').textContent"),/Disetujui oleh syntheticadmin \(supervisor\)/);
 assert.equal((await db.$queryRaw`SELECT stock FROM db_items WHERE id=40`)[0].stock,4);
 console.log('PASS: supervisor approves another cashier draft with a visible trace; cancel stays with the creator');
 for(const width of [375,768]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<600});await sleep(300);
  await evaluate("Array.from(document.querySelectorAll('.inventory-document-list button')).find(b=>b.textContent.includes('Opname scan UAT')).click()");
  await waitFor("document.querySelector('.inventory-detail h2')?.textContent==='Opname scan UAT'");
  assert.equal(await evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"),true,`no horizontal page overflow at ${width}px`);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.inventory-tools button,.inventory-actions button')).filter(b=>!(b.getBoundingClientRect().left>=0&&b.getBoundingClientRect().right<=window.innerWidth)).map(b=>b.textContent.trim()+' '+JSON.stringify(b.getBoundingClientRect()))"),[],`tool buttons stay on screen at ${width}px`);
  const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(`/private/tmp/kkisi-inventory-scan-${width}.png`,Buffer.from(shot.data,'base64'));
 }
 console.log('PASS: new tools stay inside the viewport at 375px and 768px');
 assert.deepEqual(exceptions,[],'no browser runtime exceptions');
}catch(error){if(evaluate)console.error('Visible UI:',(await evaluate('document.body.innerText').catch(()=>'' )).slice(0,2500));throw error;}
finally{await db.$disconnect();socket?.close();browser.kill('SIGTERM');await new Promise(resolve=>browser.once('exit',resolve));await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
