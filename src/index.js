// Entry point: public routes, session auth, then the signed-in app and API.
import {mfaStatus,mfaSetup,mfaEnable,mfaDisable,completeChallenge} from './mfa.js';
import {exportData} from './backup.js';
import {deleteUser} from './auth.js';
import {hubRequest,createHubLink,hubLinkStatus,revokeHubLinks,sendQuote,reviseQuote,quoteActivity,deliveryOptions,getHubSettings,saveHubSettings} from './hub.js';
import {listNotifications,markNotificationsRead} from './notify.js';
import {listRules,saveRule,listRuns,decideRun,automationsTick,automationsScheduled,listTasks,saveTask} from './automations.js';
import {emailClient,clientEmails,setPreferences,preferences,unsubscribe,audience,listCampaigns,saveCampaign,campaignDetail,sendCampaign,cancelCampaign,processCampaigns,reviewSettings,saveReviewSettings,reviewCandidates,reviewHistory,requestReview,referralReport} from './marketing.js';
import {dashboard,saveGoals,runReport,reportCsv,briefing,REPORTS} from './reports.js';
import {listCatalog,saveCatalogItem,addCatalogLines,quoteCatalogCost,setCatalogImage,catalogImage,listFields,saveField,getValues,setValues} from './catalog.js';
import {search} from './search.js';
import {bookingSettings,saveBooking} from './booking.js';
import {syncReplies,inbox,markRead,replyTo} from './inbox.js';
import {clientSummary,saveClientNotes} from './records.js';
import {listCrews,saveCrew,assignCrew,listTimeOff,addTimeOff,decideTimeOff,deleteTimeOff,jobConflicts,rangeConflicts,availability} from './dispatch.js';
import {taxSettings,saveTaxSettings,setAutopay,chargeSavedCard,refundPayment,reconcile,receiptDocument} from './payments.js';
import {businessInsights,revenueStats} from './business.js';
import {getFeatures,saveFeatures,moduleBlocked,disabledModules} from './features.js';
import {runScheduled,logError,usage,listErrors,clearErrors,retention,saveRetention} from './ops.js';
import {getNumbering,saveNumbering} from './numbers.js';
import {notificationPrefs,saveNotificationPrefs} from './notify.js';
import {listSites,saveSite,junkSettings,saveJunkSettings,listVehicles,saveVehicle,listMaintenance,addMaintenance,listItems,saveItem,addStarterItems,estimateJob,attachEstimate,getInventory,saveInventory,jobJunk,setJobVehicle,setReceipt,getReceipt} from './junk.js';
import {sendInvoice,uninvoicedJobs,batchInvoice,deleteLineItem,deleteQuote} from './billing.js';
import * as DEL from './deletions.js';
import {listTemplates,saveTemplate,STARTER,jobForms,attachForm,saveForm,incompleteRequired,listPhotos,addPhoto,photoFile,deletePhoto,storageUsage} from './forms.js';
import {createSeries,getSeries,listSeries,stopSeries,seriesScheduled,dayRoute,notifyReschedule} from './schedule.js';
import {levelOf,crewAllowed,teamMembers,jobCrew,setJobCrew,timeStatus,clockIn,clockOut,listEntries,addEntry,updateEntry,deleteEntry,approveEntries,exportEntries,jobLabor,crewJobs,crewJob,crewJobStatus,crewExpense,setLocationConsent} from './team.js';
import * as ER from './emailrequests.js';
import * as ACCOUNTS from './accounts.js';
import {backfillAddresses} from './address.js';
import * as DRIVE from './drive.js';
import {pushKey,subscribe as pushSubscribe,unsubscribe as pushUnsubscribe,status as pushStatus,testPush,pushPending} from './webpush.js';
import {dataApi,headers} from './worker.js';
import {audit,currentUser,login,logout,changePassword,updateAccount,listUsers,createUser,updateUser} from './auth.js';
import {stripeMaintenance,retirePayLink,customerOrigin,stripeStatus,connectStripe,disconnectStripe,payLink,payPage,payCheckout,stripeWebhook} from './stripe.js';
import {qbStatus,saveQbConfig,qbStart,qbCallback,qbDisconnect,qbItems,qbAccounts,saveQbOptions,qbSync,qbRetry,qbScheduled} from './quickbooks.js';
import {calendarUrl,calendarFeed} from './calendar.js';
import {googleStatus,saveGoogleConfig,saveGoogleOptions,googleStart,googleCallback,googleDisconnect,googleSync,googleRetry,googleScheduled,rememberOrigin} from './google.js';
import {intakeStatus,rotateIntakeKey,websiteIntake,testIntake,findClientMatches} from './intake.js';
import {importClients} from './clientimport.js';
import {importJobs} from './jobimport.js';
import {ensureSchema} from './selfmigrate.js';
import {handleWebhook,commsApi,commsScheduled,afterMutation} from './comms/routes.js';
import {getCompany,saveCompany,addressSearch,quoteDocument,invoiceDocument,setLogo,logoResponse,themeResponse} from './documents.js';

// Twilio's browser calling SDK (served from /vendor) talks to Twilio over secure websockets and plays ringtones.
const CSP="default-src 'self'; connect-src 'self' https://*.twilio.com wss://*.twilio.com; media-src 'self' blob: https://sdk.twilio.com https://media.twiliocdn.com; img-src 'self' data: blob: https://tile.openstreetmap.org; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const json=(body,status=200,extra={})=>Response.json(body,{status,headers:{...headers,...extra}});
const PUBLIC_ASSETS=new Set(['/hub.js','/login','/login.html','/login.js','/style.css','/logo.webp','/mark.webp','/icon.png','/apple-touch-icon.png','/favicon.ico','/gg-logo.png','/gg-touch-icon.png','/gg-favicon.ico','/manifest.webmanifest','/sw.js','/icon-192.png','/icon-512.png','/icon-maskable-512.png']);
const CUSTOMER_ASSETS=new Set(['/hub.js','/style.css','/gg-logo.png','/gg-touch-icon.png','/gg-favicon.ico']);

async function asset(request,env,path){
 const url=new URL(request.url);if(path)url.pathname=path;
 const res=await env.ASSETS.fetch(new Request(url,request));
 const h=new Headers(res.headers);for(const [k,v] of Object.entries(headers))h.set(k,v);h.set('Content-Security-Policy',CSP);
 return new Response(res.body,{status:res.status,headers:h});
}
const sameOrigin=(request,url)=>request.headers.get('Origin')===url.origin;
const jsonBody=request=>request.headers.get('Content-Type')?.startsWith('application/json');
const redirect=(location,extra={})=>new Response(null,{status:302,headers:{Location:location,'Cache-Control':'no-store',...extra}});

