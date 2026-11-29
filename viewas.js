/* DalOS Land Cloud — "View Land Cloud as…" (STAGING ONLY, admins only). Tarek 2026-11-29.
 * ----------------------------------------------------------------------------
 * Same idea as Vision's viewas.js: an admin picks a user; the page reloads drawn with that user's role
 * (sidebar, screens, edit buttons, Harvest Planner view-only, upload rights).
 *  - Inert unless the address is the staging copy (path contains "-dev/") or localhost.
 *  - Load it right after supabase-js and BEFORE the page creates its client, so every request passes the guard.
 *  - "Who am I": the page's users-row read for the signed-in id is redirected to the previewed user's row.
 *  - Rights checks are answered locally with the same rules as the DB: farm_can_read / farm_can_write /
 *    farm_can_approve, hp2_can_use / hp2_can_read / hp2_can_bulk_plan, is_admin.
 *  - WRITES ARE BLOCKED while previewing: any non-GET to REST / storage / edge functions and every RPC that is
 *    not a read get a 403 and a "not saved" toast (page-view logging is dropped silently). Nothing is written.
 *  - Limit: the DATA is still what the admin's login can read (RLS runs as the admin).
 *  - State in sessionStorage (this tab); Exit or closing the tab ends it; another person signing in drops it.
 */
