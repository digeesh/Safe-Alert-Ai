const paths = {
  shield:'<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-5"/>',
  siren:'<path d="M5 18h14v3H5zM7 18v-5a5 5 0 0 1 10 0v5M12 2v3M4 6l2 2M20 6l-2 2M2 13h3M19 13h3"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  play:'<path d="m8 5 11 7-11 7Z"/>',
  chip:'<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4M9 14l3-5 3 5"/>',
  pin:'<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10M9 21h6"/>',
  lock:'<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v3"/>',
  mic:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8"/>',
  pulse:'<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  phone:'<path d="M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4c0 2-2 3-4 2C9 19 5 15 3 7c-1-2 0-4 2-4Z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  moon:'<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>',
  users:'<circle cx="9" cy="8" r="4"/><path d="M2 21v-3a7 7 0 0 1 14 0v3m1-17a4 4 0 0 1 0 8m2 3a6 6 0 0 1 3 6"/>'
};
const icon = name => '<svg viewBox="0 0 24 24" aria-hidden="true">'+(paths[name] || '')+'</svg>';
const $ = s => document.querySelector(s);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date = value => value ? new Date(value*1000).toLocaleString() : 'Not available';
const features = [
  ['siren','Instant SOS','One-tap emergency alert','Create an emergency session immediately and open the emergency dialer.'],
  ['chip','AI Detection','Understand the purpose','Describe the situation by voice or text. The classifier suggests a category you can correct.'],
  ['pin','Live Tracking','Real-time location','Share your latest location through a temporary tracking link while the page is active.'],
  ['bell','Smart Alerts','Notify trusted contacts','Verified contacts receive an SMS when the live gateway is configured. Demo mode simulates delivery.'],
  ['lock','Secure & Private','Your location, protected','Tracking links expire and are revoked when you end the session.']
];
const steps = [
  ['siren','1. Press SOS','Activate with one tap'],
  ['mic','2. Speak (Optional)','Describe the emergency'],
  ['chip','3. AI Classifies','Suggest a category'],
  ['pin','4. Share Location','Update your location'],
  ['users','5. Get Help','Call or alert contacts']
];
const categories = ['Medical Emergency','Personal Safety','Fire Emergency','Lost Person Assistance','General Emergency','Other / Unknown'];
function validDialNumber(value) {
  return /^\+?\d{2,17}$/.test(value);
}
function dialUrl(number) {
  return /SafeAlert(?:Android|Desktop)\/2/.test(navigator.userAgent)
    ? '/native-dial?number='+encodeURIComponent(number) : 'tel:'+number;
}
let config, firebase, currentUser, profile, active, watchId, lastSent=0, locationState='Location not requested', trackingUrl='', tab='dashboard', polling, locationTimer, recognition, dialNumber='', verifiedCount=0;
let contactCache=[], primaryContactId=null;
let nativeLocationSession=null, nativeLocationPending=false, sharingStopped=false;
const isAndroidApp=()=>/SafeAlertAndroid\/2/.test(navigator.userAgent);
function stopNativeLocation(){
  if(isAndroidApp()){
    window.location.assign('/native-location-stop');
    nativeLocationSession=null;
  }
}
async function startNativeLocation(sid){
  if(!isAndroidApp() || nativeLocationSession===sid || nativeLocationPending || document.visibilityState!=='visible') return;
  nativeLocationPending=true;
  try{
    const r=await api('/sessions/'+sid+'/location-access',{});
    if(active?.id!==sid || document.visibilityState!=='visible') return;
    nativeLocationSession=sid;
    window.location.assign('/native-location-start?session='+encodeURIComponent(sid)+'&seconds='+r.expires_in+'#token='+encodeURIComponent(r.token));
  }catch(_){/* Foreground web tracking remains available. */}
  finally{nativeLocationPending=false;}
}
function cacheContacts(result){
  contactCache=result.contacts;
  primaryContactId=result.primary_id;
  verifiedCount=contactCache.filter(c=>c.verified).length;
}
function savedSosContact(){
  return contactCache.find(c=>c.id===primaryContactId && validDialNumber(c.phone));
}
function contactCallLink(){
  const c=savedSosContact();
  return c?'<a class="button outline" href="'+esc(dialUrl(c.phone))+'">'+icon('phone')+' Call '+esc(c.name)+'</a>':'';
}
function openSavedContact(){
  const c=savedSosContact();
  if(!c) return false;
  window.location.assign(dialUrl(c.phone));
  return true;
}
function shareControls(){
  if(sharingStopped) return '<p class="notice warn">Location sharing stopped. End SOS or enable location again.</p>';
  const c=savedSosContact();
  if(!trackingUrl || !c) return '<p class="hint">Select an SOS contact to share the tracking link.</p>';
  const message='SAFEALERT AI: I activated SOS. Follow my live location here: '+trackingUrl;
  const native=/SafeAlert(?:Android|Desktop)\/2/.test(navigator.userAgent);
  const whatsapp='https://wa.me/'+c.phone.replace(/\D/g,'')+'?text='+encodeURIComponent(message);
  const sms=native?'/native-sms?number='+encodeURIComponent(c.phone)+'&text='+encodeURIComponent(message)
    :'sms:'+c.phone+(/iPhone|iPad|iPod/.test(navigator.userAgent)?'&body=':'?body=')+encodeURIComponent(message);
  return '<div class="action-group"><a class="button blue" href="'+esc(whatsapp)+'" '+(native?'':'target="_blank" rel="noopener noreferrer"')+'>Share via WhatsApp</a>'+
    '<a class="button outline" href="'+esc(sms)+'">Send SMS</a>'+button('Copy tracking link','copy')+'</div>'+
    '<p class="hint">Opens a message to '+esc(c.name)+'. Review and tap Send. The link updates while location sharing is active.</p>';
}
let toastTimer;
function toast(message) {
  $('#toast').textContent=message; $('#toast').classList.add('show');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3500);
}
async function api(path, data, method) {
  const headers={};
  if (data !== undefined) headers['Content-Type']='application/json';
  if (currentUser) headers.Authorization='Bearer '+await currentUser.getIdToken();
  const signal=typeof AbortSignal!=='undefined' && typeof AbortSignal.timeout==='function'?AbortSignal.timeout(path==='/sos'?8000:20000):undefined;
  const res=await fetch('/api'+path,{method:method || (data === undefined?'GET':'POST'),headers,body:data===undefined?undefined:JSON.stringify(data),signal});
  const result=await res.json().catch(()=>({error:'Unexpected server response'}));
  if (!res.ok) {
    const error=new Error(result.error || 'Request failed');error.status=res.status;throw error;
  }
  return result;
}
function modal(html) {
  $('#modal-content').innerHTML=html;
  if (!$('#modal').open) $('#modal').showModal();
}
function closeModal(){if($('#modal').open) $('#modal').close();}
function showError(e){toast(e.message || 'Something went wrong');}
function button(label, action, cls='outline') {
  return '<button type="button" class="button '+cls+'" data-action="'+action+'">'+label+'</button>';
}
function field(label,name,type='text',extra='') {
  return '<label>'+label+'<input name="'+name+'" type="'+type+'" '+extra+' required></label>';
}
function renderStatic(){
  document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
  $('#feature-grid').innerHTML=features.map((f,i)=>'<button class="feature-card" data-feature="'+i+'"><span class="feature-icon">'+icon(f[0])+'</span><span><strong>'+f[1]+'</strong><small>'+f[2]+'</small></span></button>').join('');
  $('#steps').innerHTML=steps.map(s=>'<div class="step"><span class="step-icon">'+icon(s[0])+'</span><strong>'+s[1]+'</strong><small>'+s[2]+'</small></div>').join('');
}
function setTheme(theme){
  document.documentElement.dataset.theme=theme;
  $('#theme-toggle').innerHTML=icon(theme==='dark'?'sun':'moon');
  localStorage.setItem('safealert-theme',theme);
}
function authModal(register=false){
  const extra=register?field('Full name','name','text','autocomplete="name"')+field('Mobile number','mobile','tel','placeholder="+91…" autocomplete="tel"'):'';
  modal('<span class="kicker">ACCOUNT ACCESS</span><h2>'+(register?'Create an account':'Welcome back')+'</h2><p class="muted">'+(register?'Set up your SafeAlert profile.':'Sign in to access your safety dashboard.')+'</p>'+
    '<form id="auth-form" data-register="'+register+'">'+extra+field('Email address','email','email','autocomplete="email"')+
    field('Password','password','password','minlength="8" maxlength="128" autocomplete="'+(register?'new-password':'current-password')+'"')+
    (register?field('Confirm password','confirm','password','autocomplete="new-password"')+
      '<label>Emergency contact name (optional)<input name="contactName" autocomplete="off"></label>'+
      '<label>Emergency contact number (optional)<input name="contactPhone" type="tel" placeholder="+91…" autocomplete="off"></label>':'')+
    '<button class="button blue" type="submit">'+(register?'Register':'Login')+'</button></form>'+
    '<div class="action-group"><button class="text-button" data-modal="'+(register?'login':'register')+'">'+(register?'Already registered? Login':'Create an account')+'</button>'+
    (register?'':'<button class="text-button" data-action="reset">Forgot password?</button>')+'</div>'+
    (config?.mode==='demo'?'<p class="hint">Local demo accounts are stored on this server.</p>':''));
}
async function setup(){
  renderStatic(); setTheme(localStorage.getItem('safealert-theme') || 'dark');
  if(location.pathname==='/track'){await trackingPage();return;}
  try {
    config=await api('/config');
    if(config.mode==='firebase'){
      const a=await import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js');
      const b=await import('https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js');
      firebase={...b,auth:b.getAuth(a.initializeApp(config.firebase))};
      firebase.onAuthStateChanged(firebase.auth, async user=>{
        currentUser=user;
        if(user){try{await loadProfile();}catch(e){showError(e);}}
      });
    } else {
      try {await loadProfile();} catch(_) {}
    }
  } catch(e){showError(e);}
}
async function loadProfile(){
  const result=await api('/profile'); profile=result.profile;
  $('#login-button').hidden=true; $('#register-button').hidden=true; $('#dashboard-button').hidden=false;
}
async function enterDashboard(){
  if(!profile){
    if(config?.mode==='demo'){
      const r=await api('/auth/demo',{}); profile=r.profile;
    } else {authModal(); return;}
  }
  await loadProfile(); closeModal();
  const [h,contacts]=await Promise.all([api('/history'),api('/contacts')]);
  cacheContacts(contacts);
  active=h.sessions.find(s=>s.status==='active') || null;
  if(active){
    try{trackingUrl=(await api('/sessions/'+active.id+'/tracking-link',{})).tracking_url;}
    catch(e){trackingUrl='';showError(e);}
  }
  $('#landing').hidden=true; $('#workspace').hidden=false;
  tab='dashboard'; await renderWorkspace(); window.scrollTo(0,0);
  if(active && !watchId) startWatch();
}
function home(){
  $('#landing').hidden=false; $('#workspace').hidden=true; window.scrollTo(0,0);
}
function workspaceShell(content){
  const tabs=[['dashboard','Dashboard'],['contacts','Contacts'],['history','History'],['profile','Profile'],['admin','Admin']];
  $('#workspace').innerHTML='<div class="workspace-head"><div><span class="kicker">SAFEALERT WORKSPACE</span><h2>'+esc(tab==='dashboard'?'Welcome, '+(profile?.name || 'Responder'):tabs.find(t=>t[0]===tab)?.[1] || '')+'</h2><p>Emergency assistance workspace</p></div>'+
    button('Sign out','logout')+'</div>'+
    (config.mode==='demo'?'<div class="notice">Demo mode · Server SMS is simulated. Device calling and sharing can still work.</div>':!config.sms_configured?'<div class="notice">Share live tracking through WhatsApp or your SMS app after SOS. Automatic SMS is not configured.</div>':'')+
    (config.ephemeral_storage?'<div class="notice warn">This hosted instance uses temporary storage. Accounts and contacts may be lost when the server restarts. Check your SOS contact before relying on it.</div>':'')+
    '<div class="tabs">'+tabs.map(t=>'<button class="tab '+(t[0]===tab?'selected':'')+'" data-tab="'+t[0]+'">'+t[1]+'</button>').join('')+'</div>'+content;
}
function dashboard(){
  const s=active;
  workspaceShell('<div class="dashboard-grid"><div class="panel sos-panel"><span class="kicker">EMERGENCY CONTROL</span><h3>'+(s?'SOS is active':'Activate an SOS alert')+'</h3>'+
    (s?'<div class="sos-button" aria-label="SOS active">'+icon('siren')+'ACTIVE</div><div class="action-group">'+contactCallLink()+button('End emergency session','end','danger')+'</div>':
    '<button class="sos-button" data-action="sos">'+icon('siren')+'SOS</button><p class="hint">'+(savedSosContact()?'Opens the calling app for '+esc(savedSosContact().name)+' · '+esc(savedSosContact().phone)+'.':'Add a contact to enable SOS calling.')+'</p>'+
    (isAndroidApp()?'<p class="hint">With location and notification permission, Android can share in the background during SOS. Stop sharing from the notification.</p>':'')+
    (!savedSosContact()?'<button class="text-button" data-tab="contacts">Add SOS contact</button>':'')+
    '<button class="text-button" data-action="dial">Open emergency dialer ↗</button>')+
    '</div><div class="panel"><h3>System status</h3><div id="status-lines"></div></div></div>'+
    (s?'<div class="dashboard-grid" style="margin-top:16px"><div class="panel" id="emergency-dial-panel"><h3>'+icon('phone')+' Emergency dial pad</h3><p class="hint">Choose your region or enter the local emergency number. Your device handles the call.</p>'+
      '<label style="margin-top:12px">Emergency region<select id="region"><option value="">Choose region</option><option value="112">India · 112</option><option value="911">US · 911</option><option value="999">UK · 999</option><option value="112">EU · 112</option></select></label>'+
      '<label style="margin-top:10px">Number<input id="dial-number" type="tel" value="'+esc(dialNumber)+'" placeholder="Emergency number" maxlength="18"></label>'+
      '<div class="keypad">'+['1','2','3','4','5','6','7','8','9','+','0','⌫'].map(n=>'<button class="tab" data-key="'+n+'">'+n+'</button>').join('')+'</div>'+
      '<div class="action-group"><a class="button danger" id="call-link" href="#">'+icon('phone')+' Open calling app</a><a class="button outline" id="police-link" target="_blank" rel="noopener noreferrer">Find nearby police '+icon('arrow')+'</a></div>'+
      '<p class="hint" id="dial-help" style="margin-top:10px">If the calling app does not open, dial the local emergency number on your phone.</p></div>'+
      '<div class="panel"><h3>Describe the emergency</h3><p class="hint">Optional. SOS is already active. Do not delay calling for help.</p>'+
      '<form id="classify-form"><label>Description<textarea name="text" id="description" maxlength="1000" placeholder="Type or use the microphone…"></textarea></label>'+
      '<div class="row"><button type="button" class="button outline" data-action="voice">'+icon('mic')+' Speak</button><button class="button blue">Classify</button></div></form>'+
      '<p id="classification" class="hint">'+esc(s.reason || s.category)+'</p><label>Correct category<select id="category">'+categories.map(c=>'<option '+(s.category===c?'selected':'')+'>'+c+'</option>').join('')+'</select></label>'+
      '<div class="action-group">'+button('Save correction','correct')+'</div></div></div>'+
      '<div class="panel" style="margin-top:16px"><h3>Live location</h3><div id="map-area"></div>'+
      '<div class="action-group">'+button('Enable / retry location','retry-location')+'</div>'+
      shareControls()+
      '<p class="hint">Location updates require permission and an active page. Closing or suspending the page may stop updates. Maps share coordinates with Google. Links expire after one hour.</p></div>':''));
  updateStatus(); if(s){updateDial(); updateMap();}
  api('/contacts').then(r=>{cacheContacts(r);updateStatus();}).catch(()=>{});
}
function updateStatus(){
  const el=$('#status-lines'); if(!el) return;
  const n=active?.notifications || [];
  const rows=[['SOS',active?'Active':'Ready'],['Location',locationState],['Location sharing',active && active.location?'Active':'Standby'],['Verified contacts',verifiedCount],['SMS',active?(active.sms_pending?'Submitting':n.length?n.map(x=>x.status).join(', '):'No verified contacts'):'Standby'],['AI assistance',active?.category || 'Optional · Ready'],['Session ID',active?.id || '—']];
  el.innerHTML='<div class="status-list">'+rows.map(r=>'<div class="status-line"><span class="muted">'+r[0]+'</span><span class="badge">'+esc(r[1])+'</span></div>').join('')+'</div>';
}
function updateMap(){
  const el=$('#map-area'); if(!el) return;
  const loc=active?.location;
  if(!loc){el.innerHTML='<p class="muted">'+esc(locationState)+'</p>';return;}
  const link='https://www.google.com/maps?q='+loc.lat+','+loc.lon;
  el.innerHTML='<p class="hint">'+loc.lat.toFixed(5)+', '+loc.lon.toFixed(5)+' · ±'+Math.round(loc.accuracy)+' m · '+date(loc.updated)+'</p>'+
    '<a class="text-button" href="'+link+'" target="_blank" rel="noopener noreferrer">Open in Google Maps ↗</a>'+
    '<iframe class="map-frame" title="Location map" loading="lazy" referrerpolicy="no-referrer" src="https://maps.google.com/maps?q='+loc.lat+','+loc.lon+'&z=15&output=embed"></iframe>';
}
function updateDial(){
  const call=$('#call-link'), police=$('#police-link'); if(!call) return;
  const num=($('#dial-number')?.value || '').replace(/[^+\d]/g,'');
  dialNumber=num; call.href=validDialNumber(num)?dialUrl(num):'#';
  const help=$('#dial-help');
  if(help) help.textContent=validDialNumber(num)
    ? 'If the calling app does not open, dial '+num+' directly on your phone. Confirm the call in your calling app.'
    : 'Choose the correct region or enter a number. If calling fails, use your phone’s dialer directly.';
  const l=active?.location;
  police.href='https://www.google.com/maps/search/police+station/'+(l?'@'+l.lat+','+l.lon+',14z':'');
}
function stopWatch(){
  if(watchId !== undefined){navigator.geolocation.clearWatch(watchId);watchId=undefined;}
  clearInterval(polling); polling=undefined;
  clearInterval(locationTimer); locationTimer=undefined;
}
function startWatch(){
  if(!active || sharingStopped || watchId !== undefined) return;
  if(!navigator.geolocation){locationState='Geolocation unavailable';updateStatus();return;}
  locationState='Requesting permission'; updateStatus();
  const sid=active.id;
  const success=async pos=>{
    if(!active || active.id!==sid) return;
    const c=pos.coords;
    locationState='Location detected'; updateStatus();
    if(Date.now()-lastSent<15000) return;
    lastSent=Date.now();
    try{
      const r=await api('/sessions/'+sid+'/location',{lat:c.latitude,lon:c.longitude,accuracy:c.accuracy});
      if(active?.id===sid){active.location=r.session.location;locationState='Sharing · '+Math.round(c.accuracy)+' m';updateStatus();updateMap();updateDial();startNativeLocation(sid);}
    }catch(e){locationState='Location update failed';lastSent=0;updateStatus();showError(e);}
  };
  const failure=err=>{
    locationState=err.code===1?'Permission denied':'Location unavailable';
    updateStatus();updateMap();
  };
  const options={enableHighAccuracy:true,timeout:20000,maximumAge:0};
  navigator.geolocation.getCurrentPosition(success,failure,options);
  watchId=navigator.geolocation.watchPosition(success,failure,options);
  // Some devices only emit watch events when movement is detected.
  locationTimer=setInterval(()=>{
    if(active?.id===sid && document.visibilityState==='visible')
      navigator.geolocation.getCurrentPosition(success,failure,options);
  },20000);
  polling=setInterval(async()=>{
    if(!active) return;
    try{
      const r=await api('/history');
      const latest=r.sessions.find(s=>s.id===active?.id);
      if(latest?.status==='ended'){stopNativeLocation();stopWatch();active=null;trackingUrl='';locationState='Session expired';if(tab==='dashboard') dashboard();toast('Emergency session ended.');return;}
      if(latest){active.notifications=latest.notifications;active.sms_pending=latest.sms_pending;updateStatus();}
    }catch(_){}
  },10000);
}
function retryLocation(){
  sharingStopped=false;stopWatch();lastSent=0;startWatch();
}
function nativeSharingStopped(){
  sharingStopped=true;nativeLocationSession=null;stopWatch();
  locationState='Sharing stopped';if(tab==='dashboard' && !$('#workspace').hidden) dashboard();
  updateStatus();updateMap();
  toast('Location sharing stopped. Check SOS status in the dashboard.');
}
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible' && active && !sharingStopped && locationState!=='Permission denied') retryLocation();
});
window.addEventListener('online',()=>{if(active && !sharingStopped) retryLocation();});
async function activate(){
  if(!savedSosContact()){
    modal('<h2>Add an SOS contact</h2><p class="muted">Choose a saved contact to call when you press SOS.</p><div class="action-group">'+button('Manage contacts','manage-contacts','blue')+'</div>');
    return;
  }
  const btn=$('[data-action="sos"]'); if(btn) btn.disabled=true;
  try{
    const pending=api('/sos',{request_id:crypto.randomUUID ? crypto.randomUUID() : String(Date.now())+Math.random()});
    openSavedContact();
    const r=await pending;
    active=r.session; trackingUrl=r.tracking_url || ''; locationState='Requesting permission';lastSent=0;sharingStopped=false;
    dashboard();startWatch();
    $('#emergency-dial-panel').scrollIntoView({behavior:'smooth',block:'start'});
    toast('SOS activated. Confirm the call in your calling app.');
  }catch(e){
    if(btn)btn.disabled=false;
    toast('SOS session could not be started. Use your calling app to call for help.');
  }
}
function emergencyDial(message='Choose your region or enter the local emergency number.'){
  modal('<span class="kicker">DIRECT CALL</span><h2>Emergency dialer</h2><p class="notice warn">'+esc(message)+'</p>'+
    '<label>Emergency region<select id="quick-region"><option value="">Choose region</option><option value="112">India · 112</option><option value="911">US · 911</option><option value="999">UK · 999</option><option value="112">EU · 112</option></select></label>'+
    '<label style="margin-top:12px">Number<input id="quick-number" type="tel" placeholder="Local emergency number" maxlength="18"></label>'+
    '<div class="keypad">'+['1','2','3','4','5','6','7','8','9','+','0','⌫'].map(n=>'<button class="tab" data-quick-key="'+n+'">'+n+'</button>').join('')+'</div>'+
    '<div class="action-group"><a class="button danger" id="quick-call" href="#">'+icon('phone')+' Open calling app</a><a class="button outline" href="https://www.google.com/maps/search/police+station/" target="_blank" rel="noopener noreferrer">Find nearby police ↗</a></div>'+
    '<p class="hint" style="margin-top:10px">Verify the local number. If the calling app does not open, dial the number directly on your phone.</p>');
}
async function endSession(){
  if(!active) return;
  modal('<h2>End SOS session?</h2><p class="muted">Location sharing will stop and the tracking link will be revoked.</p><div class="action-group">'+button('End session','confirm-end','danger')+button('Keep active','close')+'</div>');
}
async function confirmEnd(){
  await api('/sessions/'+active.id+'/end',{});
  stopNativeLocation();
  stopWatch(); if(recognition) recognition.stop();
  active=null;trackingUrl='';locationState='Location not requested';lastSent=0;
  closeModal();dashboard();toast('Emergency session ended.');
}
async function renderWorkspace(){
  if(tab==='dashboard'){dashboard();return;}
  if(tab==='contacts'){
    const r=await api('/contacts');
    cacheContacts(r);
    workspaceShell('<div class="panel"><div class="workspace-head"><h3>Emergency contacts</h3>'+button('Add contact','add-contact','blue')+'</div>'+
      (r.contacts.length?r.contacts.map(c=>'<div class="list-card"><div><strong>'+esc(c.name)+'</strong><p class="hint">'+esc(c.relationship)+' · '+esc(c.phone)+'</p><span class="badge">'+(c.id===primaryContactId?'SOS calling contact · ':'')+(c.verified?'SMS verified':'SMS unverified')+'</span></div>'+
      '<div class="row">'+(c.id!==primaryContactId?'<button class="text-button" data-primary="'+c.id+'">Set as SOS contact</button>':'')+'<button class="text-button" data-edit="'+c.id+'">Edit</button>'+(config.sms_configured || config.mode==='demo'?'<button class="text-button" data-verify="'+c.id+'">'+(c.verified?'Verified':'Verify')+'</button>':'')+'<button class="text-button danger-text" data-delete="'+c.id+'">Delete</button></div></div>').join(''):'<p class="muted">Add a trusted contact for SOS calling.</p>')+'</div>');
    return;
  }
  if(tab==='history'){
    const r=await api('/history');
    workspaceShell('<div class="panel"><h3>Emergency history</h3>'+
      (r.sessions.length?r.sessions.map(s=>'<div class="list-card"><div><strong>'+esc(s.category)+'</strong><p class="hint">'+date(s.created)+' · '+esc(s.id)+'</p><p class="hint">Location · '+(s.location_seen?'Captured':'Unavailable')+' · SMS · '+esc((s.notifications||[]).map(n=>n.status).join(', ') || 'No verified contacts')+'</p></div><span class="badge">'+esc(s.status)+'</span></div>').join(''):'<p class="muted">No emergency sessions yet.</p>')+'</div>');return;
  }
  if(tab==='profile'){
    workspaceShell('<div class="panel"><h3>Your profile</h3><form id="profile-form">'+
      field('Full name','name','text','value="'+esc(profile.name)+'"')+field('Email','email','email','readonly value="'+esc(profile.email)+'"')+
      field('Mobile number','mobile','tel','value="'+esc(profile.mobile)+'"')+'<button class="button blue">Save profile</button></form></div>');return;
  }
  if(tab==='admin'){
    try{
      const r=await api('/admin');
      workspaceShell('<div class="panel"><h3>System overview</h3><div class="status-list">'+
        [['Users',r.users],['Total sessions',r.total],['Active sessions',r.active],['Health',r.health],
         ['Categories',JSON.stringify(r.categories)],['SMS statuses',JSON.stringify(r.notifications)]].map(a=>'<div class="status-line"><span>'+a[0]+'</span><span class="badge">'+esc(a[1])+'</span></div>').join('')+
        '</div><h3 style="margin-top:18px">Recent demo alerts</h3>'+(r.recent||[]).map(s=>'<div class="list-card">'+date(s.created)+' · '+esc(s.category)+' · '+esc(s.status)+'</div>').join('')+
        '<h3 style="margin-top:18px">Support messages</h3>'+(r.support||[]).map(s=>'<div class="list-card"><div>'+esc(s.email)+'<p class="hint">'+esc(s.message)+'</p></div></div>').join('')+'</div>');
    }catch(e){workspaceShell('<div class="notice warn">Administrator access is required for this page.</div>');}
  }
}
function contactModal(c={}){
  modal('<span class="kicker">TRUSTED CONTACTS</span><h2>'+(c.id?'Edit contact':'Add contact')+'</h2>'+
    '<form id="contact-form" data-id="'+esc(c.id||'')+'">'+field('Contact name','name','text','value="'+esc(c.name||'')+'"')+
    field('Mobile number','phone','tel','placeholder="+919876543210" value="'+esc(c.phone||'')+'"')+
    field('Relationship','relationship','text','value="'+esc(c.relationship||'')+'"')+'<button class="button blue">Save contact</button></form>');
}
async function verifyContact(id){
  const r=await api('/contacts/'+id+'/verify',{});
  if(r.pending){
    modal('<h2>Verify contact</h2><p class="muted">Enter the code sent to the contact’s phone.</p><form id="verify-form" data-id="'+id+'">'+field('Verification code','code','text','inputmode="numeric" autocomplete="one-time-code"')+'<button class="button blue">Verify code</button></form>');
  }else{toast('Contact verified in demo mode.');await renderWorkspace();}
}
function openModal(type){
  if(type==='login'||type==='register'){authModal(type==='register');return;}
  if(type==='demo'){
    modal('<span class="kicker">QUICK WALKTHROUGH</span><h2>See SafeAlert in action</h2><p class="muted">Open the demo workspace to try SOS, the dial pad, location sharing and contact management.</p><ol><li>Open the workspace.</li><li>Add a trusted contact or activate SOS.</li><li>Review the dialer and optional classification.</li></ol><p class="hint">Demo mode does not send SMS. Calling from the dialer can place a real call.</p><div class="action-group">'+button('Open workspace','enter','blue')+'</div>');return;
  }
  if(type==='contact'){
    modal('<span class="kicker">SUPPORT</span><h2>Contact support</h2><p class="muted">Send a project question or feedback. Do not use this form for emergencies.</p>'+
      '<form id="support-form">'+field('Email','email','email')+'<label>Message<textarea name="message" minlength="10" maxlength="1500" required></textarea></label><button class="button blue">Submit feedback</button></form>'+
      (config?.mode==='demo'?'<p class="hint">Demo feedback is not stored or sent.</p>':''));return;
  }
}
function voice(){
  const Speech=window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!Speech){toast('Speech recognition is unavailable. Type your description instead.');return;}
  if(recognition){recognition.stop();return;}
  recognition=new Speech();recognition.lang=document.documentElement.lang || 'en';recognition.interimResults=false;
  recognition.onresult=e=>{const el=$('#description');if(el)el.value=(el.value+' '+e.results[0][0].transcript).trim().slice(0,1000);};
  recognition.onerror=()=>toast('Microphone unavailable. Type your description instead.');
  recognition.onend=()=>{recognition=null;toast('Voice input ended.');};
  try{recognition.start();toast('Listening. Allow microphone access if prompted.');}catch(e){recognition=null;showError(e);}
}
async function trackingPage(){
  const token=new URLSearchParams(location.hash.slice(1)).get('token');
  $('#landing').hidden=true;$('#workspace').hidden=false;
  $('#workspace').innerHTML='<div class="panel"><span class="kicker">SECURE TRACKING</span><h2>Live emergency location</h2><div id="track-content" class="muted">Loading…</div></div>';
  async function refresh(){
    try{
      const {session:s}=await api('/track',{token:token||''});
      const l=s.location;
      $('#track-content').innerHTML='<p>Session '+esc(s.id)+' · '+esc(s.status)+'</p><p>'+esc(s.category)+'</p>'+
        (l?'<p>Updated '+date(l.updated)+(Date.now()/1000-l.updated>60?' · Location may be stale':'')+'</p><a class="button outline" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps?q='+l.lat+','+l.lon+'">Open location in Google Maps</a>'+
          '<iframe class="map-frame" title="Live location map" referrerpolicy="no-referrer" src="https://maps.google.com/maps?q='+l.lat+','+l.lon+'&z=15&output=embed"></iframe>':'<p>Waiting for location permission or an update.</p>');
    }catch(e){
      $('#track-content').textContent=e.status===404?'Tracking link expired or session ended.':'Location temporarily unavailable. Retrying…';
      if(e.status===404) clearInterval(trackTimer);
    }
  }
  let trackTimer=setInterval(refresh,10000);await refresh();
}
document.addEventListener('click',async e=>{
  const el=e.target.closest('button,a'); if(!el) return;
  try{
    if(el.matches('.modal-close') || el.dataset.action==='close'){closeModal();return;}
    if(el.dataset.modal){openModal(el.dataset.modal);return;}
    if(el.dataset.feature!==undefined){
      const f=features[Number(el.dataset.feature)];
      modal('<span class="kicker">CORE CAPABILITY</span><h2>'+esc(f[1])+'</h2><p class="muted">'+esc(f[3])+'</p><div class="action-group">'+button('Open workspace','enter','blue')+'</div>');return;
    }
    if(el.id==='theme-toggle'){setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');return;}
    if(el.id==='menu-toggle'){
      const open=$('#navigation').classList.toggle('open');el.setAttribute('aria-expanded',String(open));return;
    }
    if(el.dataset.nav){
      e.preventDefault();
      if(!$('#landing').hidden){}else{home();}
      document.querySelectorAll('.nav-link').forEach(n=>n.classList.toggle('active',n===el));
      $('#navigation').classList.remove('open');$('#menu-toggle').setAttribute('aria-expanded','false');
      if(el.dataset.nav==='home') window.scrollTo({top:0,behavior:'smooth'});
      else document.getElementById(el.dataset.nav)?.scrollIntoView({behavior:'smooth'});
      return;
    }
    if(el.id==='start-button' || el.id==='dashboard-button'){await enterDashboard();return;}
    if(el.dataset.tab){tab=el.dataset.tab;await renderWorkspace();return;}
    if(el.dataset.key){
      const input=$('#dial-number');if(!input) return;
      input.value=el.dataset.key==='⌫'?input.value.slice(0,-1):(input.value+el.dataset.key).slice(0,18);
      updateDial();return;
    }
    if(el.dataset.quickKey){
      const input=$('#quick-number');
      input.value=el.dataset.quickKey==='⌫'?input.value.slice(0,-1):(input.value+el.dataset.quickKey).slice(0,18);
      return;
    }
    if(el.id==='quick-call'){
      const n=$('#quick-number').value.replace(/[^+\d]/g,'');
      if(!validDialNumber(n)){e.preventDefault();toast('Enter a valid local emergency number.');}else el.href=dialUrl(n);
      return;
    }
    if(el.id==='call-link' && !validDialNumber(dialNumber)){e.preventDefault();toast('Choose a region or enter your emergency number.');return;}
    if(el.dataset.primary){
      cacheContacts(await api('/contacts/'+el.dataset.primary+'/primary',{}));
      await renderWorkspace();toast('SOS calling contact updated.');return;
    }
    if(el.dataset.edit){contactModal(contactCache.find(c=>c.id===el.dataset.edit));return;}
    if(el.dataset.verify){
      if(contactCache.find(c=>c.id===el.dataset.verify)?.verified){toast('Contact is already verified.');return;}
      await verifyContact(el.dataset.verify);return;
    }
    if(el.dataset.delete){
      modal('<h2>Delete contact?</h2><p class="muted">This contact will no longer receive SOS alerts.</p><div class="action-group"><button class="button danger" data-delete-confirm="'+el.dataset.delete+'">Delete</button>'+button('Cancel','close')+'</div>');return;
    }
    if(el.dataset.deleteConfirm){
      await api('/contacts/'+el.dataset.deleteConfirm+'/delete',{});closeModal();await renderWorkspace();toast('Contact deleted.');return;
    }
    const action=el.dataset.action;
    if(action==='theme'){setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');return;}
    if(action==='dial'){emergencyDial();return;}
    if(action==='retry-location'){retryLocation();return;}
    if(action==='manage-contacts'){closeModal();tab='contacts';await renderWorkspace();return;}
    if(action==='enter'){await enterDashboard();return;}
    if(action==='sos'){await activate();return;}
    if(action==='end'){await endSession();return;}
    if(action==='confirm-end'){await confirmEnd();return;}
    if(action==='add-contact'){contactModal();return;}
    if(action==='voice'){voice();return;}
    if(action==='correct'){
      const r=await api('/sessions/'+active.id+'/classify',{category:$('#category').value});
      active=r.session;updateStatus();$('#classification').textContent=r.result.reason;toast('Category saved.');return;
    }
    if(action==='copy'){
      try{await navigator.clipboard.writeText(trackingUrl);toast('Tracking link copied. Share only with trusted contacts.');}
      catch(_){modal('<h2>Tracking link</h2><p class="hint">Share only with trusted contacts.</p><input readonly value="'+esc(trackingUrl)+'">');}
      return;
    }
    if(action==='logout'){
      if(active){try{await api('/sessions/'+active.id+'/end',{});}catch(_){}}
      stopNativeLocation();
      stopWatch();
      if(firebase) await firebase.signOut(firebase.auth); else await api('/auth/logout',{});
      profile=null;currentUser=null;active=null;trackingUrl='';locationState='Location not requested';
      contactCache=[];primaryContactId=null;verifiedCount=0;
      $('#login-button').hidden=false;$('#register-button').hidden=false;$('#dashboard-button').hidden=true;
      home();toast('Signed out. Location updates have stopped.');return;
    }
    if(action==='reset'){
      if(!firebase){modal('<h2>Password reset</h2><p class="muted">Password reset is available when Firebase Authentication is configured. Local demo accounts cannot reset passwords.</p>'+button('Close','close'));return;}
      modal('<h2>Reset password</h2><form id="reset-form">'+field('Email address','email','email')+'<button class="button blue">Send reset email</button></form>');return;
    }
  }catch(err){showError(err);}
});
document.addEventListener('input',e=>{if(e.target.id==='dial-number') updateDial();});
document.addEventListener('change',e=>{
  if(e.target.id==='region'){ $('#dial-number').value=e.target.value;updateDial();}
  if(e.target.id==='quick-region'){ $('#quick-number').value=e.target.value;}
});
document.addEventListener('submit',async e=>{
  const form=e.target; if(!form.id) return;
  e.preventDefault();
  const data=Object.fromEntries(new FormData(form));
  const submit=form.querySelector('[type="submit"],button:not([type])');
  if(submit) submit.disabled=true;
  try{
    if(form.id==='auth-form'){
      const reg=form.dataset.register==='true';
      if(reg && data.password!==data.confirm) throw new Error('Passwords do not match.');
      if(reg && Boolean(data.contactName)!==Boolean(data.contactPhone)) throw new Error('Provide both contact name and number, or leave both blank.');
      if(firebase){
        if(reg){
          const credential=await firebase.createUserWithEmailAndPassword(firebase.auth,data.email,data.password);
          currentUser=credential.user;
          await api('/profile',{name:data.name,email:data.email,mobile:data.mobile});
        }else await firebase.signInWithEmailAndPassword(firebase.auth,data.email,data.password);
        currentUser=firebase.auth.currentUser;
      }else{
        const r=await api('/auth/'+(reg?'register':'login'),data);profile=r.profile;
      }
      await loadProfile();
      if(reg && data.contactName && data.contactPhone){
        try{await api('/contacts',{name:data.contactName,phone:data.contactPhone,relationship:'Emergency contact'});}
        catch(err){toast('Account created. Add the contact in Contacts: '+err.message);}
      }
      await enterDashboard();return;
    }
    if(form.id==='contact-form'){
      if(form.dataset.id) data.id=form.dataset.id;
      await api('/contacts',data);closeModal();await renderWorkspace();toast('Contact saved.');return;
    }
    if(form.id==='verify-form'){
      await api('/contacts/'+form.dataset.id+'/verify',data);closeModal();await renderWorkspace();toast('Contact verified.');return;
    }
    if(form.id==='profile-form'){
      const r=await api('/profile',data);profile=r.profile;await renderWorkspace();toast('Profile saved.');return;
    }
    if(form.id==='classify-form'){
      const r=await api('/sessions/'+active.id+'/classify',data);
      active=r.session;updateStatus();$('#classification').textContent=r.result.category+' · '+r.result.reason;
      $('#category').value=r.result.category;return;
    }
    if(form.id==='reset-form'){
      await firebase.sendPasswordResetEmail(firebase.auth,data.email);closeModal();toast('Reset email requested.');return;
    }
    if(form.id==='support-form'){
      const r=await api('/support',data);closeModal();toast(r.demo?'Demo feedback was not submitted.':'Feedback submitted to support.');return;
    }
  }catch(err){showError(err);}
  finally{if(submit) submit.disabled=false;}
});
const hero=$('.hero');
hero.addEventListener('pointermove',e=>{
  if(e.pointerType!=='mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r=hero.getBoundingClientRect(), x=(e.clientX-r.left)/r.width, y=(e.clientY-r.top)/r.height;
  hero.style.setProperty('--mx',x*100+'%');hero.style.setProperty('--my',y*100+'%');
  hero.style.setProperty('--px',(x-.5)*8+'px');hero.style.setProperty('--py',(y-.5)*6+'px');
});
hero.addEventListener('pointerleave',()=>{
  hero.style.setProperty('--px','0px');hero.style.setProperty('--py','0px');
  hero.style.setProperty('--mx','20%');hero.style.setProperty('--my','40%');
});
setup();
