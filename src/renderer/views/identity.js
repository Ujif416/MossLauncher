import { el, asset } from '../ui-utils.js';
import { appState } from '../app-state.js';
import { accountHead } from '../account-head.js';
import { button } from '../ui/components.js';
import { profileClock } from '../ui/playtime.js';

const specimens = [
  ['frost','Иней орбиты','Ледяной'],['ember','Ядро вспышки','Магматический'],
  ['astral','Эфирная грань','Астральный'],['void','Зрачок бездны','Пустотный'],
  ['ancient','Шестерня Зенита','Древний']
];
const badges = {
  first:['frost_seal','Первый сигнал','Получите первый образец у ядра метеорита.'],
  pulse:['lens','В такт звезде','Используйте атлас на ядре в момент вспышки.'],
  mage:['focus','Читающий звёзды','Завершите исследование звёздным визиром.'],
  tech:['gauge','Точная настройка','Завершите калибровку спектрометра.'],
  atlas:['atlas','Звёздный картограф','Откройте все пять спектров в одном игровом атласе.']
};
const themes=['Туманный лес','Рассвет','Звёздная ночь'];
const visibility=['Только я','Друзья','Все'];
const scopes=['private','friends','public'];
const pages=['Обзор','Достижения','Хроника','Настройки'];
const box=(cls,...kids)=>el('div',{className:'roots-'+cls},...kids);
const txt=(tag,str)=>el(tag,{},str);
const art=(id,alt='')=>el('img',{src:asset('identity',id+'.png'),alt,draggable:'false',className:'roots-icon'});
const act=(label,fn,variant='secondary')=>button(label,{variant,onClick:fn});
const date=ts=>new Date(ts).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
const memberKey=a=>a.type+':'+a.uuid;
const sub=str=>txt('small',str);
const copy=str=>txt('p',str);