async function integrations(env,origin){
 const [stripe,quickbooks,calendar,google]=await Promise.all([stripeStatus(env),qbStatus(env,origin),calendarUrl(env,origin),googleStatus(env,origin)]);
 return {stripe,quickbooks,calendar:{url:calendar},google,encryption:!!env.APP_ENCRYPTION_KEY};
}

// After any change: customer texts (phone automations) and the automation engine.
async function afterAll(env){
 await afterMutation(env).catch(e=>console.error('comms',e));
 await automationsTick(env).catch(e=>console.error('automations',e));
 await pushPending(env).catch(e=>console.error('push',e));
}
const background=(ctx,p)=>{if(ctx?.waitUntil)ctx.waitUntil(p);else return p;};

async function route(request,env,ctx){
 const url=new URL(request.url),path=url.pathname,method=request.method,origin=url.origin;
 if(path==='/health'&&method==='GET')return json({service:'Jobfather',status:'ok'});
 if(!env.DB)return json({error:'Database not configured'},503);

 // On the customer-facing domain only payment pages exist; nothing reveals the internal app.
 const cust=customerOrigin(env);
 if(cust&&origin===cust&&!/^\/pay\/[A-Za-z0-9_-]+(\/checkout)?$/.test(path)&&!path.startsWith('/hub/')&&!path.startsWith('/u/')&&!path.startsWith('/brand/')){
  if(CUSTOMER_ASSETS.has(path)&&['GET','HEAD'].includes(method))return asset(request,env);
  return new Response('Not found',{status:404,headers:{'Content-Type':'text/plain; charset=utf-8','X-Robots-Tag':'noindex'}});
 }
 // Public, unauthenticated routes.
 // Company logo and brand color: shown to customers on hub, documents, emails and payment pages.
 if(path==='/brand/logo'&&['GET','HEAD'].includes(method))return logoResponse(env);
 if(path==='/brand/theme.css'&&['GET','HEAD'].includes(method))return themeResponse(env);
 if(path==='/webhooks/stripe'&&method==='POST'){const r=await stripeWebhook(request,env);await background(ctx,afterAll(env));return r;}
 if(path==='/intake/website'&&method==='POST')return websiteIntake(request,env);
 // Customer Hub: secured by the unguessable, expiring link token (and same-origin checks on form posts).
 // Email unsubscribe (link in marketing emails; supports one-click POST from mail apps).
 let um=/^\/u\/([A-Za-z0-9_-]+)$/.exec(path);
 if(um&&['GET','POST'].includes(method))return unsubscribe(request,env,um[1]);
 if(path.startsWith('/hub/')&&['GET','POST'].includes(method)){const r=await hubRequest(request,env,url);await background(ctx,afterAll(env));return r;}
 // Phone provider webhooks and media: verified by signature (or unguessable token), not by session.
 if(path.startsWith('/twilio/'))return handleWebhook(request,env,ctx);
 let m=/^\/calendar\/([A-Za-z0-9_-]+)\.ics$/.exec(path);
 if(m&&method==='GET')return calendarFeed(env,origin,m[1]);
 m=/^\/pay\/([A-Za-z0-9_-]+)$/.exec(path);
 if(m&&method==='GET')return payPage(env,m[1],url);
 m=/^\/pay\/([A-Za-z0-9_-]+)\/checkout$/.exec(path);
 if(m&&method==='POST'){if(!sameOrigin(request,url))return new Response('Forbidden',{status:403});return payCheckout(env,m[1],origin);}
 if(PUBLIC_ASSETS.has(path)&&['GET','HEAD'].includes(method)){
  if(path==='/login'||path==='/login.html'){if(await currentUser(request,env))return redirect('/');return asset(request,env,'/login.html');}
  return asset(request,env);
 }
 if(path==='/api/auth/login'&&method==='POST'){
  if(!sameOrigin(request,url)||!jsonBody(request))return json({error:'Invalid request'},403);
  const r=await login(request,env);
  if(r.mfaRequired)return json({mfaRequired:true,challenge:r.challenge});
  return json({user:r.user},200,{'Set-Cookie':r.cookie});
 }
 // Self sign-up, forgot password and the reset/invite link: no session needed (same-site JSON requests only).
 if(['/api/auth/signup','/api/auth/forgot','/api/auth/reset'].includes(path)&&method==='POST'){
  if(!sameOrigin(request,url)||!jsonBody(request))return json({error:'Invalid request'},403);
  if(path==='/api/auth/signup')return json(await ACCOUNTS.signup(request,env));
  if(path==='/api/auth/forgot')return json(await ACCOUNTS.forgotPassword(request,env,origin));
  return json(await ACCOUNTS.resetPassword(request,env));
 }
 if(path==='/api/auth/link'&&method==='GET')return json(await ACCOUNTS.linkInfo(env,url));
 if(path==='/api/auth/mfa'&&method==='POST'){
  if(!sameOrigin(request,url)||!jsonBody(request))return json({error:'Invalid request'},403);
  const r=await completeChallenge(env,await request.json().catch(()=>({})));return json({user:r.user},200,{'Set-Cookie':r.cookie});
 }

 // Everything below requires a signed-in user.
 const user=await currentUser(request,env);
 if(!user)return path.startsWith('/api/')?json({error:'Signed out',signedOut:true},401):redirect('/login');
 if(!['GET','HEAD','POST','PATCH'].includes(method))return json({error:'Method not allowed'},405);
 if(method==='POST'||method==='PATCH'){if(!sameOrigin(request,url)||(path.startsWith('/api/')&&!jsonBody(request)))return json({error:'Invalid request origin or content type'},403);}

 // Crew accounts: only their assigned jobs and their own time. Enforced here, not just hidden in the app.
 if(levelOf(user)==='crew'){
  if(path.startsWith('/api/')){if(!crewAllowed(path,method))return json({error:'Your crew account can’t open this. Ask an owner or office manager.'},403);}
  else if(!['GET','HEAD'].includes(method)||/^\/(print|oauth)\//.test(path))return json({error:'Not available for crew accounts'},403);
 }
 // Switched-off modules (Settings → Features) are refused on the server, not just hidden.
 if(path.startsWith('/api/')){const off=await moduleBlocked(env,path);if(off)return json({error:'This feature is turned off. An owner can turn it on in Settings → Features.',featureOff:off},404);}
 if(path==='/oauth/quickbooks/start'&&method==='GET')return redirect(await qbStart(env,origin));
 if(path==='/oauth/quickbooks/callback'&&method==='GET'){
  try{await qbCallback(env,origin,url,user);return redirect('/#/settings/integrations?qb=connected');}
  catch(e){return redirect('/#/settings/integrations?qb_error='+encodeURIComponent(e.message));}
 }
 if(path==='/oauth/google/start'&&method==='GET'){if(user.role!=='owner')return json({error:'Owners only'},403);return redirect(await googleStart(env,origin,{replies:url.searchParams.get('replies')==='1',drive:url.searchParams.get('drive')==='1'}));}
 if(path==='/oauth/google/callback'&&method==='GET'){
  try{await googleCallback(env,origin,url,user);await googleSync(env,origin).catch(()=>{});return redirect('/#/settings/integrations?google=connected');}
  catch(e){return redirect('/#/settings/integrations?google_error='+encodeURIComponent(e.message));}
 }
 m=/^\/print\/receipt\/([^/]+)$/.exec(path);
 if(m&&method==='GET')return receiptDocument(env,decodeURIComponent(m[1]));
 m=/^\/print\/(quote|invoice)\/([^/]+)$/.exec(path);
 if(m&&method==='GET'){const id=decodeURIComponent(m[2]);return m[1]==='quote'?quoteDocument(env,id):invoiceDocument(env,id,origin);}
 if(!path.startsWith('/api/')){if(!['GET','HEAD'].includes(method))return json({error:'Method not allowed'},405);return asset(request,env);}

 // Sign-out also clears this browser's cached app files and storage, so a shared device keeps nothing.
 if(path==='/api/auth/logout'&&method==='POST')return json({ok:true},200,{'Set-Cookie':await logout(request,env),'Clear-Site-Data':'"cache", "storage"'});
 if(path==='/api/account/mfa'&&method==='GET')return json(await mfaStatus(env,user));
 if(path==='/api/account/mfa/setup'&&method==='POST')return json(await mfaSetup(env,user));
 if(path==='/api/account/mfa/enable'&&method==='POST')return json(await mfaEnable(env,user,await request.json()));
 if(path==='/api/account/mfa/disable'&&method==='POST'){await mfaDisable(env,user,await request.json());return json({ok:true});}
 m=/^\/api\/users\/([0-9a-f-]{36})\/mfa-reset$/.exec(path);
 if(m&&method==='POST'){await mfaDisable(env,user,{targetUserId:m[1]});return json({ok:true});}
 if(path==='/api/admin/export'&&method==='GET')return exportData(env,user);
 if(path==='/api/auth/me'&&method==='GET'){const co=await getCompany(env);return json({...user,featuresOff:await disabledModules(env),companyName:co.name,taxOn:levelOf(user)!=='crew'&&(await taxSettings(env)).enabled});}
 if(path==='/api/account'&&method==='PATCH'){await updateAccount(request,env,user);return json({ok:true});}
 if(path==='/api/account/password'&&method==='POST'){await changePassword(request,env,user);return json({ok:true});}
 if(path==='/api/users'&&method==='GET')return json(await listUsers(env,user));
 if(path==='/api/users'&&method==='POST')return json(await createUser(request,env,user,origin),201);
 m=/^\/api\/users\/([0-9a-f-]{36})\/(link|decide|delete)$/.exec(path);
 if(m&&method==='POST'){const b=await request.json();if(m[2]==='delete')return json(await deleteUser(env,user,m[1]));return json(m[2]==='link'?await ACCOUNTS.sendLink(env,user,m[1],b,origin):await ACCOUNTS.decideSignup(env,user,m[1],b));}
 m=/^\/api\/users\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH'){await updateUser(request,env,user,m[1]);return json({ok:true});}
 if(path==='/api/audit'&&method==='GET'){if(user.role!=='owner')return json({error:'Owners only'},403);return json((await env.DB.prepare('SELECT a.action,a.detail,a.created_at,u.username FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 100').all()).results);}

 if(path==='/api/notifications'&&method==='GET')return json(await listNotifications(env,user));
 if(path==='/api/notifications/read'&&method==='POST'){await markNotificationsRead(env,user);return json({ok:true});}
 if(path==='/api/hub/settings'&&method==='GET')return json(await getHubSettings(env));
 if(path==='/api/hub/settings'&&method==='POST')return json(await saveHubSettings(env,user,await request.json()));
 if(path==='/api/hub/delivery-options'&&method==='GET')return json(await deliveryOptions(env));
 m=/^\/api\/customers\/([^/]+)\/hub(-link|-revoke)?$/.exec(path);
 if(m){const cid=decodeURIComponent(m[1]);
  if(!m[2]&&method==='GET')return json(await hubLinkStatus(env,cid));
  if(m[2]==='-link'&&method==='POST'){const r=await createHubLink(env,user,cid,origin);await audit(env.DB,user.id,'hub.link_created',cid);return json(r,201);}
  if(m[2]==='-revoke'&&method==='POST')return json(await revokeHubLinks(env,user,cid));
 }
 m=/^\/api\/quotes\/([^/]+)\/(send|revise|activity)$/.exec(path);
 if(m){const qid=decodeURIComponent(m[1]);
  if(m[2]==='activity'&&method==='GET')return json(await quoteActivity(env,qid));
  if(m[2]==='revise'&&method==='POST')return json(await reviseQuote(env,user,qid));
  if(m[2]==='send'&&method==='POST'){
   const b=await request.json().catch(()=>({}));
   const r=await sendQuote(env,user,origin,qid,{sms:b.sms===true,email:b.email===true,message:b.message});
   const comms=afterAll(env);if(ctx?.waitUntil)ctx.waitUntil(comms);else await comms;
   return json(r);
  }
 }
 // Team, assignments and timesheets
 if(path==='/api/team/members'&&method==='GET')return json(await teamMembers(env,user));
 if(path==='/api/time/status'&&method==='GET')return json(await timeStatus(env,user));
 if(path==='/api/time/clock-in'&&method==='POST')return json(await clockIn(env,user,await request.json()));
 if(path==='/api/time/clock-out'&&method==='POST')return json(await clockOut(env,user,await request.json()));
 if(path==='/api/time/location-consent'&&method==='POST')return json(await setLocationConsent(env,user,await request.json()));
 if(path==='/api/push/key'&&method==='GET')return json(await pushKey(env,origin));
 if(path==='/api/push/status'&&method==='GET')return json(await pushStatus(env,user));
 if(path==='/api/push/subscribe'&&method==='POST')return json(await pushSubscribe(env,user,await request.json(),origin,request.headers.get('User-Agent')));
 if(path==='/api/push/unsubscribe'&&method==='POST')return json(await pushUnsubscribe(env,user,await request.json()));
 if(path==='/api/push/test'&&method==='POST')return json(await testPush(env,user));
 if(path==='/api/time/jobs'&&method==='GET'){const {timeJobs}=await import('./team.js');return json(await timeJobs(env,user));}
 if(path==='/api/time/entries'&&method==='GET')return json(await listEntries(env,user,url));
 if(path==='/api/time/entries'&&method==='POST')return json(await addEntry(env,user,await request.json()),201);
 if(path==='/api/time/approve'&&method==='POST')return json(await approveEntries(env,user,await request.json()));
 if(path==='/api/time/export'&&method==='GET')return exportEntries(env,user,url);
 m=/^\/api\/time\/entries\/([0-9a-f-]{36})(\/delete)?$/.exec(path);
 if(m&&method==='PATCH'&&!m[2])return json(await updateEntry(env,user,m[1],await request.json()));
 if(m&&method==='POST'&&m[2]){await deleteEntry(env,user,m[1]);return json({ok:true});}
 m=/^\/api\/jobs\/([^/]+)\/(crew|labor)$/.exec(path);
 if(m){const jid=decodeURIComponent(m[1]);
  if(m[2]==='crew'&&method==='GET')return json(await jobCrew(env,user,jid));
  if(m[2]==='crew'&&method==='POST')return json(await setJobCrew(env,user,jid,await request.json()));
  if(m[2]==='labor'&&method==='GET')return json(await jobLabor(env,user,jid));
 }
 if(path==='/api/crew/jobs'&&method==='GET')return json(await crewJobs(env,user));
 m=/^\/api\/crew\/jobs\/([^/]+)(\/status|\/expenses)?$/.exec(path);
 if(m){const jid=decodeURIComponent(m[1]);
  if(!m[2]&&method==='GET')return json(await crewJob(env,user,jid));
  if(m[2]==='/status'&&method==='POST'){const b=await request.json();if(b?.status==='completed'){const left=await incompleteRequired(env,jid);if(left.length)return json({error:'Finish the required checklist first: '+left.join(', ')},409);}const r=await crewJobStatus(env,user,jid,b);const comms=afterAll(env);if(ctx?.waitUntil)ctx.waitUntil(comms);else await comms;return json(r);}
  if(m[2]==='/expenses'&&method==='POST')return json(await crewExpense(env,user,jid,await request.json()),201);
 }
 // Crews, time off, availability and conflicts
 if(path==='/api/crews'&&method==='GET')return json(await listCrews(env,user,{all:url.searchParams.get('all')==='1'}));
 if(path==='/api/crews'&&method==='POST')return json(await saveCrew(env,user,null,await request.json()),201);
 m=/^\/api\/crews\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveCrew(env,user,m[1],await request.json()));
 m=/^\/api\/jobs\/([^/]+)\/(assign-crew|conflicts)$/.exec(path);
 if(m&&m[2]==='assign-crew'&&method==='POST')return json(await assignCrew(env,user,decodeURIComponent(m[1]),await request.json()));
 if(m&&m[2]==='conflicts'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await jobConflicts(env,decodeURIComponent(m[1])));}
 if(path==='/api/time-off'&&method==='GET')return json(await listTimeOff(env,user,url));
 if(path==='/api/time-off'&&method==='POST')return json(await addTimeOff(env,user,await request.json()),201);
 m=/^\/api\/time-off\/([0-9a-f-]{36})(\/delete)?$/.exec(path);
 if(m&&!m[2]&&method==='POST')return json(await decideTimeOff(env,user,m[1],await request.json()));
 if(m&&m[2]&&method==='POST')return json(await deleteTimeOff(env,user,m[1]));
 if(path==='/api/schedule/conflicts'&&method==='GET')return json(await rangeConflicts(env,user,url));
 if(path==='/api/schedule/availability'&&method==='GET')return json(await availability(env,user,url));
 // Scheduling: recurring series and day routes (office and owners)
 if(path.startsWith('/api/series')||path==='/api/schedule/route'){
  if(levelOf(user)==='crew')return json({error:'Not available for crew accounts'},403);
  if(path==='/api/schedule/route'&&method==='GET')return json(await dayRoute(env,user,url));
  if(path==='/api/series'&&method==='GET')return json(await listSeries(env,url));
  if(path==='/api/series'&&method==='POST')return json(await createSeries(env,user,await request.json()),201);
  m=/^\/api\/series\/([0-9a-f-]{36})(\/stop)?$/.exec(path);
  if(m&&!m[2]&&method==='GET')return json(await getSeries(env,m[1]));
  if(m&&m[2]&&method==='POST'){const b=await request.json().catch(()=>({}));return json(await stopSeries(env,user,m[1],{removeFuture:b.removeFuture!==false}));}
 }
 // Automations & tasks
 if(path.startsWith('/api/automations')&&levelOf(user)==='crew')return json({error:'Not available for crew accounts'},403);
 if(path==='/api/automations'&&method==='GET')return json(await listRules(env));
 if(path==='/api/automations'&&method==='POST')return json(await saveRule(env,user,null,await request.json()),201);
 if(path==='/api/automations/runs'&&method==='GET')return json(await listRuns(env,url));
 m=/^\/api\/automations\/runs\/([0-9a-f-]{36})\/(approve|skip|retry)$/.exec(path);
 if(m&&method==='POST')return json(await decideRun(env,user,m[1],m[2]));
 m=/^\/api\/automations\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveRule(env,user,m[1],await request.json()));
 if(path==='/api/tasks'&&method==='GET')return json(await listTasks(env,user,url));
 if(path==='/api/tasks'&&method==='POST')return json(await saveTask(env,user,null,await request.json()),201);
 m=/^\/api\/tasks\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveTask(env,user,m[1],await request.json()));
 // Communications & marketing
 m=/^\/api\/customers\/([^/]+)\/(email|emails|preferences)$/.exec(path);
 if(m){const cid=decodeURIComponent(m[1]);
  if(m[2]==='email'&&method==='POST')return json(await emailClient(env,user,cid,await request.json(),origin),201);
  if(m[2]==='emails'&&method==='GET')return json(await clientEmails(env,user,cid));
  if(m[2]==='preferences'&&method==='GET')return json(await preferences(env,user,cid));
  if(m[2]==='preferences'&&method==='POST')return json(await setPreferences(env,user,cid,await request.json()));
 }
 m=/^\/api\/comms\/conversations\/([0-9a-f-]{36})\/assign$/.exec(path);
 if(m&&method==='POST'){
  const {requireComm}=await import('./comms/core.js');await requireComm(env,user,'agent');
  const b=await request.json();const uid=b.userId||null;
  if(uid&&!await env.DB.prepare('SELECT 1 FROM users WHERE id=? AND disabled=0').bind(uid).first())return json({error:'Unknown team member'},400);
  const r=await env.DB.prepare('UPDATE comm_conversations SET assigned_to=? WHERE id=?').bind(uid,m[1]).run();
  if(!r.meta.changes)return json({error:'Conversation not found'},404);
  if(uid&&uid!==user.id){const {notify}=await import('./notify.js');await notify(env,{userId:uid,kind:'conversation',title:'A conversation was assigned to you',link:'#/comms/'+m[1],dedupeKey:'conv:'+m[1]+':'+uid+':'+Date.now()});}
  return json({ok:true});
 }
 if(path==='/api/marketing/audience'&&method==='POST'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await audience(env,await request.json()));}
 if(path==='/api/marketing/campaigns'&&method==='GET')return json(await listCampaigns(env,user));
 if(path==='/api/marketing/campaigns'&&method==='POST')return json(await saveCampaign(env,user,null,await request.json()),201);
 m=/^\/api\/marketing\/campaigns\/([0-9a-f-]{36})(\/send|\/cancel)?$/.exec(path);
 if(m&&!m[2]&&method==='GET')return json(await campaignDetail(env,user,m[1]));
 if(m&&!m[2]&&method==='PATCH')return json(await saveCampaign(env,user,m[1],await request.json()));
 if(m&&m[2]==='/send'&&method==='POST')return json(await sendCampaign(env,user,m[1],await request.json(),origin));
 if(m&&m[2]==='/cancel'&&method==='POST')return json(await cancelCampaign(env,user,m[1]));
 if(path==='/api/marketing/reviews'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);const [settings,candidates,history]=await Promise.all([reviewSettings(env),reviewCandidates(env,user),reviewHistory(env,user)]);return json({settings,candidates,history});}
 if(path==='/api/marketing/reviews'&&method==='POST')return json(await requestReview(env,user,await request.json(),origin));
 if(path==='/api/marketing/reviews/settings'&&method==='POST')return json(await saveReviewSettings(env,user,await request.json()));
 if(path==='/api/marketing/referrals'&&method==='GET')return json(await referralReport(env,user));
 // Reports & dashboard
 if(path==='/api/insights/dashboard'&&method==='GET')return json(await dashboard(env,user,url));
 if(path==='/api/insights/briefing'&&method==='GET')return json(await briefing(env,user,url));
 if(path==='/api/insights/goals'&&method==='POST')return json(await saveGoals(env,user,await request.json()));
 if(path==='/api/reports'&&method==='GET')return json(REPORTS);
 m=/^\/api\/reports\/([a-z]+)(\.csv)?$/.exec(path);
 if(m&&method==='GET')return m[2]?reportCsv(env,user,m[1],url):json(await runReport(env,user,m[1],url));
 // Catalog & custom fields
 if(path==='/api/catalog'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await listCatalog(env,url));}
 if(path==='/api/catalog'&&method==='POST')return json(await saveCatalogItem(env,user,null,await request.json()),201);
 if(path==='/api/catalog/add-lines'&&method==='POST')return json(await addCatalogLines(env,user,await request.json()));
 m=/^\/api\/catalog\/([0-9a-f-]{36})(\/image)?$/.exec(path);
 if(m&&!m[2]&&method==='PATCH')return json(await saveCatalogItem(env,user,m[1],await request.json()));
 if(m&&m[2]&&method==='POST')return json(await setCatalogImage(env,user,m[1],await request.json()));
 if(m&&m[2]&&method==='GET')return catalogImage(env,m[1]);
 m=/^\/api\/quotes\/([^/]+)\/catalog-cost$/.exec(path);
 if(m&&method==='GET')return json(await quoteCatalogCost(env,decodeURIComponent(m[1])));
 if(path==='/api/custom-fields'&&method==='GET')return json(await listFields(env,user,url.searchParams.get('entity')));
 if(path==='/api/custom-fields'&&method==='POST')return json(await saveField(env,user,null,await request.json()),201);
 m=/^\/api\/custom-fields\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveField(env,user,m[1],await request.json()));
 m=/^\/api\/custom-values\/(customer|job|quote|invoice)\/([^/]+)$/.exec(path);
 if(m&&method==='GET')return json(await getValues(env,user,m[1],decodeURIComponent(m[2])));
 if(m&&method==='POST')return json(await setValues(env,user,m[1],decodeURIComponent(m[2]),await request.json()));
 // Features (module access, industry) and branding
 if(path==='/api/features'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await getFeatures(env));}
 if(path==='/api/features'&&method==='POST')return json(await saveFeatures(env,user,await request.json()));
 if(path==='/api/brand/logo'&&method==='POST')return json(await setLogo(env,user,await request.json()));
 if(path==='/api/business/revenue'&&method==='GET')return json(await revenueStats(env,user,{tz:url.searchParams.get('tz')||'America/New_York'}));
 if(path==='/api/business/insights'&&method==='GET')return json(await businessInsights(env,user,{tz:url.searchParams.get('tz')||'America/New_York'}));
 // Sales tax, autopay, refunds, reconciliation
 if(path==='/api/billing/tax'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await taxSettings(env));}
 if(path==='/api/billing/tax'&&method==='POST')return json(await saveTaxSettings(env,user,await request.json()));
 if(path==='/api/billing/reconcile'&&method==='GET')return json(await reconcile(env,user));
 m=/^\/api\/payments\/([^/]+)\/refund$/.exec(path);
 if(m&&method==='POST')return json(await refundPayment(env,user,decodeURIComponent(m[1]),await request.json()));
 m=/^\/api\/invoices\/([^/]+)\/charge-card$/.exec(path);
 if(m&&method==='POST'){const r=await chargeSavedCard(env,user,decodeURIComponent(m[1]));const comms=afterAll(env);if(ctx?.waitUntil)ctx.waitUntil(comms);else await comms;return json(r);}
 m=/^\/api\/customers\/([^/]+)\/autopay$/.exec(path);
 if(m&&method==='POST')return json(await setAutopay(env,user,decodeURIComponent(m[1]),await request.json()));
 // Email inbox (client replies from Gmail)
 if(path==='/api/inbox'&&method==='GET')return json(await inbox(env,user,url));
 m=/^\/api\/inbox\/([0-9a-f-]{36})\/(read|reply)$/.exec(path);
 if(m&&m[2]==='read'&&method==='POST')return json(await markRead(env,user,m[1]));
 if(m&&m[2]==='reply'&&method==='POST')return json(await replyTo(env,user,m[1],await request.json(),origin),201);
 // Online booking settings & sharing job photos with the client
 if(path==='/api/booking'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await bookingSettings(env));}
 if(path==='/api/booking'&&method==='POST')return json(await saveBooking(env,user,await request.json()));
 m=/^\/api\/jobs\/([^/]+)\/share-photos$/.exec(path);
 if(m&&method==='POST'){if(levelOf(user)==='crew')return json({error:'Not available'},403);const b=await request.json();const ids=Array.isArray(b?.photoIds)?b.photoIds.filter(x=>typeof x==='string').slice(0,200):null;
  const r=ids?await env.DB.prepare(`UPDATE job_photos SET shared=? WHERE job_id=? AND id IN (${ids.map(()=>'?').join(',')||"''"})`).bind(b.shared?1:0,decodeURIComponent(m[1]),...ids).run():await env.DB.prepare('UPDATE job_photos SET shared=? WHERE job_id=?').bind(b?.shared?1:0,decodeURIComponent(m[1])).run();
  await audit(env.DB,user.id,'photos.'+(b?.shared?'shared':'unshared'),decodeURIComponent(m[1]));return json({changed:r.meta.changes});}
 // Usage, health and data retention
 if(path==='/api/ops/usage'&&method==='GET')return json(await usage(env,user));
 if(path==='/api/ops/errors'&&method==='GET'){if(user.role!=='owner')return json({error:'Owners only'},403);return json(await listErrors(env));}
 if(path==='/api/ops/errors/clear'&&method==='POST')return json(await clearErrors(env,user));
 if(path==='/api/ops/retention'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await retention(env));}
 if(path==='/api/ops/retention'&&method==='POST')return json(await saveRetention(env,user,await request.json()));
 // Universal search, numbering, notification preferences
 if(path==='/api/customers/import'&&method==='POST')return json(await importClients(env,user,await request.json()));
 if(path==='/api/jobs/import'&&method==='POST')return json(await importJobs(env,user,await request.json()));
 if(path==='/api/customers/matches'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);const sp=url.searchParams;return json(await findClientMatches(env.DB,{email:sp.get('email'),phone:sp.get('phone')},{excludeId:sp.get('exclude')}));}
 if(path==='/api/search'&&method==='GET')return json(await search(env,user,url.searchParams.get('q')));
 if(path==='/api/numbering'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await getNumbering(env));}
 if(path==='/api/numbering'&&method==='POST')return json(await saveNumbering(env,user,await request.json()));
 if(path==='/api/account/notifications'&&method==='GET')return json(await notificationPrefs(env,user));
 if(path==='/api/account/notifications'&&method==='POST')return json(await saveNotificationPrefs(env,user,await request.json()));
 // Client record & disposal sites
 m=/^\/api\/customers\/([^/]+)\/(summary|notes)$/.exec(path);
 if(m&&m[2]==='summary'&&method==='GET')return json(await clientSummary(env,user,decodeURIComponent(m[1])));
 if(m&&m[2]==='notes'&&method==='POST')return json(await saveClientNotes(env,user,decodeURIComponent(m[1]),await request.json()));
 if(path==='/api/junk/sites'&&method==='GET')return json(await listSites(env,user));
 if(path==='/api/junk/sites'&&method==='POST')return json(await saveSite(env,user,null,await request.json()),201);
 m=/^\/api\/junk\/sites\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveSite(env,user,m[1],await request.json()));
 // Junk removal module
 if(path==='/api/junk/settings'&&method==='GET'){const s=await junkSettings(env);return json(levelOf(user)==='crew'?{enabled:s.enabled}:s);}
 if(path==='/api/junk/settings'&&method==='POST')return json(await saveJunkSettings(env,user,await request.json()));
 if(path==='/api/junk/vehicles'&&method==='GET')return json(await listVehicles(env));
 if(path==='/api/junk/vehicles'&&method==='POST')return json(await saveVehicle(env,user,null,await request.json()),201);
 m=/^\/api\/junk\/vehicles\/([0-9a-f-]{36})(\/maintenance)?$/.exec(path);
 if(m&&!m[2]&&method==='PATCH')return json(await saveVehicle(env,user,m[1],await request.json()));
 if(m&&m[2]&&method==='GET')return json(await listMaintenance(env,m[1]));
 if(m&&m[2]&&method==='POST')return json(await addMaintenance(env,user,m[1],await request.json()),201);
 if(path==='/api/junk/items'&&method==='GET')return json(await listItems(env,url.searchParams.get('all')==='1'&&levelOf(user)!=='crew'));
 if(path==='/api/junk/items'&&method==='POST')return json(await saveItem(env,user,null,await request.json()),201);
 if(path==='/api/junk/items/starter'&&method==='POST')return json(await addStarterItems(env,user),201);
 m=/^\/api\/junk\/items\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveItem(env,user,m[1],await request.json()));
 if(path==='/api/junk/estimate'&&method==='POST')return json(await estimateJob(env,user,await request.json()));
 m=/^\/api\/quotes\/([^/]+)\/estimate$/.exec(path);
 if(m&&method==='POST')return json(await attachEstimate(env,user,decodeURIComponent(m[1]),await request.json()));
 m=/^\/api\/inventory\/(quote|job)\/([^/]+)$/.exec(path);
 if(m&&method==='GET')return json(await getInventory(env,user,m[1],decodeURIComponent(m[2])));
 if(m&&method==='POST')return json(await saveInventory(env,user,m[1],decodeURIComponent(m[2]),await request.json()));
 // Extra dates/times on a job (visit 2, 3…).
 m=/^\/api\/jobs\/([^/]+)\/visits\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='POST'){const V=await import('./visits.js');return json(await V.moveVisit(env,user,decodeURIComponent(m[1]),m[2],await request.json()));}
 m=/^\/api\/jobs\/([^/]+)\/visits$/.exec(path);
 if(m){const V=await import('./visits.js');const id=decodeURIComponent(m[1]);
  if(method==='GET')return json(await V.getVisits(env,user,id));
  if(method==='POST')return json(await V.saveVisits(env,user,id,await request.json()));}
 // Time on a job, entered job by job (workers + start/end or hours and minutes).
 m=/^\/api\/jobs\/([^/]+)\/time$/.exec(path);
 if(m){const L=await import('./laborcost.js');const id=decodeURIComponent(m[1]);
  if(method==='GET')return json(await L.getJobTime(env,user,id));
  if(method==='POST')return json(await L.addJobTime(env,user,id,await request.json()),201);}
 // Labor cost from timesheets, kept as one "Labor" job cost.
 m=/^\/api\/jobs\/([^/]+)\/labor-cost$/.exec(path);
 if(m){const L=await import('./laborcost.js');const id=decodeURIComponent(m[1]);
  if(method==='GET')return json(await L.getLaborCost(env,user,id));
  if(method==='POST')return json(await L.saveLaborCost(env,user,id));}
 // Mileage: the job's route, road miles and its "Fuel & mileage" cost.
 m=/^\/api\/jobs\/([^/]+)\/route(\/preview)?$/.exec(path);
 if(m){const M=await import('./mileage.js');const id=decodeURIComponent(m[1]);
  if(!m[2]&&method==='GET')return json(await M.getJobRoute(env,user,id));
  if(m[2]&&method==='POST')return json(await M.previewJobRoute(env,user,id,await request.json()));
  if(!m[2]&&method==='POST')return json(await M.saveJobRoute(env,user,id,await request.json()));}
 m=/^\/api\/jobs\/([^/]+)\/(junk|vehicle)$/.exec(path);
 if(m&&m[2]==='junk'&&method==='GET')return json(await jobJunk(env,user,decodeURIComponent(m[1])));
 if(m&&m[2]==='vehicle'&&method==='POST')return json(await setJobVehicle(env,user,decodeURIComponent(m[1]),await request.json()));
 m=/^\/api\/expenses\/([^/]+)\/receipt$/.exec(path);
 if(m&&method==='GET')return getReceipt(env,user,decodeURIComponent(m[1]));
 if(m&&method==='POST')return json(await setReceipt(env,user,decodeURIComponent(m[1]),await request.json()));
 // Invoicing
 m=/^\/api\/invoices\/([^/]+)\/send$/.exec(path);
 if(m&&method==='POST'){const b=await request.json().catch(()=>({}));const r=await sendInvoice(env,user,origin,decodeURIComponent(m[1]),{sms:b.sms===true,email:b.email===true,message:b.message});const comms=afterAll(env);if(ctx?.waitUntil)ctx.waitUntil(comms);else await comms;return json(r);}
 if(path==='/api/billing/uninvoiced'&&method==='GET')return json(await uninvoicedJobs(env));
 if(path==='/api/billing/batch'&&method==='POST'){const r=await batchInvoice(env,user,origin,await request.json());const comms=afterAll(env);if(ctx?.waitUntil)ctx.waitUntil(comms);else await comms;return json(r);}
 m=/^\/api\/(jobs|requests|customers|properties|invoices|expenses|job_income|payments)\/([^/]+)\/delete$/.exec(path);
 if(m&&method==='POST'){const fn={jobs:DEL.deleteJob,requests:DEL.deleteRequest,customers:DEL.deleteClient,properties:DEL.deleteProperty,invoices:DEL.deleteInvoice,expenses:DEL.deleteExpense,job_income:DEL.deleteJobIncome,payments:DEL.deletePayment}[m[1]];return json(await fn(env,user,decodeURIComponent(m[2])));}
 m=/^\/api\/quotes\/([^/]+)\/delete$/.exec(path);
 if(m&&method==='POST')return json(await deleteQuote(env,user,decodeURIComponent(m[1])));
 m=/^\/api\/(invoice|quote)_line_items\/([^/]+)\/delete$/.exec(path);
 if(m&&method==='POST')return json(await deleteLineItem(env,m[1],decodeURIComponent(m[2])));
 // Job forms / checklists and photos
 if(path==='/api/forms/templates'&&method==='GET')return json(await listTemplates(env));
 if(path==='/api/forms/templates'&&method==='POST')return json(await saveTemplate(env,user,null,await request.json()),201);
 if(path==='/api/forms/templates/starter'&&method==='POST')return json(await saveTemplate(env,user,null,STARTER),201);
 m=/^\/api\/forms\/templates\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveTemplate(env,user,m[1],await request.json()));
 m=/^\/api\/jobs\/([^/]+)\/(forms|photos)$/.exec(path);
 if(m){const jid=decodeURIComponent(m[1]);
  if(m[2]==='forms'&&method==='GET')return json(await jobForms(env,user,jid));
  if(m[2]==='forms'&&method==='POST')return json(await attachForm(env,user,jid,await request.json()),201);
  if(m[2]==='photos'&&method==='GET')return json(await listPhotos(env,user,jid));
  if(m[2]==='photos'&&method==='POST')return json(await addPhoto(env,user,jid,await request.json()),201);
 }
 m=/^\/api\/job-forms\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='PATCH')return json(await saveForm(env,user,m[1],await request.json()));
 m=/^\/api\/photos\/([0-9a-f-]{36})(\/delete)?$/.exec(path);
 if(m&&!m[2]&&method==='GET')return photoFile(env,user,m[1]);
 if(m&&m[2]&&method==='POST'){await deletePhoto(env,user,m[1]);return json({ok:true});}
 if(path==='/api/storage'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available'},403);return json(await storageUsage(env));}
 // Required checklists must be finished before a job is marked complete.
 const done=/^\/api\/jobs\/([^/]+)$/.exec(path);
 if(done&&method==='PATCH'){
  const b=await request.clone().json().catch(()=>({}));
  if(b?.status==='completed'){const left=await incompleteRequired(env,decodeURIComponent(done[1]));if(left.length)return json({error:'Finish the required checklist first: '+left.join(', ')},409);}
 }
 if(path.startsWith('/api/comms/'))return commsApi(request,env,ctx,user,url,origin);
 if(path==='/api/address-search'&&method==='GET')return json(await addressSearch(request,env,url),200,{'Cache-Control':'private, max-age=300'});
 if(path==='/api/distance/trip'&&method==='GET'){if(levelOf(user)==='crew')return json({error:'Not available for crew accounts'},403);const {tripLegs}=await import('./distance.js');return json(await tripLegs(env,(url.searchParams.get('address')||'').slice(0,300),url.searchParams.get('siteId')||null));}
 if(path==='/api/drive'&&method==='GET')return json(await DRIVE.driveStatus(env,user));
 if(path==='/api/drive'&&method==='POST')return json(await DRIVE.saveDrive(env,user,await request.json()));
 if(path==='/api/drive/move'&&method==='POST')return json(await DRIVE.moveToDrive(env,user));
 if(path==='/api/email-requests'&&method==='GET')return json(await ER.emailRequestStatus(env,user));
 if(path==='/api/email-requests'&&method==='POST')return json(await ER.saveEmailRequests(env,user,await request.json()));
 if(path==='/api/email-requests/recent'&&method==='GET')return json(await ER.recentEmails(env,user,url));
 m=/^\/api\/email-requests\/([A-Za-z0-9]{1,64})\/(preview|import)$/.exec(path);
 if(m&&method==='POST')return json(m[2]==='preview'?await ER.previewEmail(env,user,m[1]):await ER.importEmail(env,user,m[1]),m[2]==='import'?201:200);
 m=/^\/api\/requests\/([0-9a-f-]{36})\/photos$/.exec(path);
 if(m&&method==='GET')return json(await ER.requestPhotos(env,user,m[1]));
 m=/^\/api\/jobs\/([^/]+)\/request-photos$/.exec(path);
 if(m&&method==='GET')return json(await ER.jobRequestPhotos(env,user,decodeURIComponent(m[1])));
 m=/^\/api\/request-photos\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='GET')return await ER.requestPhotoFile(env,user,m[1]);
 if(path==='/api/integrations/website'&&method==='GET')return json(await intakeStatus(env,origin));
 if(path==='/api/integrations/website/rotate'&&method==='POST')return json(await rotateIntakeKey(env,user,origin));
 if(path==='/api/integrations/website/test'&&method==='POST')return json(await testIntake(env,user),201);
 if(path==='/api/company'&&method==='GET')return json(await getCompany(env));
 if(path==='/api/company'&&method==='POST')return json(await saveCompany(env,user,await request.json()));
 if(path==='/api/integrations'&&method==='GET')return json(await integrations(env,origin));
 if(path==='/api/integrations/stripe'&&method==='POST'){const b=await request.json();return json(await connectStripe(env,origin,user,b.secretKey));}
 if(path==='/api/integrations/stripe/disconnect'&&method==='POST'){await disconnectStripe(env,user);return json({ok:true});}
 if(path==='/api/integrations/quickbooks'&&method==='POST'){await saveQbConfig(env,user,await request.json());return json({ok:true});}
 if(path==='/api/integrations/quickbooks/options'&&method==='POST'){await saveQbOptions(env,user,await request.json());return json({ok:true});}
 if(path==='/api/integrations/quickbooks/items'&&method==='GET')return json(await qbItems(env));
 if(path==='/api/integrations/quickbooks/accounts'&&method==='GET')return json(await qbAccounts(env));
 if(path==='/api/integrations/quickbooks/sync'&&method==='POST')return json(await qbSync(env));
 if(path==='/api/integrations/quickbooks/retry'&&method==='POST'){await qbRetry(env,user);return json({ok:true});}
 if(path==='/api/integrations/quickbooks/disconnect'&&method==='POST'){await qbDisconnect(env,user);return json({ok:true});}
 if(path==='/api/integrations/google'&&method==='POST'){await saveGoogleConfig(env,user,await request.json());return json({ok:true});}
 if(path==='/api/integrations/google/options'&&method==='POST'){await saveGoogleOptions(env,user,await request.json());await googleSync(env,origin);return json({ok:true});}
 if(path==='/api/integrations/google/sync'&&method==='POST'){await rememberOrigin(env,origin);return json(await googleSync(env,origin,{limit:40}));}
 if(path==='/api/integrations/google/retry'&&method==='POST'){await googleRetry(env,user);return json(await googleSync(env,origin,{limit:40}));}
 if(path==='/api/integrations/google/disconnect'&&method==='POST'){await googleDisconnect(env,user);return json({ok:true});}
 if(path==='/api/integrations/calendar/rotate'&&method==='POST')return json({url:await calendarUrl(env,origin,true)});
 m=/^\/api\/invoices\/([^/]+)\/pay-link$/.exec(path);
 if(m&&method==='POST')return json(await payLink(env,origin,decodeURIComponent(m[1])));
 const copy=path==='/api/workflows/record-payment'&&method==='POST'?request.clone():null;
 // Remember a job's time before an edit so assigned crew can be told if it moves.
 const jm=method==='PATCH'?/^\/api\/jobs\/([^/]+)$/.exec(path):null;
 const jobBefore=jm?await env.DB.prepare('SELECT scheduled_start FROM jobs WHERE id=?').bind(decodeURIComponent(jm[1])).first():null;
 const res=await dataApi(request,env,url);
 // Keep Stripe links in step with the invoice balance.
 if(res.ok&&(method==='POST'||method==='PATCH')){
  let invoiceId=null;
  if(path==='/api/workflows/record-payment')invoiceId=(await copy.json().catch(()=>({}))).id;
  else{const im=/^\/api\/invoices\/([^/]+)$/.exec(path);if(im&&method==='PATCH')invoiceId=decodeURIComponent(im[1]);}
  if(typeof invoiceId==='string')await retirePayLink(env,invoiceId).catch(()=>{});
  if(jobBefore)await notifyReschedule(env,user,decodeURIComponent(jm[1]),jobBefore.scheduled_start).catch(e=>console.error('notify',e));
  // New or changed jobs go to Google Calendar straight away; anything missed is retried by the cron sync.
  if(/^\/api\/(jobs|customers|properties)(\/|$)/.test(path)){
   const push=googleSync(env,origin,{limit:10}).catch(e=>console.error('google sync',e));
   if(ctx?.waitUntil)ctx.waitUntil(push);else await push;
  }
  // Business changes (jobs scheduled, quotes sent, payments…) may trigger customer texts.
  const comms=afterAll(env);if(ctx?.waitUntil)ctx.waitUntil(comms);else await comms;
 }
 return res;
}

