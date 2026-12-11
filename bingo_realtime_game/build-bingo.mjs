import {COLORS,MODES,DEFAULTS,makeGame,nextOwner,winningLines,conditionsOf,mapsFromCSV} from './build-bingo-core.mjs?v=room5';

const $=id=>document.getElementById(id);
const LOCAL_KEY='build-bingo-state-v1', MAP_KEY='build-bingo-maps-v2';
const SHEET='1jjguKLQE4dI76DBIbEw4ppxG26Ld8Eq7_cvbqFYU7Yo', GID='86312884';
const query=new URLSearchParams(location.search), popup=query.get('view')==='broadcast';
let game=null,activeTeam=Math.max(1,Number(readJSON('build-bingo-active-team-v1',1))||1),roomId='',remote=null,pending=false,online=false;
let unsubscribe=null,connectedUnsubscribe=null,presenceUnsubscribe=null,presenceRef=null,disconnectTask=null;
let selectedMaps=[],mapNames=[],editing=null,mapsLoading=false,connectionSerial=0;
let mapMatches=[],mapSuggestionIndex=-1;
let conditionFrame=0;
const boardResizeObserver=new ResizeObserver(scheduleConditionFit);
function scheduleConditionFit(){cancelAnimationFrame(conditionFrame);conditionFrame=requestAnimationFrame(fitConditions);}
function fitConditions(){
  const measurements=[...document.querySelectorAll('.build-cell')].map(cell=>{
    const condition=cell.querySelector('.build-cell-condition'),meta=cell.querySelector('.build-cell-meta'),style=getComputedStyle(cell),textStyle=getComputedStyle(condition);
    const gap=Number.parseFloat(style.rowGap)||0,available=cell.clientHeight-(Number.parseFloat(style.paddingTop)||0)-(Number.parseFloat(style.paddingBottom)||0)-(meta.hidden?0:meta.getBoundingClientRect().height+gap);
    const lineHeight=Number.parseFloat(textStyle.lineHeight)||Number.parseFloat(textStyle.fontSize)*1.35;
    return {condition,lines:Math.max(1,Math.floor((available+0.5)/lineHeight))};
  });
  for(const {condition,lines} of measurements)condition.style.setProperty('--condition-lines',String(lines));
}
const pageUid=globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2);
const channel='BroadcastChannel' in window?new BroadcastChannel('build-bingo-sync-v1'):null;
const RACE_NAMES={T:'테란',Z:'저그',P:'프로토스'};
const EDIT_ICON='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg>';
function readJSON(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function saveJSON(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{feedback('브라우저 저장 공간을 사용할 수 없습니다. 이 창을 닫으면 로컬 변경이 사라질 수 있습니다.',true);}}
function feedback(text,error=false){$('buildMessage').textContent=text;$('buildMessage').classList.toggle('error',error);}
function status(kind,text){$('roomStatus').classList.remove('connected','missing');if(kind)$('roomStatus').classList.add(kind);$('roomStatusText').textContent=text;}
function roomCode(value){const code=String(value).trim().toUpperCase();if(!/^[A-Z0-9_-]{1,24}$/.test(code))throw Error('방 코드는 영문, 숫자, 밑줄, 하이픈으로 1~24자 입력해 주세요.');return code;}
function goodGame(value){return value?.version===1&&Object.hasOwn(MODES,value.settings?.mode)&&[3,4,5,6].includes(value.settings?.size)&&Number.isInteger(value.settings?.teams)&&value.settings.teams>=1&&value.settings.teams<=8&&value.boards&&Object.keys(value.boards).length===(value.settings.mode==='versus'?value.settings.teams:1)&&Object.values(value.boards).every(b=>b?.cells&&Object.keys(b.cells).length===value.settings.size**2);}
function boardEntries(){return Object.entries(game?.boards||{}).sort(([a],[b])=>Number(a)-Number(b));}
function element(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function persistLocal(){saveJSON(LOCAL_KEY,game);channel?.postMessage({type:'local-change'});}
function setAt(object,key,value){const parts=key.split('/');let target=object;for(const part of parts.slice(0,-1)){if(!target[part])target[part]={};target=target[part];}target[parts.at(-1)]=structuredClone(value);}
function busy(value){pending=value;for(const id of ['newRoomBtn','joinRoomBtn','resetRoomTop','applyBuildSettings','saveCell','clearBuildMarks'])$(id).disabled=value;$('buildBoards').setAttribute('aria-busy',String(value));}
function requireWritable(){if(pending)throw Error('현재 작업을 마친 뒤 다시 시도해 주세요.');if(roomId&&!online)throw Error('방에 연결하는 중입니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.');}
function gameToken(){return game?.generation||'';}
async function patchGame(changes,expected=gameToken()){
  requireWritable();
  if(roomId){
    const result=await remote.runTransaction(remote.ref(remote.db,`rooms/build_${roomId}/game`),current=>{
      if(!goodGame(current)||String(current.generation||'')!==String(expected))return;
      for(const [key,value] of Object.entries(changes))setAt(current,key,value);return current;
    },{applyLocally:false});
    if(!result.committed)throw Error('다른 참가자가 판을 새로 만들었습니다. 현재 판에서 다시 시도해 주세요.');
  }else{
    const latest=readJSON(LOCAL_KEY,game);if(goodGame(latest))game=latest;
    if(gameToken()!==expected)throw Error('다른 창에서 판을 새로 만들었습니다. 다시 시도해 주세요.');
    for(const [key,value] of Object.entries(changes))setAt(game,key,value);persistLocal();render();
  }
}
async function replaceGame(next){requireWritable();if(roomId)await remote.set(remote.ref(remote.db,`rooms/build_${roomId}/game`),next);else{game=next;persistLocal();render();}}
function newGame(settings){return {...makeGame(settings),generation:globalThis.crypto?.randomUUID?.()||`${Date.now()}_${Math.random()}`};}
function report(error){feedback(error?.message||'작업을 완료하지 못했습니다. 다시 시도해 주세요.',true);}
function run(fn){return (...args)=>Promise.resolve().then(()=>fn(...args)).catch(report);}

function render(){
  $('buildTooltip').hidden=true;
  boardResizeObserver.disconnect();
  const settings=game?.settings||DEFAULTS;
  activeTeam=Math.min(Math.max(1,activeTeam),settings.teams);
  $('activeTeam').replaceChildren(...Array.from({length:settings.teams},(_,i)=>new Option(`${i+1}팀`,String(i+1))));$('activeTeam').value=String(activeTeam);
  $('activeTeam').disabled=settings.mode==='territory';
  $('activeTeam').title=settings.mode==='territory'?'고지전은 클릭할 때마다 팀이 순환합니다.':'';
  document.body.dataset.buildMode=settings.mode;
  $('teamLegend').replaceChildren(...Array.from({length:settings.teams},(_,i)=>{const pill=element('span','team-key');pill.style.setProperty('--team',COLORS[i]);pill.append(element('span','team-dot'),element('span','',`${i+1}팀`));return pill;}));
  if(!game){$('modeBadge').textContent='설정 전';$('boardDescription').textContent='설정에서 모드와 조건을 입력해 빙고판을 만들어 주세요.';$('buildBoards').replaceChildren();const empty=element('div','build-empty');empty.append(element('span','','▦'),element('h3','','오늘의 빌드를 채워보세요'),element('p','','조건을 입력하면 나만의 빙고판이 완성됩니다.'));const btn=element('button','btn-primary','빙고 설정하기');btn.type='button';btn.onclick=openSettings;empty.append(btn);$('buildBoards').append(empty);return;}
  $('modeBadge').textContent=MODES[settings.mode];
  const guide={coop:'선택한 팀 색으로 표시하며, 모든 팀의 선택을 합쳐 빙고를 완성합니다.',versus:'선택 팀을 바꾸면 해당 팀의 빙고판으로 전환됩니다.',territory:`클릭 순서: 미선택 → ${Array.from({length:settings.teams},(_,i)=>`${i+1}팀`).join(' → ')} → 미선택`};
  $('boardDescription').textContent=`${settings.size} × ${settings.size} · ${settings.teams}팀 · ${guide[settings.mode]}`;
  const visibleBoards=boardEntries().filter(([key])=>settings.mode!=='versus'||Number(key)===activeTeam-1);
  const panels=visibleBoards.map(([key,board])=>{
    const panel=element('section','build-board-panel'),head=element('div','build-board-head'),grid=element('div','build-grid');
    grid.dataset.size=settings.size;grid.style.gridTemplateColumns=`repeat(${settings.size},minmax(0,1fr))`;grid.style.gridTemplateRows=`repeat(${settings.size},minmax(0,1fr))`;grid.setAttribute('role','group');
    const label=settings.mode==='versus'?`${Number(key)+1}팀 빙고판`:'공용 빙고판';grid.setAttribute('aria-label',label);head.append(element('h3','',label));
    const winSet=new Set();let scoreText='';
    if(settings.mode==='coop'){const lines=winningLines(board.owners,settings.size);lines.flat().forEach(i=>winSet.add(i));scoreText=`${lines.length} 빙고`;}
    else if(settings.mode==='versus'){const lines=winningLines(board.owners,settings.size,Number(key)+1);lines.flat().forEach(i=>winSet.add(i));scoreText=`${lines.length} 빙고`;}
    else scoreText=Array.from({length:settings.teams},(_,i)=>{const lines=winningLines(board.owners,settings.size,i+1);lines.flat().forEach(j=>winSet.add(j));return `${i+1}팀 ${lines.length}`;}).join(' · ');
    head.append(element('span','board-score',scoreText));
    for(let i=0;i<settings.size**2;i++){
      const data=board.cells[i]||{},owner=Number(board.owners?.[i])||0,cell=element('div','build-cell');
      cell.tabIndex=0;cell.setAttribute('role','button');cell.setAttribute('aria-pressed',String(owner>0));cell.dataset.board=key;cell.dataset.index=String(i);
      cell.setAttribute('aria-label',`${Math.floor(i/settings.size)+1}행 ${i%settings.size+1}열, ${data.condition||'조건 없음'}, ${owner?`${owner}팀 선택`:'미선택'}`);
      if(owner){cell.classList.add('claimed');cell.style.setProperty('--claim',COLORS[owner-1]||COLORS[0]);cell.append(element('span','build-cell-owner',`${owner}팀`));}
      if(winSet.has(i))cell.classList.add('winning');
      const edit=element('button','build-cell-edit');edit.type='button';edit.innerHTML=EDIT_ICON;edit.setAttribute('aria-label',`${i+1}번 칸 수정`);edit.title='수정';edit.onclick=e=>{e.stopPropagation();openCell(key,i);};edit.onkeydown=e=>e.stopPropagation();
      const meta=element('div','build-cell-meta');meta.append(element('span','build-cell-races',(Array.isArray(data.races)?data.races:[]).filter(r=>RACE_NAMES[r]).map(r=>`(${r})`).join(' ')),element('span','build-cell-map',data.map||''));
      meta.hidden=!meta.textContent;
      const condition=element('div','build-cell-condition',data.condition||'조건 없음');
      cell.append(edit,meta,condition);cell.onclick=run(()=>clickCell(key,i));cell.onkeydown=run(event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();return clickCell(key,i);}});
      cell.addEventListener('pointerenter',()=>showTooltip(cell,data));cell.addEventListener('focus',()=>showTooltip(cell,data));cell.addEventListener('pointerleave',hideTooltip);cell.addEventListener('blur',hideTooltip);
      grid.append(cell);
    }
    panel.append(head,grid);return panel;
  });
  $('buildBoards').replaceChildren(...panels);
  document.querySelectorAll('.build-grid').forEach(grid=>boardResizeObserver.observe(grid));scheduleConditionFit();
}
function showTooltip(cell,data){
  const tip=$('buildTooltip');tip.textContent=[(data.races||[]).map(r=>RACE_NAMES[r]||r).join(' / '),data.map,data.condition].filter(Boolean).join('\n');tip.hidden=false;
  const rect=cell.getBoundingClientRect(),box=tip.getBoundingClientRect();tip.style.left=`${Math.max(10,Math.min(innerWidth-box.width-10,rect.left))}px`;tip.style.top=`${rect.bottom+box.height+10<innerHeight?rect.bottom+7:Math.max(10,rect.top-box.height-7)}px`;
}
function hideTooltip(){$('buildTooltip').hidden=true;}
async function clickCell(key,index){
  requireWritable();const token=gameToken(),mode=game.settings.mode,team=mode==='versus'?Number(key)+1:activeTeam;
  if(roomId){
    const result=await remote.runTransaction(remote.ref(remote.db,`rooms/build_${roomId}/game`),current=>{
      if(!goodGame(current)||current.generation!==token)return;
      const board=current.boards?.[key];if(!board?.cells?.[index])return;
      if(!board.owners)board.owners={};board.owners[index]=nextOwner(board.owners[index],mode,team,current.settings.teams);return current;
    },{applyLocally:false});if(!result.committed)throw Error('판이 변경되었습니다. 다시 선택해 주세요.');
  }else{
    const latest=readJSON(LOCAL_KEY,game);if(goodGame(latest))game=latest;if(gameToken()!==token)throw Error('다른 창에서 판이 변경되었습니다. 다시 선택해 주세요.');
    const board=game.boards[key];board.owners??={};board.owners[index]=nextOwner(board.owners[index],mode,team,game.settings.teams);persistLocal();render();
  }
  const focus=document.querySelector(`.build-cell[data-board="${key}"][data-index="${index}"]`);focus?.focus({preventScroll:true});
}