export function identityView(container){
  const root=box('page');
  const clock=profileClock();
  container.append(root);
  let page=0, guest=false, model, stopped=false, busy=false, sample=-1, request=0, dirty=false;
  const account=()=>appState.state.accounts.find(a=>a.uuid===appState.state.selectedAccount);
  const linked=p=>appState.state.accounts.filter(a=>p.members.includes(memberKey(a)));
  const primary=p=>linked(p).find(a=>memberKey(a)===(p.primary||p.members[0]))||linked(p)[0]||account();
  const accountsButton=()=>act('Аккаунты',()=>appState.navigateTo('accounts'));
  const serverButton=()=>act('К серверам',()=>appState.navigateTo('servers'));
  const go=i=>{ page=i;sample=-1;dirty=false;render();container.scrollTop=0; };
  async function load(){
    const id=++request;
    try{
      const data=await window.moss.identity.read();
      if(stopped||id!==request)return;
      model=data;
      if(!dirty)render();
    }catch(e){
      if(!stopped)root.replaceChildren(txt('h2','Не удалось загрузить профиль'),copy(e.message),act('Повторить',load));
    }
  }
  async function change(type,values={}){
    if(busy)return;
    busy=true;
    try{
      const current=model.account;
      const data=await window.moss.identity.update({account:model.account,type,...values});
      if(stopped||current!==memberKey(account()||{}))return;
      ++request;
      model=data;
      if(type==='pin')render();else go(0);
    }catch(e){appState.toast(e.message,'error','Moss Identity');}
    finally{busy=false;}
  }
  function cover(a,p,hide=false){
    const head=accountHead(a);
    if(!hide&&a&&a.type==='offline'&&!a.offlineSkin?.head)head.src=asset('identity','sprout.svg');
    const hero=box('hero',box('avatar',head),
      box('intro',sub(hide?'MOSS IDENTITY':p?'Корни   ·   '+Object.keys(p.samples).length+' из 5 звёзд':'MOSS IDENTITY   /   КОРНИ'),txt('h1',p?.name||a?.username||'Ваш профиль'),
        copy(hide?'Закрытый профиль':p?.bio||(!p?'Соберите историю своих приключений в одном месте.':'Начало пути · '+date(p.created)))));
    hero.dataset.theme=hide?0:p?.theme||0;
    if(!hide){
      const stars=el('div',{className:'roots-stars','aria-hidden':'true'});
      const pts=[[3,64],[25,32],[50,52],[72,15],[96,39]];
      pts.forEach(([x,y],i)=>{
        if(i){
          const dx=x-pts[i-1][0],dy=(y-pts[i-1][1])*.44;
          stars.append(el('i',{style:{left:pts[i-1][0]+'%',top:pts[i-1][1]+'%',width:Math.hypot(dx,dy)+'%',transform:'rotate('+Math.atan2(dy,dx)+'rad)'}}));
        }
        stars.append(el('b',{className:p&&!p.samples[i]?'dim':'',style:{left:x+'%',top:y+'%'}},'✦'));
      });
      hero.append(stars);
    }
    return hero;
  }
  function welcome(a){
    const form=el('form',{className:'roots-card roots-start',onSubmit:e=>{
      e.preventDefault();change('create',{name:input.value});
    }});
    const input=el('input',{value:a.username,maxlength:24,required:true,'aria-label':'Имя профиля'});
    form.append(sub('Первый шаг'),txt('h2','Создайте профиль Moss'),copy('Персонаж '+a.username+' станет первым в профиле. Достижения и настройки хранятся на этом компьютере.'),
      box('actions',input,button('Создать профиль',{type:'submit',variant:'primary'})));
    if(model.available.length){
      form.append(copy('Или добавьте этого персонажа в свой локальный профиль. Его история станет доступна при выборе этого аккаунта.'));
      for(const q of model.available)form.append(act('Привязать к «'+q.name+'» · '+q.id.slice(0,6),()=>change('join',{id:q.id})));
    }
    return form;
  }
  function showcase(p){
    return box('card',box('between',txt('h2','Витрина'),!guest&&act('Изменить',()=>go(1),'ghost')),
      box('pins',Array.from({length:3},(_,i)=>{
        const id=p.pins[i], b=badges[id];
        return b?box('pin',art(b[0]),txt('strong',b[1])):!guest&&el('button',{className:'roots-slot',onClick:()=>go(1),'aria-label':'Выбрать значок '+(i+1)},'＋');
      })),!guest&&!p.pins.length&&copy('Здесь можно показать три любимых значка.'));
  }
  function album(p){
    const count=Object.keys(p.samples).length;
    const c=box('card roots-album',box('between',sub('Arcanum & Machina'),txt('strong',count+' / 5')),
      txt('h2','Эхо погибших звёзд'),box('track',el('i',{style:{width:20*count+'%'}})),
      box('samples',specimens.map(([k,n],i)=>el('button',{className:'roots-gem'+(sample===i?' picked':'')+(p.samples[i]?'':' locked'),title:n,
        'aria-label':n+(p.samples[i]?' · получено':' · не открыто'),onClick:()=>{sample=i;c.replaceWith(album(p));}},art(k+'_sample')))));
    if(sample>=0){
      const [,name,meteor]=specimens[sample];
      c.append(txt('h3',name),copy(p.samples[sample]?'Отмечено в профиле · '+date(p.samples[sample]):meteor+' метеорит. Подойдите к ядру после падения и нажмите ПКМ пустой рукой.'));
    }else c.append(copy(count===5?'Коллекция собрана. Все пять спектров открыты.':'Выберите кристалл, чтобы узнать, где его найти.'));
    return c;
  }
  function timeline(p,limit){
    const events=p.events.slice().reverse().slice(0,limit);
    const messages={created:'Создан профиль «Корни»',joined:'Добавлен персонаж',left:'Персонаж отвязан'};
    return box('card',box('between',txt('h2','Хроника'),limit&&act('Все записи',()=>go(2),'ghost')),
      events.map(e=>box('line',art(e.type==='sample'?specimens[e.id][0]+'_sample':e.type==='badge'?badges[e.id][0]:'imprint'),
        box('details',txt('strong',messages[e.type]||(e.type==='sample'?'Открыто · '+specimens[e.id][1]:badges[e.id][1])),copy(date(e.at))))));
  }
  function rewards(p){
    return box('card',box('between',txt('h2','Достижения'),sub(Object.keys(p.earned).length+' из 5')),
      Object.entries(badges).map(([id,[k,title,hint]])=>box('line',box(p.earned[id]?'medal':'medal locked',art(k)),
        box('details',txt('h3',title),copy(hint),p.earned[id]&&sub('В профиле с '+date(p.earned[id]))),
        p.earned[id]?act(p.pins.includes(id)?'Снять':'На витрину',()=>change('pin',{id}),p.pins.includes(id)?'secondary':'primary'):sub(['pulse','mage','tech'].includes(id)?'С Echoes 0.3.3':'Закрыто'))),
      copy('Запускайте Arcanum через «Серверы». Профиль запишет новые находки из чата игры. Для трёх отмеченных значков понадобится Echoes 0.3.3 на сервере и у игрока.'));
  }
  function edit(p){
    let theme=p.theme;
    const name=el('input',{value:p.name,maxlength:24,required:true});
    const bio=el('textarea',{maxlength:120,rows:3,placeholder:'Что вы любите строить или исследовать?'},p.bio);
    const select=el('select',{},visibility.map((v,i)=>el('option',{value:scopes[i],selected:p.visibility===scopes[i]},v)));
    const show=el('input',{type:'checkbox',checked:p.showBadges});
    const main=el('select',{},linked(p).map(a=>el('option',{value:memberKey(a),selected:a===primary(p)},a.username+(a.type==='offline'?' · Офлайн':' · Microsoft'))));
    main.addEventListener('change',()=>{
      const selected=linked(p).find(a=>memberKey(a)===main.value);
      if(selected)root.querySelector('.roots-avatar').replaceWith(cover(selected,p).querySelector('.roots-avatar'));
    });
    const swatches=box('swatches',themes.map((title,i)=>el('button',{type:'button',dataset:{theme:i},'aria-pressed':String(i===theme),onClick:()=>{
      theme=i;dirty=true;root.querySelector('.roots-hero').dataset.theme=i;
      [...swatches.children].forEach((el,j)=>el.setAttribute('aria-pressed',String(j===i)));
    }},title)));
    return el('form',{className:'roots-card roots-form',onInput:()=>{dirty=true;},onSubmit:e=>{
      e.preventDefault();change('edit',{name:name.value,bio:bio.value,theme,primary:main.value,visibility:select.value,showBadges:show.checked});
    }},txt('h2','Оформление'),el('label',{},'Имя в Moss',name),el('label',{},'О себе',bio),sub('Обложка'),swatches,
    linked(p).length>1&&el('label',{},'Персонаж на аватаре',main),
    txt('h2','Приватность'),copy('Это предпросмотр будущей карточки. Сейчас ничего не публикуется. Настройки не ограничивают доступ к файлам на этом ПК.'),
    el('label',{},'Кому показывать профиль',select),el('label',{},show,' Показывать витрину'),
    box('actions',button('Сохранить',{type:'submit',variant:'primary'}),act('Отмена',()=>go(0))));
  }
  function people(p){
    return box('card',box('between',txt('h2','Персонажи'),accountsButton()),
      linked(p).map(a=>box('line',accountHead(a),
        box('details',txt('strong',a.username),copy(a.type==='microsoft'?'Microsoft':'Локальный аккаунт')),memberKey(a)===model.account&&sub('Выбран'))),
      copy('Для привязки другого персонажа выберите его в «Аккаунтах» и вернитесь в профиль.'),
      linked(p).length>1&&act('Отвязать выбранного',()=>change('unlink')));
  }
  function render(){
    clock.stop();
    const p=model.profile,a=account();
    const hide=guest&&p?.visibility!=='public';
    const header=box('between',txt('h2','Профиль Moss'),p&&act(guest?'Вернуться к себе':'Глазами гостя',()=>{guest=!guest;go(0);},'ghost'));
    if(!a||memberKey(a)!==model.account){
      root.replaceChildren(cover(null,null),box('card',txt('h2','Выберите персонажа'),copy('Добавьте аккаунт Minecraft или выберите существующий.'),accountsButton()));return;
    }
    if(!p){clock.start();root.replaceChildren(header,cover(a,null),clock.node,box('grid',welcome(a),album({samples:{}})));return;}
    root.replaceChildren(header,cover(hide?null:primary(p),p,hide));
    if(guest){
      root.append(!hide&&p.showBadges&&p.pins.length?showcase(p):box('card',copy(hide?'Посетителям доступно только имя.':'Нет опубликованных значков.')));return;
    }
    root.append(box('tabs',pages.map((t,i)=>el('button',{className:page===i?'current':'',onClick:()=>go(i)},t))));
    if(page===0){clock.start();root.append(clock.node);}
    if(page===0) root.append(box('grid',box('column',album(p),timeline(p,3)),box('column',showcase(p),box('card',sub('Мои миры'),txt('h2','Серверы Moss'),
      box('line',art('focus'),box('details',txt('strong','Arcanum & Machina'),copy(Object.keys(p.earned).length+' из 5 достижений'))),
      box('line',art('ancient_sample'),box('details',txt('strong','Create Skybound'),copy('Достижения в разработке'))),serverButton()))));
    if(page===1) root.append(rewards(p));
    if(page===2) root.append(timeline(p));
    if(page===3) root.append(box('grid',edit(p),people(p)));
    root.append(copy('Локальный профиль · Moss ID '+p.id.slice(0,8)+' · Прогресс хранится на этом ПК'));
  }
  let selected=appState.state.selectedAccount;
  const off=appState.subscribe(s=>{if(selected!==s.selectedAccount){selected=s.selectedAccount;guest=dirty=false;sample=-1;page=0;load();}});
  const stop=window.moss.identity.onChange(id=>{if(model?.profile?.id===id)load();});
  load();
  return {unmount(){stopped=true;off();stop();clock.stop();}};
}
