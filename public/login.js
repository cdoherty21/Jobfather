const form=document.getElementById('login-form'),err=document.getElementById('login-error'),btn=document.getElementById('login-btn');
const mfa=document.getElementById('mfa-form'),mfaErr=document.getElementById('mfa-error'),mfaBtn=document.getElementById('mfa-btn');
let challenge=null;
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
  if(!username||!password){err.textContent='Enter your email and password.';err.hidden=false;return;}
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

// ---------- Create account / forgot password / reset or set password ----------
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const show=(mode,title,sub)=>{
  for(const id of ['login-form','signup-form','forgot-form','reset-form'])$(id).hidden=id!==mode+'-form';
  $('auth-title').textContent=title;$('auth-sub').textContent=sub;
  document.querySelector('[data-mode="login"]').hidden=mode!=='login';document.querySelector('[data-mode="other"]').hidden=mode==='login';
};
const done=(title,text)=>{for(const id of ['login-form','signup-form','forgot-form','reset-form','mfa-form'])$(id).hidden=true;$('auth-title').textContent=title;$('auth-sub').textContent='';const d=$('auth-done');d.textContent=text;d.hidden=false;};
const failed=(id,x)=>{const e=$(id);e.textContent=x.message;e.hidden=false;};
const busy=(b,on,label)=>{b.disabled=on;if(label)b.textContent=label;};
if(params.has('signup')){show('signup','Create your account','For Garbage Gladiators team members. An owner approves new accounts before you can sign in.');$('su-name').focus();}
else if(params.has('forgot')){show('forgot','Forgot your password?','Enter the email you sign in with. We’ll email you a link to choose a new password.');$('fp-email').focus();}
else if(params.get('reset')||params.get('invite')){
  const token=params.get('reset')||params.get('invite');
  show('reset','Choose a new password','');
  fetch('/api/auth/link?token='+encodeURIComponent(token)).then(r=>r.json()).then(i=>{
    if(!i.valid){done('Link expired','This link has expired or was already used. Ask for a new one from the sign-in page (Forgot password?).');return;}
    $('auth-title').textContent=i.purpose==='invite'?'Welcome'+(i.name?', '+i.name.split(' ')[0]:'')+'!':'Choose a new password';
    $('auth-sub').textContent=(i.purpose==='invite'?'Choose a password for your account (':'Resetting the password for ')+i.email+(i.purpose==='invite'?').':'.');
    $('rp-password').focus();
  }).catch(()=>{});
  $('reset-form').addEventListener('submit',async e=>{
    e.preventDefault();$('reset-error').hidden=true;
    const pw=$('rp-password').value;if(pw!==$('rp-confirm').value)return failed('reset-error',new Error('The passwords don’t match.'));
    busy($('reset-btn'),true,'Saving…');
    try{await post('/api/auth/reset',{token,password:pw});history.replaceState(null,'','/login');show('login','Password saved','Sign in with your email and new password.');$('username').focus();}
    catch(x){failed('reset-error',x);}finally{busy($('reset-btn'),false,'Save password');}
  });
}
else $('username').focus();
$('signup-form').addEventListener('submit',async e=>{
  e.preventDefault();$('signup-error').hidden=true;
  if($('su-password').value!==$('su-confirm').value)return failed('signup-error',new Error('The passwords don’t match.'));
  busy($('signup-btn'),true,'Creating…');
  try{const r=await post('/api/auth/signup',{name:$('su-name').value.trim(),email:$('su-email').value.trim(),password:$('su-password').value});done('Account requested',r.message);}
  catch(x){failed('signup-error',x);}finally{busy($('signup-btn'),false,'Create account');}
});
$('forgot-form').addEventListener('submit',async e=>{
  e.preventDefault();$('forgot-error').hidden=true;
  const email=$('fp-email').value.trim();if(!email)return failed('forgot-error',new Error('Enter your email.'));
  busy($('forgot-btn'),true,'Sending…');
  try{const r=await post('/api/auth/forgot',{email});done('Check your email',r.message+' Didn’t get it? Check spam, or ask an owner to reset it from Settings → Team.');}
  catch(x){failed('forgot-error',x);}finally{busy($('forgot-btn'),false,'Email me a reset link');}
});

// Installed-app support: cache the app shell for fast, reliable launches.
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {}));