function fillSettings(settings){
  $('buildTeamCount').value=settings.teams;document.querySelector(`[name="buildMode"][value="${settings.mode}"]`).checked=true;document.querySelector(`[name="buildSize"][value="${settings.size}"]`).checked=true;
  document.querySelectorAll('[name="buildRace"]').forEach(input=>input.checked=(settings.races||[]).includes(input.value));document.querySelector(`[name="buildRaceMode"][value="${settings.raceMode==='single'?'single':'all'}"]`).checked=true;selectedMaps=[...(settings.maps||[])];$('buildConditions').value=settings.conditions||'';$('buildMapSelect').value='';closeMapSuggestions();renderMapChips();updateFormHelp();$('settingsError').textContent='';
}
function openDialog(id){document.documentElement.classList.add('build-modal-open');const dialog=$(id);dialog.showModal();dialog.scrollTop=0;dialog.querySelector('[data-close]')?.focus({preventScroll:true});}
function openSettings(){fillSettings(game?.settings||DEFAULTS);openDialog('settingsDialog');if(!mapNames.length&&!mapsLoading)loadMaps();}
function updateFormHelp(){const mode=document.querySelector('[name="buildMode"]:checked')?.value;$('modeHelp').textContent={coop:'하나의 빙고판을 모든 팀이 함께 완성합니다.',versus:'팀마다 각자의 빙고판을 사용합니다.',territory:'하나의 빙고판에서 클릭마다 팀 색상이 순서대로 바뀝니다.'}[mode];const count=conditionsOf($('buildConditions').value).length,size=Number(document.querySelector('[name="buildSize"]:checked')?.value||4);$('conditionCount').textContent=`조건 ${count}개 / ${size**2}칸 · 쉼표로 구분해 입력하세요. 부족한 조건은 반복 배치합니다.`;}
function renderMapChips(){$('selectedMaps').replaceChildren(...selectedMaps.map(name=>{const chip=element('span','map-chip');chip.append(element('span','',name));const close=element('button','','×');close.type='button';close.setAttribute('aria-label',`${name} 선택 취소`);close.onclick=()=>{selectedMaps=selectedMaps.filter(map=>map!==name);renderMapChips();if(!$('mapSuggestions').hidden)renderMapSuggestions();};chip.append(close);return chip;}));}
function closeMapSuggestions(){$('mapSuggestions').hidden=true;$('buildMapSelect').setAttribute('aria-expanded','false');$('buildMapSelect').removeAttribute('aria-activedescendant');mapSuggestionIndex=-1;}
function renderMapSuggestions(){
  const input=$('buildMapSelect'),list=$('mapSuggestions');
  if(input.disabled){closeMapSuggestions();return;}
  const normalize=value=>String(value).normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,'');
  const term=normalize(input.value);mapMatches=mapNames.filter(name=>!selectedMaps.includes(name)&&normalize(name).includes(term));mapSuggestionIndex=-1;input.removeAttribute('aria-activedescendant');
  list.replaceChildren(...mapMatches.map((name,index)=>{const option=element('button','map-suggestion',name);option.id=`mapSuggestion${index}`;option.type='button';option.tabIndex=-1;option.setAttribute('role','option');option.setAttribute('aria-selected','false');option.onpointerdown=event=>event.preventDefault();option.onclick=()=>chooseMap(name);return option;}));
  if(!mapMatches.length){const empty=element('div','map-no-results',term?'일치하는 맵이 없습니다.':'선택 가능한 맵이 없습니다.');empty.setAttribute('role','status');list.append(empty);}
  list.hidden=false;input.setAttribute('aria-expanded','true');
}
function chooseMap(name){if(mapNames.includes(name)&&!selectedMaps.includes(name)){selectedMaps.push(name);renderMapChips();}$('buildMapSelect').value='';closeMapSuggestions();$('buildMapSelect').focus();}
function highlightMap(index){if(!mapMatches.length)return;mapSuggestionIndex=(index+mapMatches.length)%mapMatches.length;const list=$('mapSuggestions');list.querySelectorAll('[role="option"]').forEach((option,i)=>{option.setAttribute('aria-selected',String(i===mapSuggestionIndex));});const option=$(`mapSuggestion${mapSuggestionIndex}`);$('buildMapSelect').setAttribute('aria-activedescendant',option.id);option.scrollIntoView({block:'nearest'});}
function mapStatus(text=''){$('mapStatus').textContent=text;$('mapStatus').hidden=!text;}
function mapOptions(names){mapNames=names;$('buildMapSelect').disabled=!names.length;$('toggleMapSuggestions').disabled=!names.length;$('buildMapSelect').placeholder=names.length?'맵 이름 검색 또는 선택':'맵 목록을 불러올 수 없습니다';$('cellMapOptions').replaceChildren(...names.map(name=>{const option=element('option');option.value=name;return option;}));if(document.activeElement===$('buildMapSelect'))renderMapSuggestions();}
async function loadMaps(){
  if(mapsLoading)return;mapsLoading=true;$('retryMaps').disabled=true;mapStatus('맵 목록을 불러오는 중…');
  const cached=readJSON(MAP_KEY,[]);if(Array.isArray(cached)&&cached.length&&!mapNames.length)mapOptions(cached.filter(v=>typeof v==='string'));
  try{
    let names=[];
    // Use the same CSV endpoint as scoreboard.html first. The exact requested
    // gid remains a fallback; both paths must contain the map-name header.
    const urls=[
      `https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?tqx=out:csv&sheet=tier`,
      `https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?tqx=out:csv&gid=${GID}&headers=1`
    ];
    for(const url of urls){
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
      try{const response=await fetch(url,{signal:controller.signal});if(!response.ok)throw Error(`시트 응답 오류 (${response.status})`);const text=await response.text();if(/^\s*</.test(text))throw Error('시트 대신 HTML 응답을 받았습니다.');names=mapsFromCSV(text);if(names.length)break;}
      catch(error){console.warn('빌드빙고 맵 CSV 로드 실패:',error.message);}
      finally{clearTimeout(timeout);}
    }
    if(!names.length)names=await loadMapsJSONP();
    if(!names.length)throw Error('N열에서 맵이름을 찾지 못했습니다.');mapOptions(names);saveJSON(MAP_KEY,names);mapStatus();
  }catch(error){console.warn('빌드빙고 맵 목록 로드 실패:',error);mapStatus(mapNames.length?'시트 갱신에 실패하여 이전 맵 목록을 표시합니다. 새로고침으로 다시 시도하세요.':'맵 목록을 불러오지 못했습니다. 새로고침을 눌러 다시 시도해 주세요.');if(!mapNames.length){mapOptions([]);closeMapSuggestions();}}
  finally{mapsLoading=false;$('retryMaps').disabled=false;}
}
function loadMapsJSONP(){return new Promise((resolve,reject)=>{
  const name=`buildMaps_${pageUid.replaceAll('-','_')}_${Date.now()}`,script=document.createElement('script');
  const cleanup=()=>{clearTimeout(timer);delete window[name];script.remove();};const timer=setTimeout(()=>{cleanup();reject(Error('시트 응답 시간 초과'));},10000);
  window[name]=data=>{cleanup();if(data.status!=='ok')return reject(Error('시트 접근 실패'));resolve([...new Set((data.table?.rows||[]).map(r=>String(r.c?.[0]?.v??'').trim()).filter(v=>v&&v!=='맵이름'&&v!=='맵 이름'))]);};
  script.onerror=()=>{cleanup();reject(Error('시트 접근 실패'));};
  script.src=`https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?gid=${GID}&headers=1&tq=${encodeURIComponent('select N')}&tqx=${encodeURIComponent(`out:json;responseHandler:${name}`)}`;document.head.append(script);
});}
function openCell(key,index){
  const cell=game?.boards?.[key]?.cells?.[index];if(!cell)return;editing={key,index,generation:gameToken(),room:roomId};
  $('cellHeading').textContent=`${Number(index)+1}번 칸 수정`;$('cellMap').value=cell.map||'';$('cellCondition').value=cell.condition||'';document.querySelectorAll('[name="cellRace"]').forEach(input=>input.checked=(cell.races||[]).includes(input.value));$('cellError').textContent='';openDialog('cellDialog');
}

