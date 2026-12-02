import {importReport} from './report.js';
import {loadLocal, localAnswer} from './local-coach.js';

const $ = id => document.getElementById(id);
const ENDPOINT = 'https://climb-os.dylan-evans00.workers.dev/v1/coach';
const LEGACY_TOKEN = 'climbos-coach-access';
const DEVICE = 'crux_coach_device_v1';
const HISTORY = 'climbos_coach_history_v1';
const PROFILE = 'crux_coach_profile';
const DEFAULT_PROFILE = 'Consistent V6, close to V7. Goal: a V8 and a few V7s by the end of 2026. Usually four sessions per week. Comfortable on powerful overhangs. Fingers are a limiter. Previously dislocated left ring finger with reported persistent swelling.';
const REVIEW = 'Review this attempt. What timestamp should I replay, what can I learn from it, and what should I look for next?';
const savedHistory = load(HISTORY, []);
let history = (Array.isArray(savedHistory) ? savedHistory : []).filter(m => ['user','assistant'].includes(m?.role) && typeof m.content === 'string').slice(-30);
let report = null, active = null, attachmentVersion = 0, connecting = false;
let token = localStorage.getItem(DEVICE) || '';
let waiting = null;
let currentUtterance = null;
const speech = window.speechSynthesis;
const canSpeak = !!(speech && window.SpeechSynthesisUtterance);
const cloud = () => $('cruxMode').value === 'gemini';
const latestReply = () => history.findLast ? history.findLast(m => m.role === 'assistant') : history.slice().reverse().find(m => m.role === 'assistant');

function status(text) {
  $('coachStatus').textContent = text;
  $('motionCoachStatus').textContent = text;
}

function controls() {
  $('coachSend').disabled = !!active;
  $('cruxReview').disabled = !report || !!active;
  $('cruxDetach').disabled = !report;
  $('cruxSpeak').disabled = !canSpeak || !latestReply();
  $('cruxStop').disabled = !currentUtterance;
  $('cruxStop').hidden = !currentUtterance;
  $('cruxSpeak').hidden = !latestReply() || !canSpeak;
  $('motionCoachJump').hidden = !report;
}

function render(pending) {
  const log = $('coachMessages');
  const messages = pending ? [...history, {role:'user',content:pending}] : history;
  log.replaceChildren();
  for (const m of messages.length ? messages : [{role:'assistant',content:'What felt difficult on your last climb? Describe the move or tap Review a clip.'}]) {
    const bubble = document.createElement('div');
    bubble.className = 'coach-bubble ' + m.role;
    bubble.textContent = m.content;
    log.append(bubble);
  }
  log.scrollTop = log.scrollHeight;
  controls();
}

function stopVoice() {
  currentUtterance = null;
  speech?.cancel();
  $('cruxVoiceStatus').textContent = '';
  controls();
}

function speak(text) {
  if (!canSpeak || !text) return;
  stopVoice();
  const u = new SpeechSynthesisUtterance(text);
  currentUtterance = u;
  const voices = speech.getVoices();
  const voice = voices.find(v => v.lang === navigator.language) || voices.find(v => /^en\b/i.test(v.lang));
  if (voice) u.voice = voice;
  u.lang = voice?.lang || 'en-US';
  u.rate = .96;
  $('cruxVoiceStatus').textContent = 'Starting voice… If playback stays silent, tap Listen.';
  u.onstart = () => { if (currentUtterance === u) $('cruxVoiceStatus').textContent = 'Reading reply aloud…'; };
  function finish(message) {
    if (currentUtterance !== u) return;
    currentUtterance = null; $('cruxVoiceStatus').textContent = message; controls();
  }
  u.onend = () => finish('');
  u.onerror = () => finish('Playback stopped. Tap Listen to play it again.');
  try { speech.speak(u); } catch { finish('Tap Listen to start playback.'); }
  controls();
}

function cancelPending() {
  if (!active) return;
  const job = active;
  active = null;
  job.controller.abort();
  if (job.manual && !$('coachInput').value) $('coachInput').value = job.question;
  render();
}

async function workerRequest(method, access, signal, payload, url=ENDPOINT) {
  const headers = {Authorization:'Bearer ' + access};
  if (payload) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(url, {method, headers, body:payload && JSON.stringify(payload), signal, cache:'no-store', redirect:'error', credentials:'omit'});
  } catch (e) {
    if (signal.aborted) throw e;
    throw Error('Cannot reach your Worker. Check your connection and open CRUX on your GitHub Pages site.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(typeof data?.error === 'string' ? data.error : 'Connection failed. Try again.');
    error.status = res.status;
    throw error;
  }
  return data;
}

