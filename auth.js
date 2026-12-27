/* Google sign-in (Supabase Auth) + cloud sync of the user's progress.
   - Guests can use the whole app; progress stays in localStorage.
   - Signed-in users get their progress saved in table public.user_state (one row per user, RLS-protected)
     and can use the AI feedback endpoint (/api/ai), which requires a valid session. */
(function(){
  const KEY='poprep.v1';
  const C=window.PO_CONFIG||{};
  const T={
    en:{signin:'Sign in with Google',signout:'Sign out',syncing:'Syncing…',synced:'Saved to your account',offline:'Sync failed – will retry',err:'Sign-in failed'},
    fr:{signin:'Se connecter avec Google',signout:'Se déconnecter',syncing:'Synchronisation…',synced:'Enregistré sur votre compte',offline:'Échec de synchro – nouvelle tentative',err:'Échec de la connexion'}
  };
  const lang=()=>{try{const l=JSON.parse(localStorage.getItem(KEY)||'{}').lang;if(l==='fr'||l==='en')return l;}catch(e){}return (navigator.language||'').toLowerCase().startsWith('fr')?'fr':'en';};
  const tr=k=>(T[lang()]||T.en)[k];
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  let sb=null,user=null,status='',pushT=null,busy=false;
  const ready=!!(window.supabase&&C.SUPABASE_URL&&C.SUPABASE_KEY);
  if(ready)sb=window.supabase.createClient(C.SUPABASE_URL,C.SUPABASE_KEY,{auth:{flowType:'pkce',detectSessionInUrl:true,persistSession:true,autoRefreshToken:true}});

  function render(){
    const el=document.getElementById('auth');if(!el)return;
    if(!ready){el.innerHTML='';return;}
    if(!user){
      el.innerHTML=`<button class="ghost authbtn" id="au-in"><svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-2.9-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg> ${esc(tr('signin'))}</button>`;
      document.getElementById('au-in').onclick=signIn;
    }else{
      const m=user.user_metadata||{};
      const name=m.full_name||m.name||user.email||'';
      el.innerHTML=`<span class="authuser" title="${esc(user.email||'')}">${m.avatar_url?`<img src="${esc(m.avatar_url)}" alt="" referrerpolicy="no-referrer">`:''}<span class="authname">${esc(name)}</span></span>
      <span class="authst" id="au-st">${esc(status)}</span><button class="ghost authbtn" id="au-out">${esc(tr('signout'))}</button>`;
      document.getElementById('au-out').onclick=signOut;
    }
  }
  function setStatus(s){status=s;const e=document.getElementById('au-st');if(e)e.textContent=s;}

  async function signIn(){
    const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname}});
    if(error)setStatus(tr('err'));
  }
  async function signOut(){
    await sb.auth.signOut();
    user=null;status='';render();
  }

  const readLocal=()=>{try{return JSON.parse(localStorage.getItem(KEY)||'null');}catch(e){return null;}};
  const isEmpty=s=>!s||(!Object.keys(s.cov||{}).length&&!(s.hist||[]).length&&!(s.stories||[]).length&&!Object.values(s.ans||{}).some(o=>o&&Object.keys(o).length));

  /* On sign-in: the newer side wins (by timestamp S.ts); an empty side never overwrites a non-empty one. */
  async function pull(){
    if(!user||busy)return;busy=true;
    try{
      setStatus(tr('syncing'));
      const {data,error}=await sb.from('user_state').select('data,updated_at').eq('user_id',user.id).maybeSingle();
      if(error)throw error;
      const local=readLocal();
      const cloud=data&&data.data;
      if(cloud&&!isEmpty(cloud)&&(isEmpty(local)||(cloud.ts||0)>(local.ts||0))){
        if(JSON.stringify(cloud)!==JSON.stringify(local)){
          localStorage.setItem(KEY,JSON.stringify(cloud));
          busy=false;location.reload();return;
        }
      }else if(local&&!isEmpty(local)){
        const {error:e2}=await sb.from('user_state').upsert({user_id:user.id,data:local});
        if(e2)throw e2;
      }
      setStatus(tr('synced'));
    }catch(e){setStatus(tr('offline'));}
    busy=false;
  }

  function schedule(S){
    if(!user)return;
    clearTimeout(pushT);
    pushT=setTimeout(async()=>{
      try{
        setStatus(tr('syncing'));
        const {error}=await sb.from('user_state').upsert({user_id:user.id,data:S});
        if(error)throw error;
        setStatus(tr('synced'));
      }catch(e){setStatus(tr('offline'));}
    },2000);
  }

  async function token(){
    if(!sb)return null;
    const {data}=await sb.auth.getSession();
    return data&&data.session?data.session.access_token:null;
  }

  async function init(){
    render();
    if(!ready)return;
    const {data}=await sb.auth.getSession();
    user=data&&data.session?data.session.user:null;
    // clean OAuth params from the URL
    if(location.search.includes('code=')||location.hash.includes('access_token')){history.replaceState(null,'',location.pathname+(location.hash.startsWith('#/')||/^#[a-z]+$/i.test(location.hash)?location.hash:''));}
    render();
    if(user)pull();
    sb.auth.onAuthStateChange((ev,session)=>{
      const was=user&&user.id;user=session?session.user:null;render();
      if(user&&(!was||was!==user.id)&&ev==='SIGNED_IN')pull();
    });
  }

  window.PoCloud={render,schedule,token,get user(){return user;},get ready(){return ready;}};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