async function firebase(){
  if(remote)return remote;
  const [app,api,config]=await Promise.all([import('https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js'),import('https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js'),import('./firebase-config.js')]);
  remote={...api,db:api.getDatabase(app.getApps().find(a=>a.name==='build-bingo')||app.initializeApp(config.firebaseConfig,'build-bingo'))};return remote;
}
async function cleanupConnection(){
  connectionSerial++;online=false;unsubscribe?.();connectedUnsubscribe?.();presenceUnsubscribe?.();unsubscribe=connectedUnsubscribe=presenceUnsubscribe=null;
  const previousRef=presenceRef,previousTask=disconnectTask;presenceRef=null;disconnectTask=null;
  if(previousRef)try{await remote.remove(previousRef);await previousTask?.cancel();}catch{}
}
async function attachRoom(code,initial){
  await cleanupConnection();roomId=code;game=initial;render();$('roomId').value=code;const serial=connectionSerial;online=true;
  const url=new URL(location.href);url.searchParams.set('room',code);history.replaceState(null,'',url);
  unsubscribe=remote.onValue(remote.ref(remote.db,`rooms/build_${code}/game`),snapshot=>{
    const current=snapshot.val();if(!goodGame(current)){online=false;status('missing','방이 초기화되었습니다. 방 초기화를 눌러 로컬 편집으로 돌아가세요.');game=null;render();return;}
    game=current;render();status('connected',`방 ${code} 연결됨`);
  },error=>{online=false;status('missing','방 데이터를 읽지 못했습니다.');report(error);});
  presenceUnsubscribe=remote.onValue(remote.ref(remote.db,`rooms/build_${code}/presence`),snapshot=>{$('participantCount').textContent=String(Object.keys(snapshot.val()||{}).length);},report);
  connectedUnsubscribe=remote.onValue(remote.ref(remote.db,'.info/connected'),async snapshot=>{
    online=snapshot.val()===true;if(!online){status('missing','연결이 끊겼습니다. 재연결을 기다리는 중…');return;}
    try{
      const currentRef=remote.ref(remote.db,`rooms/build_${code}/presence/${pageUid}`),task=remote.onDisconnect(currentRef);await task.remove();
      if(serial!==connectionSerial){await task.cancel();return;}
      presenceRef=currentRef;disconnectTask=task;await remote.set(currentRef,{joinedAt:Date.now(),view:popup?'popup':'editor'});
      if(serial!==connectionSerial){await remote.remove(currentRef);return;}status('connected',`방 ${code} 연결됨`);
    }catch(error){report(error);}
  });
}
async function createRoom(candidate=game){
  requireWritable();if(!candidate){openSettings();return;}
  const roomGame=structuredClone(candidate);
  const typed=$('roomId').value.trim();let code=roomCode(typed||Math.random().toString(36).slice(2,8));busy(true);status('','방을 만드는 중…');
  try{
    const api=await firebase();const result=await api.runTransaction(api.ref(api.db,`rooms/build_${code}`),current=>current?undefined:{kind:'build-bingo',game:roomGame}, {applyLocally:false});
    if(!result.committed)throw Error('이미 사용 중인 방 코드입니다. 참여하거나 다른 코드를 입력해 주세요.');
    await attachRoom(code,result.snapshot.val().game);feedback('새 방을 만들었습니다. 링크를 공유해 함께 편집하세요.');
  }catch(error){status('missing','방 생성 실패');throw error;}finally{busy(false);}
}
async function joinRoom(){
  if(pending)return;const code=roomCode($('roomId').value);busy(true);status('','방에 연결하는 중…');
  try{const api=await firebase();const snapshot=await api.get(api.ref(api.db,`rooms/build_${code}/game`));if(!goodGame(snapshot.val()))throw Error('빌드빙고 방을 찾을 수 없습니다. 방 코드를 확인해 주세요.');await attachRoom(code,snapshot.val());feedback('같은 방의 수정과 선택이 실시간으로 반영됩니다.');}
  catch(error){status('missing','방 참여 실패');throw error;}finally{busy(false);}
}
async function resetRoom(){
  if(pending)throw Error('현재 작업을 마친 뒤 다시 시도해 주세요.');if(!confirm('현재 빙고판과 설정을 초기화할까요? 연결된 방은 모든 참가자에게 적용됩니다.'))return;
  if(roomId){await remote.remove(remote.ref(remote.db,`rooms/build_${roomId}`));await cleanupConnection();roomId='';$('roomId').value='';const url=new URL(location.href);url.searchParams.delete('room');history.replaceState(null,'',url);}
  game=null;persistLocal();$('participantCount').textContent='0';status('','로컬 편집 중 · 방을 만들면 실시간 공유됩니다.');render();feedback('초기화했습니다. 새 설정을 적용해 주세요.');
}
async function copyLink(){if(!roomId)throw Error('먼저 방을 만들거나 참여해 주세요.');const url=new URL(location.href);url.searchParams.set('room',roomId);url.searchParams.delete('view');try{await navigator.clipboard.writeText(url.href);feedback('참여 링크를 복사했습니다.');}catch{prompt('아래 링크를 복사하세요.',url.href);}}
function openPopup(){const url=new URL(location.href);url.searchParams.set('view','broadcast');if(roomId)url.searchParams.set('room',roomId);else url.searchParams.delete('room');const win=window.open(url.href,'buildBingoBroadcast',`popup=yes,width=1000,height=900,left=${Math.max(0,Math.round(screenX+(outerWidth-1000)/2))},top=${Math.max(0,Math.round(screenY+(outerHeight-900)/2))},resizable=yes,scrollbars=yes`);if(!win)feedback('팝업이 차단되었습니다. 이 사이트의 팝업을 허용해 주세요.',true);}
function openNotes(){const url=new URL('./build-bingo-notes.html',location.href);if(document.body.dataset.theme==='dark')url.searchParams.set('theme','dark');const win=window.open(url.href,'buildBingoNotepad',`popup=yes,width=620,height=700,left=${Math.max(0,Math.round(screenX+(outerWidth-620)/2))},top=${Math.max(0,Math.round(screenY+(outerHeight-700)/2))},resizable=yes,scrollbars=yes`);if(win)win.focus();else $('settingsError').textContent='메모장 팝업이 차단되었습니다. 이 사이트의 팝업을 허용해 주세요.';}