export default {
 async fetch(request,env,ctx){
  try{
   // Bring the database up to date with this version first (one quick check per Worker instance once done).
   await ensureSchema(env).catch(e=>{console.error('schema update',e);const l=logError(env,'schema update',e);if(ctx?.waitUntil)ctx.waitUntil(l);});
   return await route(request,env,ctx);}
  catch(e){
   const status=e.status||500;
   if(status>=500&&!e.status){console.error(e);const u=new URL(request.url);const l=logError(env,request.method+' '+u.pathname,e);if(ctx?.waitUntil)ctx.waitUntil(l);}
   return json({error:e.status?e.message:'Something went wrong. Try again.',...(e.status&&e.url?{url:e.url}:{}),...(e.status&&e.code?{code:e.code}:{})},status);
  }
 },
 // Every 10 minutes. Each task's result is recorded for Settings → Usage & health; old logs are cleaned up daily.
 async scheduled(event,env,ctx){ctx.waitUntil(ensureSchema(env).catch(e=>console.error('schema update',e)).then(()=>runScheduled(env,{QuickBooks:()=>qbScheduled(env),'Google Calendar':()=>googleScheduled(env),Phone:()=>commsScheduled(env),'Recurring jobs':()=>seriesScheduled(env),Stripe:()=>stripeMaintenance(env),Automations:()=>automationsScheduled(env),Campaigns:()=>processCampaigns(env),'Email replies':()=>syncReplies(env),Addresses:async()=>({...await backfillAddresses(env),...await (await import('./distance.js')).fillSiteMiles(env)}),Alerts:()=>pushPending(env,{limit:50})})));},
};
