import assert from 'node:assert/strict';
import test,{before,beforeEach,after} from 'node:test';
import {randomUUID} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {InventoryManagement} from '@koperasi/application/inventory';
import {parseCheckout} from '@koperasi/domain/pos/sale';
import {assertInventoryTarget,assertInventoryMarker,resetInventoryFixture,insertInventoryFixture,inventoryNow,inventoryDay} from './helpers/inventory-fixture.mjs';
const enabled=process.env.INVENTORY_DB_TEST==='1';
const target=process.env.POS_TEST_DATABASE_URL;
if(enabled)assertInventoryTarget(target);
const db=enabled?new PrismaClient({datasources:{db:{url:target}}}):null;
const inventoryAdapter=enabled?await import('../src/infrastructure/repositories/prisma-inventory.repository.ts').catch(()=>null):null;
const ctx={companyId:1,userId:1,canSwitchBranch:false};const admin={...ctx,userId:3,canSwitchBranch:true,canSupervise:true};
const repository=(writer=db)=>new inventoryAdapter.PrismaInventoryRepository(db,writer);
const management=()=>new InventoryManagement(repository());
const createInput=()=>({requestKey:randomUUID(),period:'Synthetic October',startDate:inventoryDay,endDate:inventoryDay,remarks:''});
const create=()=>management().create(ctx,createInput(),inventoryNow);
const count=(id,actualQty=17,mode='set')=>management().count(ctx,{id,itemId:11,actualQty,note:'Physical count',mode},inventoryNow);
const item=async()=> (await db.$queryRaw`SELECT stock,status_so FROM db_items WHERE id=11`)[0];
const audits=async()=>await db.$queryRaw`SELECT qty,note,company_id,item_id FROM db_stockentry ORDER BY id`;
const check=(name,fn)=>test(name,{skip:!enabled},fn);
before(async()=>{if(enabled){await assertInventoryMarker(db);assert.ok(inventoryAdapter?.PrismaInventoryRepository,'inventory transactional adapter implemented');}});
beforeEach(async()=>{if(enabled)await resetInventoryFixture(db);});after(async()=>await db?.$disconnect());
check('draft creation replay, original snapshot, explicit zero, approval replay and physical valuation',async()=>{
 const input=createInput();const [first,replay]=await Promise.all([management().create(ctx,input,inventoryNow),management().create(ctx,input,inventoryNow)]);assert.equal(first.id,replay.id);
 await assert.rejects(management().create(ctx,{...input,remarks:'changed'},inventoryNow),{code:'REQUEST_CONFLICT'});
 let detail=await count(first.id,0);assert.equal(detail.lines[0].systemQty,20);assert.equal(detail.lines[0].actualQty,0);assert.equal(detail.lines[0].adjustmentQty,-20);assert.equal(detail.lines[0].subtotal,'0.00');assert.deepEqual(await item(),{stock:20,status_so:1});
 detail=await count(first.id,17);assert.equal(detail.lines[0].systemQty,20);assert.equal(detail.lines[0].subtotal,'68000.00');
 detail=await management().approve(admin,first.id,inventoryNow);assert.equal(detail.document.status,1);assert.deepEqual(await item(),{stock:17,status_so:0});assert.deepEqual(await audits(),[{qty:-3,note:'Penyesuaian',company_id:1,item_id:11}]);
 await management().approve(admin,first.id,inventoryNow);assert.equal((await audits()).length,1);await assert.rejects(count(first.id,18),{code:'DOCUMENT_IMMUTABLE'});await assert.rejects(management().cancel(ctx,first.id,inventoryNow),{code:'DOCUMENT_IMMUTABLE'});
});
check('competing documents, foreign IDs, immutable legacy and revoked permission cannot mutate',async()=>{
 const first=await create();await count(first.id);const second=await create();await assert.rejects(count(second.id),{code:'STOCK_LOCKED'});
 await assert.rejects(management().count(ctx,{id:second.id,itemId:12,actualQty:5,note:'',mode:'set'},inventoryNow));
 await assert.rejects(management().detail({...ctx,companyId:2,userId:2},first.id),{code:'NOT_FOUND'});
 await db.$executeRaw`UPDATE db_inventory_so SET doc_no='LEGACY-SO' WHERE id=${second.id}`;await assert.rejects(management().approve(admin,second.id,inventoryNow),{code:'DOCUMENT_IMMUTABLE'});
 await db.$executeRaw`DELETE FROM db_permissions WHERE role_id=2 AND permissions='inventory_so'`;await assert.rejects(management().approve(admin,first.id,inventoryNow),{code:'FORBIDDEN'});assert.deepEqual(await item(),{stock:20,status_so:1});assert.equal((await audits()).length,0);
});
check('stock drift rejects whole approval and cancellation releases lock without replacing stock',async()=>{
 const document=await create();await count(document.id);await db.$executeRaw`UPDATE db_items SET stock=19 WHERE id=11`;
 await assert.rejects(management().approve(admin,document.id,inventoryNow),{code:'STOCK_CHANGED'});assert.deepEqual(await item(),{stock:19,status_so:1});assert.equal((await audits()).length,0);
 await management().cancel(ctx,document.id,inventoryNow);assert.deepEqual(await item(),{stock:19,status_so:0});assert.equal((await audits()).length,0);await management().cancel(ctx,document.id,inventoryNow);await assert.rejects(management().detail(ctx,document.id),{code:'NOT_FOUND'});
});
check('global warehouses authorize administrators and serialize duplicate names across branches',async()=>{
 await assert.rejects(management().warehouses(ctx),{code:'FORBIDDEN'});
 const input={name:'Synthetic Main',mobile:'0123',email:'warehouse@example.test',status:1};
 const settled=await Promise.allSettled([management().saveWarehouse(admin,input),management().saveWarehouse({...admin,companyId:2},input)]);assert.equal(settled.filter(value=>value.status==='fulfilled').length,1);assert.equal(settled.find(value=>value.status==='rejected').reason.code,'NAME_EXISTS');
 const warehouse=(await management().warehouses(admin))[0];assert.equal((await management().saveWarehouse(admin,{...input,id:warehouse.id,status:0})).status,0);assert.equal((await management().saveWarehouse(admin,{...input,id:warehouse.id,status:1})).status,1);
 await db.$executeRaw`DELETE FROM db_permissions WHERE role_id=2 AND permissions='inventory_view'`;await assert.rejects(management().saveWarehouse(admin,{...input,name:'Revoked'}),{code:'FORBIDDEN'});
});
check('20 simultaneous approvals append once and two competing drafts acquire only one product',async()=>{
 const first=await create();const second=await create();const attempts=await Promise.allSettled([count(first.id,18),count(second.id,19)]);assert.equal(attempts.filter(value=>value.status==='fulfilled').length,1);assert.equal(attempts.find(value=>value.status==='rejected').reason.code,'STOCK_LOCKED');
 const id=attempts[0].status==='fulfilled'?first.id:second.id;await Promise.all(Array.from({length:20},()=>management().approve(admin,id,inventoryNow)));assert.equal((await audits()).length,1);assert.equal((await item()).status_so,0);
});
check('count, approval and cancel failures at every write roll back all state',async()=>{
 for(const operation of ['count','approve','cancel']){
  const writes=operation==='count'?2:3;
  for(let at=1;at<=writes+1;at++){
   await resetInventoryFixture(db);const document=await create();if(operation!=='count')await count(document.id,17);
   const beforeItem=await item();const beforeDetail=await management().detail(ctx,document.id);let counter=0;
   const writer={$transaction:(fn,options)=>db.$transaction(async tx=>{
    const injected=new Proxy(tx,{get(object,key){if(key==='$executeRaw')return async(...args)=>{if(++counter===at)throw Error('injected inventory failure');return object.$executeRaw(...args);};const value=object[key];return typeof value==='function'?value.bind(object):value;}});
    const result=await fn(injected);if(at===writes+1)throw Error('injected inventory failure before commit');return result;
   },options)};
   const usecase=new InventoryManagement(repository(writer));
   const call=operation==='count'?usecase.count(ctx,{id:document.id,itemId:11,actualQty:17,note:''},inventoryNow):usecase[operation](operation==='approve'?admin:ctx,document.id,inventoryNow);
   await assert.rejects(call,/injected inventory failure/);assert.deepEqual(await item(),beforeItem);assert.deepEqual(await management().detail(ctx,document.id),beforeDetail);assert.equal((await audits()).length,0);
  }
 }
});
check('POS and stock opname share mutex: checkout cannot sell a counted item',async()=>{
 const {PrismaPosRepository}=await import('../src/infrastructure/repositories/prisma-pos.repository.ts');
 const document=await create();await count(document.id,20);
 const checkout=parseCheckout({items:[{itemId:11,quantity:1}],paymentType:'Cash',paidAmount:'10000',idempotencyKey:randomUUID()});
 await assert.rejects(new PrismaPosRepository(db,db).checkout(ctx,checkout,inventoryNow),{code:'STOCK_OPNAME'});
 await management().approve(admin,document.id,inventoryNow);await new PrismaPosRepository(db,db).checkout(ctx,checkout,inventoryNow);assert.equal((await item()).stock,19);
});
check('bounded search includes zero stock and excludes unsupported items, detail duplicate corruption rejects',async()=>{
 await db.$executeRaw`UPDATE db_items SET stock=0 WHERE id=11`;assert.equal((await management().items(ctx,'ITEM1'))[0].stock,0);
 await db.$executeRaw`UPDATE db_items SET custom_barcode='SALDOPPOB' WHERE id=11`;assert.deepEqual(await management().items(ctx,''),[]);
 await db.$executeRaw`UPDATE db_items SET custom_barcode='ITEM1' WHERE id=11`;const document=await create();await count(document.id,0);
 await insertInventoryFixture(db,'db_inventory_so_dtl',{so_id:document.id,item_id:11,barcode:'ITEM1',nama_barang:'Duplicate',qty_system:0,qty_actual:0,qty_adjust:0,purchase_price:4000,sub_total:0,note:'',status:1,konsinyasi:0,item_type:'Produk Jadi'});
 await assert.rejects(management().approve(admin,document.id,inventoryNow),{code:'INVALID_INPUT'});assert.equal((await audits()).length,0);
});

