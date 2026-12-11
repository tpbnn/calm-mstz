const KEY='build-bingo-notepad-v1';
const text=document.getElementById('notesText'),status=document.getElementById('notesSaveStatus'),count=document.getElementById('notesCount');
let timer=null,dirty=false;
if(new URLSearchParams(location.search).get('theme')==='dark')document.body.dataset.theme='dark';
function updateCount(){count.textContent=`${text.value.length.toLocaleString('ko-KR')}자`;}
function error(){status.textContent='저장하지 못했습니다. 브라우저 저장 공간을 확인하거나 내용을 복사해 보관하세요.';status.classList.add('notes-error');}
try{text.value=localStorage.getItem(KEY)||'';}catch{error();}
updateCount();
function save(){clearTimeout(timer);if(!dirty)return;try{localStorage.setItem(KEY,text.value);dirty=false;status.textContent='이 브라우저에 자동 저장되었습니다.';status.classList.remove('notes-error');}catch{error();}}
text.addEventListener('input',()=>{dirty=true;updateCount();status.textContent='저장 중…';clearTimeout(timer);timer=setTimeout(save,200);});
text.addEventListener('blur',save);window.addEventListener('pagehide',save);window.addEventListener('beforeunload',save);document.addEventListener('visibilitychange',()=>{if(document.hidden)save();});
window.addEventListener('storage',event=>{if(event.key===KEY&&!dirty){text.value=event.newValue||'';updateCount();status.textContent='다른 메모장 창에서 변경한 내용을 반영했습니다.';}});
document.getElementById('copyNotes').onclick=async()=>{save();try{await navigator.clipboard.writeText(text.value);status.textContent='메모를 복사했습니다.';}catch{text.focus();text.select();status.textContent='메모를 선택했습니다. Ctrl+C로 복사하세요.';}};