function recentHistory() {
  // Send complete exchanges, including histories produced by older app versions.
  const pairs = [];
  for (let i = 1; i < history.length; i++) {
    if (history[i-1].role === 'user' && history[i].role === 'assistant') pairs.push(history[i-1], history[i]);
  }
  return pairs.slice(-12).map(m => ({role:m.role, content:m.content.slice(0,2500)}));
}

async function send(question, manual=false) {
  if (!question || active) return;
  if (cloud() && !token) {
    waiting = {question,manual,attachmentVersion};
    $('cruxPair').hidden = false;
    status('Choose your phone pass above. Your question will send when connected.');
    $('cruxPair').scrollIntoView({block:'center'});
    return;
  }
  const job = {controller:new AbortController(), question, manual};
  active = job;
  if (manual) $('coachInput').value = '';
  render(question);
  status(cloud() ? 'Asking Gemini…' : 'Reviewing on device…');
  const timer = setTimeout(() => job.controller.abort(), 45000);
  try {
    const payload = {question, history:recentHistory(), context:{profile:load(PROFILE,DEFAULT_PROFILE), ...coachSessionContext()}, report};
    let answer;
    if (cloud()) {
      const data = await workerRequest('POST', token, job.controller.signal, payload);
      if (typeof data?.reply !== 'string' || !data.reply.trim()) throw Error('The Worker returned no reply. Deploy the included Gemini Worker.');
      answer = {reply:data.reply, label:'Gemini'};
    } else answer = await localAnswer(payload);
    if (active !== job) return;
    history.push({role:'user',content:question},{role:'assistant',content:answer.reply});
    history = history.slice(-30);
    save(HISTORY, history);
    status(answer.label + ' replied.');
    if ($('cruxAutoSpeak').checked) speak(answer.reply);
  } catch (e) {
    if (active !== job) return;
    if (manual && !$('coachInput').value) $('coachInput').value = question;
    if (cloud() && e.status === 401) {
      token = ''; localStorage.removeItem(DEVICE);
      waiting = {question,manual,attachmentVersion}; modeUI();
    }
    status(job.controller.signal.aborted ? 'Request timed out. Try again.' : e.message);
  } finally {
    clearTimeout(timer);
    if (active === job) { active = null; render(); }
  }
}

function attach(next) {
  waiting = null; cancelPending();
  attachmentVersion++;
  report = next;
  $('cruxAttachment').textContent = !next ? 'No motion report attached.' :
    [next.kind, next.sampledFrames + ' sampled frames', Math.round(next.coverage * 100) + '% torso coverage',
      'through ' + next.sampledThrough.toFixed(1) + 's', next.partial === null ? 'completion unknown' : next.partial ? 'partial analysis' : ''].filter(Boolean).join(' · ');
  controls();
}
function receive(next) {
  attach(next);
  if (next.partial) { status('Partial analysis attached. Tap Review latest attempt to discuss the available frames.'); return; }
  if ($('cruxAuto').checked) send(REVIEW);
  else status('Report attached. Tap Review latest attempt when ready.');
}
window.addEventListener('crux-motion', e => receive(e.detail));
window.addEventListener('crux-motion-clear', () => { attach(null); status(''); $('cruxImportStatus').textContent = ''; });
$('cruxImport').onchange = async e => {
  const input = e.currentTarget, file = input.files[0];
  if (!file) return;
  input.value = '';
  const version = ++attachmentVersion;
  try {
    if (file.size > 5 * 1024 * 1024) throw Error('Choose a CRUX JSON export smaller than 5 MB.');
    const next = importReport(JSON.parse(await file.text()));
    if (version !== attachmentVersion) return;
    $('cruxImportStatus').textContent = 'Imported ' + file.name;
    receive(next);
  } catch (err) {
    if (version === attachmentVersion) $('cruxImportStatus').textContent = err instanceof SyntaxError ? 'This file does not contain valid JSON.' : err.message;
  }
};
$('cruxDetach').onclick = () => { attach(null); status('Report detached.'); $('cruxImportStatus').textContent=''; };
$('cruxReview').onclick = () => { if (report) send(REVIEW); };
$('coachSend').onclick = () => send($('coachInput').value.trim(), true);
$('motionCoachJump').onclick = () => {
  $('motionLab').open = false;
  $('coachMessages').scrollIntoView({block:'center'});
};
$('coachClear').onclick = () => {
  if (!confirm('Clear your saved coaching conversation?')) return;
  waiting=null; cancelPending(); stopVoice(); history = []; save(HISTORY,history); render(); status('Conversation cleared.');
};

