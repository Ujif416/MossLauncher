'use strict';
const fs = require('fs');
const {randomUUID} = require('crypto');
const {writeJson} = require('./storage');

const badges = ['first','pulse','mage','tech','atlas'];
const key = a => a && a.uuid ? a.type + ':' + a.uuid : null;
const clean = (s,n) => typeof s === 'string' ? Array.from(s.replace(/[\x00-\x1f]/g,' ').trim()).slice(0,n).join('') : '';

function createIdentity(file, notify = () => {}) {
  function load() {
    if (!fs.existsSync(file)) return {version:1, profiles:[]};
    const db = JSON.parse(fs.readFileSync(file,'utf8'));
    if (db.version !== 1 || !Array.isArray(db.profiles)) throw Error('Неизвестный формат профилей Moss');
    return db;
  }
  function lookup(db, account) {
    return db.profiles.find(p => p.members.includes(key(account)));
  }
  function view(account) {
    const db=load(), p=lookup(db,account);
    return {profile:p || null, available:db.profiles.filter(q=>q!==p).map(({id,name})=>({id,name})), account:key(account)};
  }
  function update(account, action) {
    const owner=key(account);
    if (!owner || owner!==action.account) throw Error('Аккаунт изменился. Откройте профиль заново.');
    const db=load();
    let p=lookup(db,account);
    const now=Date.now();
    if (!p && action.type==='create') {
      p={id:randomUUID(), name:clean(action.name,24)||account.username, bio:'', members:[owner], primary:owner, theme:0,
        pins:[], visibility:'private', showBadges:true, earned:{}, samples:{}, created:now, events:[{type:'created',at:now}]};
      db.profiles.push(p);
    } else if (!p && action.type==='join') {
      p=db.profiles.find(q=>q.id===action.id);
      if(!p) throw Error('Профиль не найден');
      p.members.push(owner);
      p.events.push({type:'joined',at:now});
    } else if (p && action.type==='edit') {
      if(action.primary!==undefined){
        if(!p.members.includes(action.primary))throw Error('Сначала привяжите этого персонажа');
        p.primary=action.primary;
      }
      p.name=clean(action.name,24)||p.name;
      p.bio=clean(action.bio,120);
      if ([0,1,2].includes(action.theme)) p.theme=action.theme;
      if (['private','friends','public'].includes(action.visibility)) p.visibility=action.visibility;
      p.showBadges=action.showBadges===true;
    } else if (p && action.type==='unlink' && p.members.length>1) {
      p.members=p.members.filter(m=>m!==owner);
      if(!p.members.includes(p.primary))p.primary=p.members[0];
      p.events.push({type:'left',at:now});
    } else if (p && action.type==='pin' && badges.includes(action.id) && p.earned[action.id]) {
      if (p.pins.includes(action.id)) p.pins=p.pins.filter(x=>x!==action.id);
      else if (p.pins.length<3) p.pins.push(action.id);
      else throw Error('Снимите один из трёх значков с витрины');
    } else throw Error('Это действие недоступно');
    writeJson(file,db);
    return view(account);
  }
  function record(account,mask,award) {
    const db=load(), p=lookup(db,account);
    if(!p)return;
    const at=Date.now(), before=p.events.length;
    const earn=id=>{
      if(!p.earned[id]){p.earned[id]=at;p.events.push({type:'badge',id,at});}
    };
    for(let i=0;i<5;i++) if((mask & (1<<i)) && !p.samples[i]){
      p.samples[i]=at;
      p.events.push({type:'sample',id:i,at});
    }
    if(mask) earn('first');
    if(mask===31) earn('atlas');
    if(['pulse','mage','tech'].includes(award)) earn(award);
    if(before===p.events.length)return;
    writeJson(file,db);
    notify(p.id);
  }
  // Local journal only. Never use this for public ranks or rewards.
  function watch(server,account){
    if(server!=='arcanum-machina') return ()=>{};
    let pending=Buffer.alloc(0);
    const legacy=new TextDecoder('windows-1251');
    return chunk=>{
      const bytes=Buffer.concat([pending, Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)]);
      let start=0,end;
      while((end=bytes.indexOf(10,start))!==-1){
        const raw=bytes.subarray(start,end);
        start=end+1;
        if(!raw.includes('[MossRoots:1]')&&!raw.includes('[System] [CHAT]'))continue;
        const utf=raw.toString();
        const line=(utf.includes('\uFFFD')?legacy.decode(raw):utf).trimEnd();
        const m=line.match(/^\[MossRoots:1\] (\d{1,2}) (chart|pulse|mage|tech)$/);
        if(m && +m[1]<=31) {record(account,+m[1],m[2]);continue;}
        // Echoes 0.3.2 system chat fallback. Ignore ordinary player chat.
        const chat=line.match(/^(?:\[[^\]]+\] )*(?:\[[^\]]+\]: )?\[System\] \[CHAT\] (.*)$/);
        if(!chat)continue;
        const found=chat[1].match(/^(\S+)\s+•\s+(Спектры в атласе\s+[1-5]\s*\/\s*5|Spectra recorded\s+[1-5]\s*\/\s*5|Все спектры открыты\. Ваша награда — звёздный фонарь!|All spectra recorded\. You earned an orrery!)\s*$/);
        if(!found)continue;
        const i=['Ледяной','Магматический','Астральный','Пустотный','Древний','Frost','Ember','Astral','Void','Ancient'].indexOf(found[1]);
        if(i>=0)record(account,/^(Все |All )/.test(found[2])?31:1<<(i%5),'');
      }
      pending=Buffer.from(bytes.subarray(Math.max(start,bytes.length-2048)));
    };
  }
  return {view,update,watch};
}
module.exports={createIdentity};
