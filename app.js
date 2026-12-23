(()=>{
'use strict';
const LANGS=[["ro", "Română", "ltr"], ["en", "English", "ltr"], ["fr", "Français", "ltr"], ["it", "Italiano", "ltr"], ["es", "Español", "ltr"], ["pt", "Português", "ltr"], ["de", "Deutsch", "ltr"], ["hu", "Magyar", "ltr"], ["uk", "Українська", "ltr"], ["ru", "Русский", "ltr"], ["bg", "Български", "ltr"], ["sr", "Српски", "ltr"], ["mk", "Македонски", "ltr"], ["pl", "Polski", "ltr"], ["cs", "Čeština", "ltr"], ["sk", "Slovenčina", "ltr"], ["hr", "Hrvatski", "ltr"], ["sq", "Shqip", "ltr"], ["el", "Ελληνικά", "ltr"], ["hy", "Հայերեն", "ltr"], ["tr", "Türkçe", "ltr"], ["crh", "Qırımtatarca", "ltr"], ["rmy", "Romani čhib", "ltr"], ["rue", "Русиньскый", "ltr"], ["yi", "ייִדיש", "rtl"], ["eo", "Esperanto", "ltr"], ["la", "Latina", "ltr"], ["ja", "日本語", "ltr"], ["ko", "한국어", "ltr"], ["zh", "中文", "ltr"]];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sel=document.getElementById('lang'), root=document.getElementById('rf-root');
let want=new URLSearchParams(location.search).get('lang');
try{want=want||localStorage.getItem('rufor-lang')}catch{}
const cur=LANGS.find(l=>l[0]===want)||LANGS[0], lang=cur[0];
for(const [c,n] of LANGS) sel.add(new Option(n,c,false,c===lang));
sel.onchange=()=>{try{localStorage.setItem('rufor-lang',sel.value)}catch{}const u=new URL(location.href);u.searchParams.set('lang',sel.value);location.href=u};
document.documentElement.lang=lang;if(cur[2]==='rtl')document.documentElement.dir='rtl';
let T={},stop=null;
const _=(s,...a)=>(T[s]??s).replace(/\{(\d)\}/g,(m,i)=>a[+i]??'');
const route=()=>{
  const h=location.hash;
  if(h&&h.indexOf('#/rufor')!==0) return;
  if(stop){stop();stop=null}
  stop=window.__rufor.mount(root,{_,_n:_,esc,cfg:{localBase:'.',lang,bcp:lang},b:h.slice(8)});
  scrollTo(0,0);
};
(lang==='ro'?Promise.resolve({}):fetch('i18n/'+lang+'.json').then(r=>r.ok?r.json():{}).catch(()=>({}))).then(t=>{T=t;addEventListener('hashchange',route);route()});
})();