function modeUI() {
  $('cruxCloud').hidden = !cloud();
  $('cruxLocal').hidden = cloud();
  $('cruxPair').hidden = !cloud() || Boolean(token);
  $('cruxForget').hidden = !token;
}
$('cruxMode').value = load('crux_coach_mode','gemini') === 'local' ? 'local' : 'gemini';
$('cruxMode').onchange = () => { waiting=null; cancelPending(); stopVoice(); save('crux_coach_mode',$('cruxMode').value); modeUI(); status(''); };

async function connect(candidate) {
  if (connecting) return;
  connecting = true;
  $('phonePass').disabled = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    $('cruxConnection').textContent = 'Connecting…';
    const data = await workerRequest('POST',candidate,controller.signal,undefined,new URL('/v1/device',ENDPOINT).href);
    if (typeof data?.device !== 'string' || !data.device.startsWith('d1.')) throw Error('Deploy the CRUX 7.2 backend, then choose the pass again.');
    localStorage.setItem(DEVICE,data.device);
    token = data.device;
    sessionStorage.removeItem(LEGACY_TOKEN);
    modeUI(); status('Connected. Your coach is ready.');
    const queued = waiting;
    waiting = null;
    if (cloud() && queued && queued.attachmentVersion === attachmentVersion &&
        (!queued.manual || $('coachInput').value.trim() === queued.question)) {
      await send(queued.question,queued.manual);
    }
  } catch (e) {
    $('cruxConnection').textContent = controller.signal.aborted ? 'Connection timed out. Choose the pass again.' :
      e.status === 404 ? 'The old Worker is still live. Deploy the backend from this update and try again.' : e.message;
  } finally { clearTimeout(timer); connecting=false; $('phonePass').disabled=false; }
}

$('phonePass').onchange = async event => {
  const input = event.currentTarget, file = input.files[0];
  if (!file) return;
  input.value = '';
  try {
    if (file.size > 256) throw Error();
    const pass = (await file.text()).trim();
    if (!/^crux-phone-[A-Za-z0-9_-]{43}$/.test(pass)) throw Error();
    await connect(pass);
  } catch { $('cruxConnection').textContent = 'Choose the private CRUX-Phone-Pass.txt file.'; }
};
$('cruxForget').onclick = () => {
  waiting=null; cancelPending(); stopVoice();
  token=''; localStorage.removeItem(DEVICE); sessionStorage.removeItem(LEGACY_TOKEN);
  $('cruxConnection').textContent=''; modeUI(); status('This phone is disconnected.');
};
$('cruxProfile').value = load(PROFILE, DEFAULT_PROFILE);
$('cruxProfileSave').onclick = () => { save(PROFILE,$('cruxProfile').value.trim()); $('cruxProfileStatus').textContent='Profile saved on this device.'; };
$('cruxLoad').onclick = async () => {
  const button=$('cruxLoad'), label=$('cruxModelStatus');
  if (!$('cruxConsent').checked) { label.textContent='Allow the model download first.'; return; }
  button.disabled=true;
  try { await loadLocal(text=>label.textContent=text); label.textContent='Local AI ready.'; }
  catch(e) { label.textContent=e.message; button.disabled=false; }
};
$('cruxAuto').checked = load('crux_auto_review', true);
$('cruxAuto').onchange = () => save('crux_auto_review',$('cruxAuto').checked);
$('cruxAutoSpeak').checked = canSpeak && load('crux_voice',false);
$('cruxAutoSpeak').disabled = !canSpeak;
$('cruxAutoSpeak').onchange = e => {
  save('crux_voice',e.target.checked);
  if (e.target.checked) speak('Spoken feedback is on.'); else stopVoice();
};
$('cruxSpeak').onclick = () => speak(latestReply()?.content);
$('cruxStop').onclick = stopVoice;
window.addEventListener('pagehide', () => { if (currentUtterance) stopVoice(); });
if (!canSpeak) $('cruxVoiceStatus').textContent = 'Speech playback is unavailable in this browser.';
$('coachSettings').open = false;
attach(null); modeUI(); render();

const previousAccess = sessionStorage.getItem(LEGACY_TOKEN);
if (cloud() && !token && previousAccess) connect(previousAccess);
