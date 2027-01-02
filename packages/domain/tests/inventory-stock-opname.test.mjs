import assert from 'node:assert/strict';
import test from 'node:test';
const d=await import('../src/inventory/stock-opname.ts').catch(()=>null);
const create={requestKey:'12345678-1234-4123-8123-123456789012',period:'2026-10',startDate:'2026-10-01',endDate:'2026-10-31',remarks:''};
test('inventory validates real dates, UUIDs and bounded metadata',()=>{
 assert.ok(d?.parseStockOpnameCreate,'inventory parsers exist');
 assert.deepEqual(d.parseStockOpnameCreate(create),create);
 for(const change of [{startDate:'2026-02-30'},{endDate:'2026-09-30'},{requestKey:'bad'},{period:''},{period:'a'.repeat(51)},{remarks:'a'.repeat(1001)}])assert.throws(()=>d.parseStockOpnameCreate({...create,...change}),{code:'INVALID_INPUT'});
});
test('physical zero and signed stock adjustments use exact money and INT bounds',()=>{
 assert.ok(d?.calculateStockCount,'inventory calculation exists');
 assert.deepEqual(d.calculateStockCount(5,0,'12.34'),{adjustmentQty:-5,subtotal:'0.00'});
 assert.deepEqual(d.calculateStockCount(-3,4,'0.10'),{adjustmentQty:7,subtotal:'0.40'});
 for(const [s,a,p]of [[-2147483648,0,'1.00'],[0,2147483648,'1.00'],[0,-1,'1.00'],[0,1.5,'1.00'],[0,NaN,'1.00'],[0,2147483647,'99999999999999.99'],[0,1,'-1.00']])assert.throws(()=>d.calculateStockCount(s,a,p),{code:'INVALID_INPUT'});
 assert.equal(d.parseStockOpnameCount({id:1,itemId:2,actualQty:0,note:'ok',companyId:999}).actualQty,0);
 for(const actualQty of [undefined,'0',-1,1.2,NaN,Infinity])assert.throws(()=>d.parseStockOpnameCount({id:1,itemId:2,actualQty,note:''}),{code:'INVALID_INPUT'});
});
test('global warehouse parser validates contacts and restricts status',()=>{
 assert.ok(d?.parseWarehouse,'warehouse parser exists');
 assert.deepEqual(d.parseWarehouse({name:' Main ',mobile:'',email:'',status:1}),{name:'Main',mobile:'',email:'',status:1});
 for(const change of [{name:''},{name:'a'.repeat(101)},{mobile:'1'.repeat(21)},{email:'bad'},{status:2},{id:0}])assert.throws(()=>d.parseWarehouse({name:'Main',mobile:'',email:'',status:1,...change}),{code:'INVALID_INPUT'});
});
test('physical valuation must survive legacy DOUBLE storage without changing cents',()=>{
 assert.throws(()=>d.calculateStockCount(0,2147483604,'40000.01'),{code:'INVALID_INPUT'});
 assert.deepEqual(d.calculateStockCount(0,2147483604,'40000.00'),{adjustmentQty:2147483604,subtotal:'85899344160000.00'});
});
test('supervisor rule covers legacy roles 1-3 only and count mode defaults to replacing the quantity',()=>{
 assert.deepEqual([0,1,2,3,4,5,2.5,NaN].map(d.canSuperviseInventory),[false,true,true,true,false,false,false,false]);
 assert.equal(d.parseStockOpnameCount({id:1,itemId:2,actualQty:3,note:''}).mode,'set');
 assert.equal(d.parseStockOpnameCount({id:1,itemId:2,actualQty:3,note:'',mode:'add'}).mode,'add');
 assert.throws(()=>d.parseStockOpnameCount({id:1,itemId:2,actualQty:3,note:'',mode:'sum'}),{code:'INVALID_INPUT'});
});
test('count sheets accept comma, semicolon and tab files with or without a header and report bad rows by line',()=>{
 for(const sep of [',',';','\t']){
  const r=d.parseCountCsv(`barcode${sep}qty${sep}note\r\nA1${sep}5${sep}rak 1\r\n\r\n"B,2"${sep}0\r\nC3${sep}x\r\n${sep}4\r\n`);
  assert.deepEqual(r.rows,[{line:2,barcode:'A1',actualQty:5,note:'rak 1'},{line:4,barcode:'B,2',actualQty:0,note:''}],sep);
  assert.deepEqual(r.issues,[{line:5,reason:'INVALID_QTY'},{line:6,reason:'MISSING_BARCODE'}],sep);
 }
 assert.deepEqual(d.parseCountCsv('﻿A1,7').rows,[{line:1,barcode:'A1',actualQty:7,note:''}]);
 assert.equal(d.parseCountCsv('A1,-3').issues[0].reason,'INVALID_QTY');
 const big=Array.from({length:5002},(_,i)=>`B${i},1`).join('\n');const r=d.parseCountCsv(big);assert.equal(r.rows.length,5000);assert.deepEqual(r.issues.map(i=>i.reason),['TOO_MANY_ROWS']);
});
test('import payloads are bounded and exports neutralise spreadsheet formulas',()=>{
 const ok={id:1,dryRun:true,rows:[{line:1,barcode:'A1',actualQty:2,note:''}]};assert.deepEqual(d.parseStockOpnameImport(ok),ok);
 for(const bad of [{...ok,rows:[]},{...ok,dryRun:'yes'},{...ok,rows:[{...ok.rows[0],actualQty:-1}]},{...ok,rows:Array.from({length:5001},()=>ok.rows[0])},{...ok,id:0}])assert.throws(()=>d.parseStockOpnameImport(bad),{code:'INVALID_INPUT'});
 assert.deepEqual(['=1+1','+SUM(A1)','-5','-1.5','@x','plain','a,b','say "hi"',12].map(d.csvCell),["'=1+1","'+SUM(A1)",'-5','-1.5',"'@x",'plain','"a,b"','"say ""hi"""','12']);
});
test('stock after a count equals the physical count, and keeps later receipts and sales when the stock moved',()=>{
 assert.equal(d.stockAfterCount(20,20,17),17);assert.equal(d.stockAfterCount(20,20,23),23);assert.equal(d.stockAfterCount(-2,-2,0),0);
 assert.equal(d.stockAfterCount(506,106,106),506);assert.equal(d.stockAfterCount(37,13,5),29);assert.equal(d.stockAfterCount(15,20,18),13);
 // A surplus explained by goods entered late is not added twice; only the unexplained part is.
 assert.equal(d.stockAfterCount(3,0,3),3);assert.equal(d.stockAfterCount(192,24,48),192);assert.equal(d.stockAfterCount(22,20,25),25);
 assert.equal(d.stockAfterCount(5,10,4),0);
 for(const bad of [[1.5,1,1],[1,1,-1],[2147483647,0,2147483648]])assert.throws(()=>d.stockAfterCount(...bad),{code:'INVALID_INPUT'});
});
