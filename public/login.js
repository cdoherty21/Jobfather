const form=document.getElementById('login-form'),err=document.getElementById('login-error'),btn=document.getElementById('login-btn');
const mfa=document.getElementById('mfa-form'),mfaErr=document.getElementById('mfa-error'),mfaBtn=document.getElementById('mfa-btn');
let challenge=null;
document.getElementById('username').focus();
async function post(url,body){
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(data.error||'Sign-in failed'),{status:r.status});
  return data;
}
function showPassword(message){
  challenge=null;mfa.hidden=true;form.hidden=false;form.password.value='';btn.disabled=false;btn.textContent='Sign in';
  if(message){err.textContent=message;err.hidden=false;}
  form.password.focus();
}
form.addEventListener('submit',async e=>{
  e.preventDefault();err.hidden=true;
  const username=form.username.value.trim(),password=form.password.value;
  if(!username||!password){err.textContent='Enter your username and password.';err.hidden=false;return;}
  btn.disabled=true;btn.textContent='Signing in…';
  try{
    const data=await post('/api/auth/login',{username,password});
    if(data.mfaRequired){challenge=data.challenge;form.hidden=true;mfa.hidden=false;mfaErr.hidden=true;mfa.code.value='';mfa.code.focus();return;}
    location.replace('/');
  }catch(x){err.textContent=x.message;err.hidden=false;form.password.value='';form.password.focus();btn.disabled=false;btn.textContent='Sign in';}
});
mfa.addEventListener('submit',async e=>{
  e.preventDefault();mfaErr.hidden=true;
  const code=mfa.code.value.trim();
  if(!code){mfaErr.textContent='Enter the code from your authenticator app.';mfaErr.hidden=false;return;}
  mfaBtn.disabled=true;mfaBtn.textContent='Checking…';
  try{await post('/api/auth/mfa',{challenge,code});location.replace('/');}
  catch(x){
    // An expired or locked challenge means starting again from the password.
    if(x.status===429||/again/.test(x.message))return showPassword(x.message);
    mfaErr.textContent=x.message;mfaErr.hidden=false;mfa.code.value='';mfa.code.focus();
  }finally{mfaBtn.disabled=false;mfaBtn.textContent='Verify';}
});
document.getElementById('mfa-back').addEventListener('click',()=>showPassword());

// Installed-app support: cache the app shell for fast, reliable launches.
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {}));
