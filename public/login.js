const form=document.getElementById('login-form'),err=document.getElementById('login-error'),btn=document.getElementById('login-btn');
document.getElementById('username').focus();
form.addEventListener('submit',async e=>{
  e.preventDefault();err.hidden=true;
  const username=form.username.value.trim(),password=form.password.value;
  if(!username||!password){err.textContent='Enter your username and password.';err.hidden=false;return;}
  btn.disabled=true;btn.textContent='Signing in…';
  try{
    const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(data.error||'Sign-in failed');
    location.replace('/');
  }catch(x){err.textContent=x.message;err.hidden=false;form.password.value='';form.password.focus();btn.disabled=false;btn.textContent='Sign in';}
});

// Installed-app support: cache the app shell for fast, reliable launches.
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {}));