$('openSettings').onclick=openSettings;$('emptySettings').onclick=openSettings;
$('openNotes').onclick=openNotes;
$('openBuildPopup').onclick=openPopup;$('newRoomBtn').onclick=run(()=>createRoom());$('joinRoomBtn').onclick=run(joinRoom);$('copyLinkBtn').onclick=run(copyLink);$('resetRoomTop').onclick=run(resetRoom);
$('activeTeam').onchange=event=>{activeTeam=Number(event.target.value);saveJSON('build-bingo-active-team-v1',activeTeam);channel?.postMessage({type:'team-change',team:activeTeam});render();};
$('clearBuildMarks').onclick=run(async()=>{requireWritable();if(!game)return;if(!confirm('모든 판의 선택 표시를 해제할까요?'))return;const changes={};for(const [key]of boardEntries())changes[`boards/${key}/owners`]=Array(game.settings.size**2).fill(0);await patchGame(changes);feedback('선택 표시를 모두 해제했습니다.');});
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>$(button.dataset.close).close());
document.querySelectorAll('dialog').forEach(dialog=>{dialog.addEventListener('close',()=>{if(!document.querySelector('dialog[open]'))document.documentElement.classList.remove('build-modal-open');});dialog.addEventListener('click',event=>{if(event.target===dialog){const box=dialog.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();}});});
$('settingsForm').addEventListener('change',updateFormHelp);$('buildConditions').addEventListener('input',updateFormHelp);
$('resetBuildSettings').onclick=()=>fillSettings(DEFAULTS);$('retryMaps').onclick=loadMaps;
$('buildMapSelect').oninput=renderMapSuggestions;
$('buildMapSelect').onfocus=renderMapSuggestions;
$('buildMapSelect').onkeydown=event=>{
  if(event.isComposing)return;
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if($('mapSuggestions').hidden)renderMapSuggestions();highlightMap(mapSuggestionIndex+(event.key==='ArrowDown'?1:mapSuggestionIndex<0?0:-1));}
  else if(event.key==='Enter'){event.preventDefault();const name=mapMatches[mapSuggestionIndex>=0?mapSuggestionIndex:0];if(!$('mapSuggestions').hidden&&name)chooseMap(name);}
  else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeMapSuggestions();}
};
$('toggleMapSuggestions').onclick=()=>{if($('mapSuggestions').hidden){$('buildMapSelect').focus();renderMapSuggestions();}else closeMapSuggestions();};
document.addEventListener('pointerdown',event=>{if(!event.target.closest('.map-combobox'))closeMapSuggestions();});
$('mapCombobox').addEventListener('focusout',()=>setTimeout(()=>{if(!$('mapCombobox').contains(document.activeElement))closeMapSuggestions();},0));
$('settingsDialog').addEventListener('close',closeMapSuggestions);
$('settingsForm').onsubmit=async event=>{
  event.preventDefault();$('settingsError').textContent='';
  try{requireWritable();const values=new FormData(event.currentTarget);const settings={teams:Number($('buildTeamCount').value),mode:values.get('buildMode'),size:Number(values.get('buildSize')),races:values.getAll('buildRace'),raceMode:values.get('buildRaceMode')||'all',maps:[...selectedMaps],conditions:$('buildConditions').value.trim()};const next=newGame(settings);
    if(roomId){const task=replaceGame(next);busy(true);try{await task;}finally{busy(false);}}else await createRoom(next);
    $('settingsDialog').close();feedback('방 설정을 적용했습니다. 링크를 공유해 함께 편집하세요.');}
  catch(error){$('settingsError').textContent=error.message;}
};
$('cellForm').onsubmit=async event=>{
  event.preventDefault();$('cellError').textContent='';
  try{if(!editing||editing.room!==roomId)throw Error('방이 바뀌었습니다. 수정창을 다시 열어 주세요.');const condition=$('cellCondition').value.trim();const values=new FormData(event.currentTarget);await patchGame({[`boards/${editing.key}/cells/${editing.index}`]:{condition,races:values.getAll('cellRace'),map:$('cellMap').value.trim()}},editing.generation);$('cellDialog').close();feedback('빙고 칸을 수정했습니다.');}
  catch(error){$('cellError').textContent=error.message;}
};
window.toggleMobileMenu=()=>$('mobileMenu').classList.toggle('show');
function syncLocal(){if(!roomId&&!pending){const current=readJSON(LOCAL_KEY,null);game=goodGame(current)?current:null;render();}}
channel?.addEventListener('message',event=>{if(event.data?.type==='local-change')syncLocal();else if(event.data?.type==='team-change'){activeTeam=Math.max(1,Number(event.data.team)||1);render();}});window.addEventListener('storage',event=>{if(event.key===LOCAL_KEY)syncLocal();else if(event.key==='build-bingo-active-team-v1'){activeTeam=Math.max(1,Number(readJSON('build-bingo-active-team-v1',1))||1);render();}});
window.addEventListener('resize',hideTooltip);window.addEventListener('scroll',hideTooltip,true);
document.fonts?.ready.then(scheduleConditionFit);
const prefs=readJSON('build-bingo-view-v1',{scale:720,theme:'light'});const scale=Number.isFinite(Number(prefs.scale))?Math.max(300,Math.min(1200,Number(prefs.scale))):720;document.documentElement.style.setProperty('--build-scale',`${scale}px`);$('buildScale').value=String(scale);$('buildScaleValue').value=`${scale}px`;
function applyTheme(theme){document.body.dataset.theme=theme;$('toggleTheme').textContent=theme==='dark'?'☀ 라이트모드':'☾ 다크모드';$('toggleTheme').setAttribute('aria-pressed',String(theme==='dark'));}
function saveView(){saveJSON('build-bingo-view-v1',{scale:Number($('buildScale').value),theme:document.body.dataset.theme});}
applyTheme(prefs.theme==='dark'?'dark':'light');$('toggleTheme').onclick=()=>{applyTheme(document.body.dataset.theme==='dark'?'light':'dark');saveView();};$('buildScale').oninput=event=>{const size=event.target.value;document.documentElement.style.setProperty('--build-scale',`${size}px`);$('buildScaleValue').value=`${size}px`;saveView();};
if(popup)document.body.classList.add('build-popup');
syncLocal();status('','로컬 편집 중 · 방을 만들면 실시간 공유됩니다.');
if(query.get('room')){$('roomId').value=query.get('room');run(joinRoom)();}