check('high DOUBLE valuations reject lossy cents before locking and permit exact stored values',async()=>{
 const document=await create();await db.$executeRaw`UPDATE db_items SET stock=0,purchase_price=40000.01 WHERE id=11`;
 await assert.rejects(count(document.id,2147483604),{code:'INVALID_INPUT'});
 assert.deepEqual(await item(),{stock:0,status_so:0});assert.equal((await management().detail(ctx,document.id)).lines.length,0);
 await db.$executeRaw`UPDATE db_items SET purchase_price=40000.00 WHERE id=11`;
 const detail=await count(document.id,2147483604);assert.equal(detail.lines[0].subtotal,'85899344160000.00');
 const stored=await management().detail(ctx,document.id);assert.equal(stored.lines[0].subtotal,detail.lines[0].subtotal);
 await management().approve(admin,document.id,inventoryNow);assert.equal((await item()).stock,2147483604);assert.equal((await audits())[0].qty,2147483604);
});

const seedItems=async(n,start=100)=>{for(let from=0;from<n;from+=50)await Promise.all(Array.from({length:Math.min(50,n-from)},(_,k)=>{const i=start+from+k;return insertInventoryFixture(db,'db_items',{id:i,company_id:1,item_name:`BULK ${i}`,item_code:`BULK-${i}`,custom_barcode:`BULK${i}`,custom_barcode_pack:`BULKP${i}`,sales_price:10000,purchase_price:4000,discount:0,stock:20+(i%7),type:'Produk Jadi',status:1,status_so:0});}));};
const sheet=(n,qty=(i)=>i%5,start=100,note='')=>Array.from({length:n},(_,k)=>({line:k+1,barcode:`BULK${start+k}`,actualQty:qty(start+k),note}));
const lockedCount=async()=>Number((await db.$queryRaw`SELECT COUNT(*) AS n FROM db_items WHERE status_so=1`)[0].n);
const lineCount=async(id)=>Number((await db.$queryRaw`SELECT COUNT(*) AS n FROM db_inventory_so_dtl WHERE so_id=${id}`)[0].n);
check('supervisor approves another user draft with a durable trace; a peer cashier cannot, and peers can edit but cannot cancel',async()=>{
 const doc=await create();await count(doc.id,17);
 await insertInventoryFixture(db,'db_users',{id:5,username:'synthetic5',fullname:'Synthetic 5',role_id:4,company_id:1,status:1});
 const peer={companyId:1,userId:5,canSwitchBranch:false},boss={...admin,canSupervise:true};
 await assert.rejects(management().approve(peer,doc.id,inventoryNow),{code:'FORBIDDEN'});
 await assert.rejects(management().approve({...peer,canSupervise:true},doc.id,inventoryNow),{code:'FORBIDDEN'});
 await management().count(peer,{id:doc.id,itemId:11,actualQty:17,note:'peer',mode:'set'},inventoryNow);
 await assert.rejects(management().cancel({...peer,canSupervise:true},doc.id,inventoryNow),{code:'FORBIDDEN'});
 await assert.rejects(management().approve({...boss,companyId:2},doc.id,inventoryNow),{code:'NOT_FOUND'});
 await assert.rejects(management().approve({...admin,canSupervise:false},doc.id,inventoryNow),{code:'FORBIDDEN'});
 assert.deepEqual(await item(),{stock:20,status_so:1});assert.equal((await audits()).length,0);
 const approved=await management().approve(boss,doc.id,inventoryNow);
 assert.equal(approved.document.status,1);assert.match(approved.document.remarks,/\[Disetujui oleh syntheticadmin \(supervisor\) pada /);
 assert.deepEqual(await item(),{stock:17,status_so:0});assert.equal((await audits()).length,1);
 const replay=await management().approve(boss,doc.id,inventoryNow);assert.equal(replay.document.remarks,approved.document.remarks);assert.equal((await audits()).length,1);
 const own=await create();await count(own.id,15);await assert.rejects(management().approve(ctx,own.id,inventoryNow),{code:'FORBIDDEN'});
});
check('add mode accumulates scans like the legacy scanner while set mode replaces and overflow is rejected unchanged',async()=>{
 const doc=await create();
 assert.equal((await count(doc.id,5,'add')).lines[0].actualQty,5);
 let line=(await count(doc.id,4,'add')).lines[0];assert.deepEqual([line.actualQty,line.adjustmentQty,line.subtotal],[9,-11,'36000.00']);
 line=(await count(doc.id,2,'set')).lines[0];assert.deepEqual([line.actualQty,line.adjustmentQty],[2,-18]);
 await count(doc.id,2147483647,'set');await assert.rejects(count(doc.id,1,'add'),{code:'INVALID_INPUT'});
 assert.equal((await management().detail(ctx,doc.id)).lines[0].actualQty,2147483647);
});
check('import validates the whole sheet first, writes nothing on problems, then applies atomically and updates on re-import',async()=>{
 await seedItems(30);const doc=await create(),other=await create();
 await management().count(ctx,{id:other.id,itemId:129,actualQty:1,note:'',mode:'set'},inventoryNow);
 const rows=[...sheet(28),{line:29,barcode:'NOPE',actualQty:1,note:''},{line:30,barcode:'bulk100',actualQty:3,note:''},{line:31,barcode:'ITEM2',actualQty:3,note:''},{line:32,barcode:'BULK129',actualQty:3,note:''}];
 const dry=await management().importCounts(ctx,{id:doc.id,dryRun:true,rows},inventoryNow);
 assert.deepEqual(dry.issues,[{line:29,barcode:'NOPE',reason:'UNKNOWN_BARCODE'},{line:30,barcode:'bulk100',reason:'DUPLICATE_BARCODE'},{line:31,barcode:'ITEM2',reason:'UNKNOWN_BARCODE'},{line:32,barcode:'BULK129',reason:'STOCK_LOCKED'}]);
 assert.equal(dry.accepted,28);assert.equal(dry.detail,undefined);
 const refused=await management().importCounts(ctx,{id:doc.id,dryRun:false,rows},inventoryNow);assert.equal(refused.issues.length,4);assert.equal(refused.detail,undefined);
 assert.equal(await lineCount(doc.id),0);assert.equal(await lockedCount(),1);
 const clean=sheet(28);
 const dryClean=await management().importCounts(ctx,{id:doc.id,dryRun:true,rows:clean},inventoryNow);assert.deepEqual([dryClean.accepted,dryClean.issues.length],[28,0]);assert.equal(await lockedCount(),1);
 const done=await management().importCounts(ctx,{id:doc.id,dryRun:false,rows:clean},inventoryNow);
 assert.equal(done.detail.lines.length,28);assert.equal(await lockedCount(),29);
 const l=done.detail.lines.find(x=>x.barcode==='BULK103');assert.deepEqual([l.systemQty,l.actualQty,l.adjustmentQty,l.subtotal],[25,3,-22,'12000.00']);
 const again=await management().importCounts(ctx,{id:doc.id,dryRun:false,rows:[{line:1,barcode:'BULK103',actualQty:9,note:'recount'},{line:2,barcode:'BULK104',actualQty:6,note:''}]},inventoryNow);
 assert.equal(again.detail.lines.length,28);const r=again.detail.lines.find(x=>x.barcode==='BULK103');assert.deepEqual([r.actualQty,r.adjustmentQty,r.subtotal,r.note],[9,-16,'36000.00','recount']);
 assert.equal(again.detail.lines.find(x=>x.barcode==='BULK104').actualQty,6);assert.equal(again.detail.lines.find(x=>x.barcode==='BULK105').actualQty,0);
 const approved=await management().approve(admin,doc.id,inventoryNow);assert.equal(approved.document.status,1);
 assert.equal((await audits()).length,28);assert.deepEqual((await db.$queryRaw`SELECT stock FROM db_items WHERE id=103`)[0],{stock:9});
 await assert.rejects(management().importCounts(ctx,{id:doc.id,dryRun:false,rows:clean},inventoryNow),{code:'DOCUMENT_IMMUTABLE'});
 await management().importCounts(admin,{id:other.id,dryRun:false,rows:[{line:1,barcode:'BULK101',actualQty:1,note:''}]},inventoryNow);assert.equal(await lineCount(other.id),1);
});
check('a 1,700-line whole-store document imports, counts, approves and cancels in bounded batches',async()=>{
 await seedItems(1700);const approve=await create(),discard=await create();
 const started=Date.now();const rows=sheet(1700,(i)=>(i%9)+1);
 const imported=await management().importCounts(ctx,{id:approve.id,dryRun:false,rows},inventoryNow);assert.equal(imported.detail.lines.length,1700);assert.equal(await lockedCount(),1700);
 const one=await management().count(ctx,{id:approve.id,itemId:1799,actualQty:50,note:'last',mode:'add'},inventoryNow);assert.equal(one.lines.length,1700);assert.equal(one.lines.find(x=>x.itemId===1799).actualQty,50+((1799%9)+1));
 await assert.rejects(management().importCounts(ctx,{id:discard.id,dryRun:true,rows:sheet(3)},inventoryNow).then(r=>{assert.equal(r.issues.length,3);assert.ok(r.issues.every(i=>i.reason==='STOCK_LOCKED'));throw Object.assign(new Error('x'),{code:'EXPECTED'});}),{code:'EXPECTED'});
 const approved=await management().approve(admin,approve.id,inventoryNow);assert.equal(approved.document.status,1);
 assert.equal((await audits()).length,1700);assert.equal(await lockedCount(),0);
 assert.deepEqual((await db.$queryRaw`SELECT stock FROM db_items WHERE id=1799`)[0],{stock:50+((1799%9)+1)});assert.deepEqual((await db.$queryRaw`SELECT stock FROM db_items WHERE id=100`)[0],{stock:(100%9)+1});
 await management().importCounts(ctx,{id:discard.id,dryRun:false,rows:sheet(1700,(i)=>(i%9)+1)},inventoryNow);assert.equal(await lockedCount(),1700);
 await management().cancel(ctx,discard.id,inventoryNow);assert.equal(await lockedCount(),0);assert.equal(await lineCount(discard.id),0);assert.equal((await audits()).length,1700);
 assert.ok(Date.now()-started<30000,'bounded batches finish quickly');
});
check('a forced approval applies the variance to the current stock, so goods received after the count survive',async()=>{
 const document=await create();await count(document.id);
 // Another application receives 5 pieces and clears status_so, which leaves the draft unapprovable by the normal path.
 await db.$executeRaw`UPDATE db_items SET stock=25,status_so=0 WHERE id=11`;
 await assert.rejects(management().approve(admin,document.id,inventoryNow),{code:'STOCK_LOCKED'});
 assert.deepEqual(await item(),{stock:25,status_so:0});assert.equal((await audits()).length,0);
 await assert.rejects(management().approve({...admin,canSupervise:false},document.id,inventoryNow,true),{code:'FORBIDDEN'});
 await assert.rejects(management().approve(admin,document.id,inventoryNow,'yes'),{code:'INVALID_INPUT'});
 const approved=await management().approve(admin,document.id,inventoryNow,true);
 assert.equal(approved.document.status,1);assert.deepEqual(await item(),{stock:22,status_so:0});
 assert.deepEqual(await audits(),[{qty:-3,note:'Penyesuaian',company_id:1,item_id:11}]);
 assert.match(approved.document.remarks,/\[Persetujuan paksa oleh syntheticadmin pada .*: 1 produk .* selisih diterapkan ke stok saat itu\]/);
 await management().approve(admin,document.id,inventoryNow,true);assert.deepEqual(await item(),{stock:22,status_so:0});assert.equal((await audits()).length,1);
});
check('a forced approval does not double a surplus that later receipts explain',async()=>{
 const document=await create();await count(document.id,23);
 await db.$executeRaw`UPDATE db_items SET stock=25,status_so=0 WHERE id=11`;
 await management().approve(admin,document.id,inventoryNow,true);
 assert.deepEqual(await item(),{stock:25,status_so:0});assert.equal((await audits())[0].qty,0);
});
check('a forced approval accepts an unlocked product whose stock does not change, and still refuses inactive products',async()=>{
 const document=await create();await count(document.id,20);
 await db.$executeRaw`UPDATE db_items SET status_so=0 WHERE id=11`;
 const approved=await management().approve(admin,document.id,inventoryNow,true);
 assert.equal(approved.document.status,1);assert.deepEqual(await item(),{stock:20,status_so:0});
 assert.deepEqual(await audits(),[{qty:0,note:'Penyesuaian',company_id:1,item_id:11}]);
 const second=await create();await count(second.id,12);
 await db.$executeRaw`UPDATE db_items SET status=0,status_so=0 WHERE id=11`;
 await assert.rejects(management().approve(admin,second.id,inventoryNow,true),{code:'NOT_FOUND'});
 assert.equal((await audits()).length,1);
});
check('a forced approval still refuses a product held by a competing draft',async()=>{
 const first=await create();await count(first.id);const second=await create();
 // The competing line is inserted directly: the count path itself refuses to hand the same product to a second draft.
 await insertInventoryFixture(db,'db_inventory_so_dtl',{so_id:second.id,item_id:11,barcode:'ITEM1',nama_barang:'SYNTHETIC ITEM 1',qty_system:20,qty_actual:5,qty_adjust:-15,purchase_price:4000,sub_total:20000,status:1,item_type:'Produk Jadi'});
 await db.$executeRaw`UPDATE db_items SET status_so=0 WHERE id=11`;
 await assert.rejects(management().approve(admin,first.id,inventoryNow,true),{code:'STOCK_LOCKED'});
 assert.equal((await audits()).length,0);
});