(function(){
'use strict';
var DEV=/-dev\//.test(location.pathname)||/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
if(!DEV)return;

var KEY='dalos_lc_viewas_v1';
var nativeFetch=window.fetch.bind(window);
var READ_RPC=/^(get_|list_|has_|search_|fetch_|lookup_)/;
var SILENT={log_page_view:1};
/* same role sets as the DB helpers (checked 2026-11-29) */
var R={
  farm_can_read:['admin','power_user','agronomy_admin','agronomy_viewer','commercial'],
  farm_can_write:['admin','power_user','agronomy_admin'],
  farm_can_approve:['admin','power_user'],
  hp2_can_use:['admin','power_user','agronomy_admin'],
  hp2_can_read:['admin','power_user','agronomy_admin','agronomy_viewer'],
  hp2_can_bulk_plan:['admin','power_user','agronomy_admin'],
  is_admin:['admin'],
  is_power_user_or_admin:['admin','power_user']
};
var LABEL={admin:'Admin',power_user:'Power User',agronomy_admin:'Agronomy Admin',agronomy_viewer:'Agronomy Viewer',
  commercial:'Commercial / Export',marketing:'Marketing',inspector:'Inspector',qc_manager:'QC Manager',ph_manager:'Packhouse Manager',
  qc_supervisor:'QC Supervisor',client_qc:'Client QC',board:'Senior Board',executive:'Executive'};
var HDR=null,real=null,bar=null,toastEl=null;

function load(){try{var s=JSON.parse(sessionStorage.getItem(KEY)||'null');return s&&s.user&&s.by?s:null;}catch(e){return null;}}
function save(s){try{if(s)sessionStorage.setItem(KEY,JSON.stringify(s));else sessionStorage.removeItem(KEY);}catch(e){}}
var state=load();

/* signed-in id straight from the stored session (shared DalOS key), so the guard works before the page asks */
function tokenSub(){
  try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(!/^sb-.*-auth-token$/.test(k))continue;
    var v=JSON.parse(localStorage.getItem(k)||'null');var u=v&&(v.user||(v.currentSession&&v.currentSession.user));if(u&&u.id)return u.id;}}catch(e){}
  return null;
}
function active(){var sub=tokenSub();return !!(state&&sub&&state.by===sub);}
function isSb(url){return /^https:\/\/[a-z0-9]+\.supabase\.co\//i.test(url);}
function jsonResp(status,obj){return new Response(JSON.stringify(obj),{status:status,headers:{'Content-Type':'application/json'}});}
function has(role,set){return set.indexOf(role)>=0;}
function who(){return state&&state.user?state.user.name:'another user';}
function block(what){
  toast('Not saved: viewing as '+who()+'. ('+what+')');
  try{console.warn('[ViewAs] blocked',what);}catch(e){}
  return Promise.resolve(jsonResp(403,{code:'42501',message:'Preview mode: viewing as '+who()+', saving is off.',details:null,hint:null}));
}
function grabHeaders(init){
  if(HDR)return;var h=init&&init.headers;if(!h)return;
  var get=function(n){return typeof h.get==='function'?h.get(n):(h[n]||h[n.toLowerCase()]||h[n.charAt(0).toUpperCase()+n.slice(1)]);};
  var key=get('apikey'),auth=get('Authorization');if(key&&auth){HDR={apikey:key,Authorization:auth};setTimeout(loadReal,0);}
}

window.fetch=function(input,init){
  var url=typeof input==='string'?input:(input&&input.url)||String(input);
  if(!isSb(url)||url.indexOf('/auth/v1/')>=0)return nativeFetch(input,init);
  grabHeaders(init);
  if(!active())return nativeFetch(input,init);
  var method=String((init&&init.method)||(input&&input.method)||'GET').toUpperCase();
  var rpc=(url.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/i)||[])[1];
  if(rpc){
    rpc=rpc.toLowerCase();
    if(R[rpc])return Promise.resolve(jsonResp(200,!!(state.user.active&&has(state.user.role,R[rpc]))));
    if(SILENT[rpc])return Promise.resolve(jsonResp(200,null));
    if(READ_RPC.test(rpc))return nativeFetch(input,init);
    return block(rpc);
  }
  if(method==='GET'||method==='HEAD'){
    /* the page's own "who am I" read (users row for the signed-in id) → the previewed user's row */
    if(/\/rest\/v1\/users\?/.test(url)&&url.indexOf('id=eq.'+state.by)>=0)url=url.split('id=eq.'+state.by).join('id=eq.'+state.user.id);
    return typeof input==='string'?nativeFetch(url,init):nativeFetch(new Request(url,input),init);
  }
  var path=(url.match(/\.supabase\.co\/([^?]+)/)||[])[1]||url;
  return block(method+' '+path.replace(/^rest\/v1\//,''));
};

/* ---- real signed-in user (for the admin-only bar) ---- */
function base(){return 'https://sfyjvgjwvtwkrnqrvqyc.supabase.co/rest/v1/';}
function rest(path){return nativeFetch(base()+path,{headers:HDR}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json();});}
function loadReal(){
  var sub=tokenSub();if(!sub||!HDR)return;
  if(real&&real.id===sub)return;
  rest('users?select=id,full_name,role,active&id=eq.'+sub).then(function(d){
    var u=d&&d[0];real=u?{id:u.id,name:u.full_name,role:u.role}:null;
    if(state&&state.by!==sub){state=null;save(null);}   /* another person signed in: drop it */
    drawBar();
  },function(){});
}

function start(uid){
  if(!real||real.role!=='admin')return Promise.reject(new Error('Only admins can use View-as'));
  return rest('users?select=id,full_name,email,role,active&id=eq.'+uid).then(function(d){
    var p=d&&d[0];if(!p)throw new Error('User not found');
    save({by:real.id,byName:real.name,user:{id:p.id,name:p.full_name||p.email,email:p.email,role:p.role,active:p.active},at:Date.now()});
    location.reload();
  });
}
function exit(){save(null);location.reload();}

/* ---- UI ---- */
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function css(){
  if(document.getElementById('vas-css'))return;
  var s=document.createElement('style');s.id='vas-css';
  s.textContent=
    '.vas-bar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:9990;display:flex;align-items:center;gap:10px;max-width:calc(100vw - 32px);box-sizing:border-box;'+
      'background:#0e3a3d;color:#fff;border-radius:999px;padding:6px 6px 6px 14px;font:500 12.5px system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.28)}'+
    '.vas-bar.idle{padding:0;background:none;box-shadow:none}'+
    '.vas-bar b{font-weight:700}.vas-bar .vas-sub{opacity:.75;white-space:nowrap}'+
    '.vas-bar .vas-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'+
    '.vas-btn{font:600 12px system-ui,-apple-system,"Segoe UI",sans-serif;border:0;border-radius:999px;padding:6px 12px;cursor:pointer;background:#fff;color:#0e3a3d;white-space:nowrap}'+
    '.vas-btn.ghost{background:rgba(255,255,255,.14);color:#fff}'+
    '.vas-bar.idle .vas-btn{background:#0e3a3d;color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.25)}'+
    '.vas-btn:focus-visible{outline:2px solid #8fe0d0;outline-offset:2px}'+
    '.vas-scrim{position:fixed;inset:0;z-index:9995;background:rgba(10,20,18,.45);display:flex;align-items:center;justify-content:center;padding:16px}'+
    '.vas-box{width:100%;max-width:440px;max-height:80vh;display:flex;flex-direction:column;background:#fff;color:#16201c;border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.25);padding:20px;gap:10px;box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}'+
    '.vas-box h2{margin:0;font:600 19px system-ui,-apple-system,"Segoe UI",sans-serif}'+
    '.vas-box p{margin:0;font-size:12.5px;line-height:1.5;color:#4a5550}'+
    '.vas-box input{font:inherit;font-size:14px;padding:8px 10px;border:1px solid #b8c2bd;border-radius:6px;outline:none}'+
    '.vas-box input:focus{border-color:#0d6a68}'+
    '.vas-list{overflow:auto;border:1px solid #dfe5e2;border-radius:8px;min-height:120px}'+
    '.vas-row{display:flex;justify-content:space-between;gap:10px;align-items:center;width:100%;text-align:left;font:inherit;font-size:13.5px;background:none;border:0;border-bottom:1px solid #edf1ef;padding:9px 11px;cursor:pointer;color:inherit}'+
    '.vas-row:hover,.vas-row:focus-visible{background:#eef6f4;outline:none}'+
    '.vas-role{font-size:11px;color:#5e6a65;white-space:nowrap}'+
    '.vas-msg{font-size:12.5px;color:#5e6a65;padding:12px}'+
    '.vas-err{font-size:12.5px;color:#9a2525}'+
    '.vas-foot{display:flex;justify-content:flex-end}'+
    '.vas-close{font:600 13px inherit;background:none;border:1px solid #cdd5d1;border-radius:8px;padding:7px 14px;cursor:pointer}'+
    '.vas-toast{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:9996;max-width:min(460px,calc(100vw - 32px));background:#0e3a3d;color:#fff;border-radius:10px;padding:10px 14px;font:500 12.5px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)}'+
    '@media(max-width:700px){.vas-bar .vas-sub{display:none}}';
  document.head.appendChild(s);
}
function toast(msg){
  if(!document.body)return;css();
  if(!toastEl){toastEl=document.createElement('div');toastEl.className='vas-toast';toastEl.setAttribute('role','status');document.body.appendChild(toastEl);}
  toastEl.textContent=msg;toastEl.hidden=false;clearTimeout(toast._t);toast._t=setTimeout(function(){toastEl.hidden=true;},4200);
}
function roleLabel(r){return LABEL[r]||r||'no role';}
function summary(u){
  var r=u.role,bits=[roleLabel(r)];
  if(!u.active)bits.push('inactive');
  else if(!has(r,R.farm_can_read))bits.push('no Land Cloud access');
  else{bits.push(has(r,R.farm_can_write)?'can edit':'view only');
    bits.push('Planner: '+(has(r,R.hp2_can_use)?'edit':has(r,R.hp2_can_read)?'view':'no'));}
  bits.push('saving is off');return bits.join(' · ');
}

function drawBar(){
  if(!document.body){document.addEventListener('DOMContentLoaded',drawBar,{once:true});return;}
  var show=real&&real.role==='admin';
  if(!show){if(bar){bar.remove();bar=null;}return;}
  css();
  if(!bar){bar=document.createElement('div');bar.className='vas-bar';bar.setAttribute('role','region');bar.setAttribute('aria-label','View Land Cloud as');document.body.appendChild(bar);
    bar.addEventListener('click',function(e){var a=e.target.closest('[data-vas]');if(!a)return;var k=a.getAttribute('data-vas');if(k==='pick')openPicker();else if(k==='exit')exit();});}
  if(active()){
    var u=state.user;bar.className='vas-bar';
    bar.innerHTML='<span class="vas-txt">Viewing as <b>'+esc(u.name)+'</b> <span class="vas-sub">'+esc(summary(u))+'</span></span>'+
      '<button type="button" class="vas-btn ghost" data-vas="pick">Switch…</button><button type="button" class="vas-btn" data-vas="exit">Exit</button>';
  }else{
    bar.className='vas-bar idle';
    bar.innerHTML='<button type="button" class="vas-btn" data-vas="pick" title="Staging only: see Land Cloud as another user (nothing is saved)">View Land Cloud as…</button>';
  }
}

function openPicker(){
  if(!HDR)return;css();
  var scrim=document.createElement('div');scrim.className='vas-scrim';
  scrim.innerHTML='<div class="vas-box" role="dialog" aria-modal="true" aria-labelledby="vas-h"><h2 id="vas-h">View Land Cloud as…</h2>'+
    '<p>Land Cloud reloads with this person’s role: sidebar, screens, edit buttons and Harvest Planner rights. Saving is off while you look. You still see the data your own login can read.</p>'+
    '<input type="search" placeholder="Search name, email or role" aria-label="Search users">'+
    '<div class="vas-list" role="listbox"><div class="vas-msg">Loading users…</div></div><div class="vas-err" role="alert"></div>'+
    '<div class="vas-foot"><button type="button" class="vas-close">Cancel</button></div></div>';
  document.body.appendChild(scrim);
  var inp=scrim.querySelector('input'),list=scrim.querySelector('.vas-list'),err=scrim.querySelector('.vas-err'),users=[];
  var rank=function(r){return r==='agronomy_admin'?0:r==='agronomy_viewer'?1:has(r,R.farm_can_read)?2:3;};
  function close(){document.removeEventListener('keydown',onKey,true);scrim.remove();}
  function onKey(e){if(e.key==='Escape'){e.stopPropagation();close();}}
  document.addEventListener('keydown',onKey,true);
  scrim.addEventListener('click',function(e){if(e.target===scrim||e.target.classList.contains('vas-close'))close();});
  function paint(){
    var t=inp.value.trim().toLowerCase();
    var rows=users.filter(function(u){return u.id!==(real&&real.id)&&(!t||((u.full_name||'')+' '+(u.email||'')+' '+u.role+' '+roleLabel(u.role)).toLowerCase().indexOf(t)>=0);})
      .sort(function(a,b){return rank(a.role)-rank(b.role)||String(a.full_name).localeCompare(String(b.full_name));});
    list.innerHTML=rows.length?'':'<div class="vas-msg">No matching active users.</div>';
    rows.forEach(function(u){var b=document.createElement('button');b.type='button';b.className='vas-row';b.setAttribute('role','option');
      var n=document.createElement('span');n.textContent=u.full_name||u.email;var r=document.createElement('span');r.className='vas-role';r.textContent=roleLabel(u.role);
      b.appendChild(n);b.appendChild(r);
      b.addEventListener('click',function(){err.textContent='';list.innerHTML='<div class="vas-msg">Opening Land Cloud as '+esc(u.full_name)+'…</div>';
        start(u.id).catch(function(e){err.textContent='Could not load this user: '+((e&&e.message)||'error');paint();});});
      list.appendChild(b);});
  }
  inp.addEventListener('input',paint);
  rest('users?select=id,full_name,email,role,active&active=eq.true&order=full_name').then(function(d){users=d||[];paint();inp.focus();},
    function(e){list.innerHTML='';err.textContent='Could not load users: '+((e&&e.message)||'error');});
}

if(state&&!active()){/* stored preview but someone else is signed in now */ if(tokenSub()){state=null;save(null);}}
window.LandCloudViewAs={active:active,exit:exit,user:function(){return active()?state.user:null;}};
})();
