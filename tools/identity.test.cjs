const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),os=require('os'),path=require('path');
const {createIdentity}=require('../src/main/identity');
const a={uuid:'abc',type:'offline',username:'Oak'},b={...a,uuid:'def',username:'Fir'};
function setup(){
 const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'roots-')),'identity.json');
 const id=createIdentity(file);
 const edit=(type,extra={},user=a)=>id.update(user,{type,account:id.view(user).account,...extra});
 const profile=edit('create',{name:'Oak'}).profile;
 return {file,id,profile,edit,track:id.watch('arcanum-machina',a),read:()=>id.view(a).profile};
}
test('avatar uses only linked characters and falls back on unlink',()=>{
 const {id,profile,edit,read}=setup();
 const alt={...b,type:'microsoft',username:a.username};
 assert.throws(()=>edit('edit',{primary:id.view(alt).account}));
 edit('join',{id:profile.id},alt);
 edit('edit',{primary:id.view(alt).account});
 assert.equal(read().primary,'microsoft:def');
 edit('unlink',{},alt);
 assert.equal(read().primary,'offline:abc');
});
test('character selection, explicit linking and persistence',()=>{
 const {file,id,profile,edit,read}=setup();
 assert.equal(id.view(b).profile,null);
 assert.equal(profile.visibility,'private');
 assert.throws(()=>id.update(b,{account:id.view(a).account,type:'edit'}));
 assert.throws(()=>edit('unlink'));
 edit('join',{id:profile.id},b);
 edit('edit',{name:'Ivy',theme:2,visibility:'public',showBadges:true});
 assert.equal(createIdentity(file).view(b).profile.name,'Ivy');
 edit('unlink',{},b);
 assert.equal(id.view(b).profile,null);
 assert.equal(read().theme,2);
});
test('split messages, duplicates, five badges, three pins and removal',()=>{
 const {track,edit,read}=setup();
 assert.throws(()=>edit('pin',{id:'first'}));
 for(let i=0;i<2;i++){
   track('[MossR');track('oots:1] 31 chart\r\n[MossRoots:1] 31 pulse\n[MossRoots:1] 31 mage\n[MossRoots:1] 31 tech\n');
 }
 assert.equal(read().events.length,11);
 assert.equal(Object.keys(read().earned).length,5);
 for(const id of ['first','pulse','mage'])edit('pin',{id});
 assert.throws(()=>edit('pin',{id:'tech'}));
 edit('pin',{id:'first'});edit('pin',{id:'atlas'});
 assert.deepEqual(read().pins,['pulse','mage','atlas']);
});
test('ignore other servers, invalid flags and chat. Decode fragmented system messages',()=>{
 const {id,track,read}=setup();
 id.watch('create-skybound',a)('[MossRoots:1] 31 chart\n');
 const msg='Ледяной  •  Спектры в атласе  1 / 5\n';
 track('[CHAT] <player> [System] [CHAT] '+msg+'[MossRoots:1] 32 chart\n');
 assert.equal(read().events.length,1);
 for(const byte of Buffer.from('[10:02:43] [Render thread/INFO] [minecraft/ChatComponent]: [System] [CHAT] '+msg))track(Buffer.from([byte]));
 assert.ok(read().samples[0]);
 track('[System] [CHAT] Ember  •  Spectra recorded  2 / 5\n');
 assert.ok(read().samples[1]);
 track('[System] [CHAT] Древний  •  Все спектры открыты. Ваша награда — звёздный фонарь!\n');
 assert.equal(Object.keys(read().samples).length,5);
});
test('do not treat a collection across characters as one complete atlas',()=>{
 const {id,profile,edit,read,track}=setup();
 edit('join',{id:profile.id},b);
 track('[MossRoots:1] 15 chart\n');id.watch('arcanum-machina',b)('[MossRoots:1] 16 chart\n');
 assert.equal(Object.keys(read().samples).length,5);
 assert.equal(read().earned.atlas,undefined);
});
test('Windows Cyrillic system chat',()=>{
 const {track,read}=setup();
 const msg='[System] [CHAT] Астральный  •  Спектры в атласе  1 / 5\r\n';
 const bytes=Buffer.from([...msg].map(c=>c==='•'?0x95:c.charCodeAt(0)>=1040?c.charCodeAt(0)-1040+192:c.charCodeAt(0)));
 track(bytes);
 assert.ok(read().samples[2]);
});
