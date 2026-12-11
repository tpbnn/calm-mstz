export const COLORS = ['#2563eb','#ef4444','#16a34a','#9333ea','#ea580c','#db2777','#0891b2','#a16207'];
export const MODES = {coop:'협동모드', versus:'대결모드', territory:'고지전'};
export const DEFAULTS = {teams:2, mode:'coop', size:4, races:[], raceMode:'all', maps:[], conditions:''};
export function conditionsOf(text) { return String(text).split(/[,，]/).map(s=>s.trim()).filter(Boolean); }
export function validate(settings) {
  if (!Number.isInteger(settings.teams)||settings.teams<1||settings.teams>8) throw Error('팀 수를 선택해 주세요.');
  if (!Object.hasOwn(MODES,settings.mode)) throw Error('진행 모드를 선택해 주세요.');
  if (![3,4,5,6].includes(settings.size)) throw Error('빙고판 크기를 선택해 주세요.');
  if (settings.raceMode!==undefined&&!['single','all'].includes(settings.raceMode)) throw Error('종족 표시 방식을 선택해 주세요.');
  if (!conditionsOf(settings.conditions).length) throw Error('빙고조건을 한 개 이상 입력해 주세요.');
  if (settings.conditions.length>30000) throw Error('빙고조건은 총 30,000자 이내로 입력해 주세요.');
}
export function shuffle(values,random=Math.random) {
  const out=[...values]; for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]];} return out;
}
export function makeGame(settings,random=Math.random) {
  validate(settings);
  const cfg={...settings,raceMode:settings.raceMode||'all',races:[...settings.races],maps:[...settings.maps]};
  const pool=conditionsOf(cfg.conditions),count=cfg.size**2;
  const boards={};
  for(let b=0;b<(cfg.mode==='versus'?cfg.teams:1);b++) {
    const values=Array.from({length:count},(_,i)=>pool[i%pool.length]);
    const arranged=cfg.mode==='versus'?shuffle(values,random):values;
    boards[b]={cells:arranged.map(condition=>({condition,races:cfg.raceMode==='single'&&cfg.races.length?[cfg.races[Math.floor(random()*cfg.races.length)]]:[...cfg.races],map:cfg.maps.length?cfg.maps[Math.floor(random()*cfg.maps.length)]:''})),owners:Array(count).fill(0)};
  }
  return {version:1,settings:cfg,boards};
}
export function nextOwner(current,mode,team,teams) { return mode==='territory'?((Number(current)||0)+1)%(teams+1):Number(current)===team?0:team; }
export function winningLines(owners,size,team=0) {
  const all=[];
  for(let i=0;i<size;i++) {all.push(Array.from({length:size},(_,j)=>i*size+j));all.push(Array.from({length:size},(_,j)=>j*size+i));}
  all.push(Array.from({length:size},(_,i)=>i*size+i),Array.from({length:size},(_,i)=>i*size+size-1-i));
  return all.filter(line=>line.every(i=>team?Number(owners?.[i])===team:Number(owners?.[i])>0));
}
export function parseCSV(text) {
  const rows=[]; let row=[],value='',quoted=false;
  for(let i=0;i<text.length;i++) {const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(!quoted&&(c===','||c==='\n'||c==='\r')) {row.push(value);value='';if(c!==','){rows.push(row);row=[];if(c==='\r'&&text[i+1]==='\n')i++;}}else value+=c;}
  row.push(value);if(row.some(Boolean))rows.push(row);return rows;
}
export function mapsFromCSV(text) {
  const rows=parseCSV(text.replace(/^\uFEFF/,''));
  const normalize=value=>String(value??'').replace(/[\s\u200B-\u200D\uFEFF]/g,'');
  // Resolve the header once for the entire response, just like the entry board.
  // A short or empty data row must never be mistaken for a one-column response.
  const headerRow=rows.findIndex(row=>row.some(value=>normalize(value)==='맵이름'));
  if(headerRow<0)return [];
  const column=rows[headerRow].findIndex(value=>normalize(value)==='맵이름');
  const values=rows.slice(headerRow+1).map(row=>String(row[column]??'').trim());
  return [...new Set(values.filter(value=>value&&normalize(value)!=='맵이름'))];
}
