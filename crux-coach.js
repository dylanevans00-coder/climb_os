import {importReport} from './report.js';
import {loadLocal, localAnswer} from './local-coach.js';

const $ = id => document.getElementById(id);
const ENDPOINT = 'https://climb-os.dylan-evans00.workers.dev/v1/coach';
const TOKEN = 'climbos-coach-access';
const HISTORY = 'climbos_coach_history_v1';
const PROFILE = 'crux_coach_profile';
const DEFAULT_PROFILE = 'Consistent V6, close to V7. Goal: a V8 and a few V7s by the end of 2026. Usually four sessions per week. Comfortable on powerful overhangs. Fingers are a limiter. Previously dislocated left ring finger with reported persistent swelling.';
const REVIEW = 'Review this attempt. What timestamp should I replay, what can I learn from it, and what should I look for next?';
const savedHistory = load(HISTORY, []);
let history = (Array.isArray(savedHistory) ? savedHistory : []).filter(m => ['user','assistant'].includes(m?.role) && typeof m.content === 'string').slice(-30);
let report = null, active = null, attachmentVersion = 0, connecting = false;
let token = sessionStorage.getItem(TOKEN) || '';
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
}

function render(pending) {
  const log = $('coachMessages');
  const messages = pending ? [...history, {role:'user',content:pending}] : history;
  log.replaceChildren();
  for (const m of messages.length ? messages : [{role:'assistant',content:'What felt difficult on your last climb? Describe the move or analyze a clip in Motion Lab.'}]) {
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
  $('cruxVoiceStatus').textContent = 'Starting voice… If playback stays silent, tap Read last reply.';
  u.onstart = () => { if (currentUtterance === u) $('cruxVoiceStatus').textContent = 'Reading reply aloud…'; };
  function finish(message) {
    if (currentUtterance !== u) return;
    currentUtterance = null; $('cruxVoiceStatus').textContent = message; controls();
  }
  u.onend = () => finish('');
  u.onerror = () => finish('Playback stopped. Tap Read last reply to play it again.');
  try { speech.speak(u); } catch { finish('Tap Read last reply to start playback.'); }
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

async function workerRequest(method, access, signal, payload) {
  const headers = {Authorization:'Bearer ' + access};
  if (payload) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(ENDPOINT, {method, headers, body:payload && JSON.stringify(payload), signal, cache:'no-store', redirect:'error', credentials:'omit'});
  } catch (e) {
    if (signal.aborted) throw e;
    throw Error('Cannot reach your Worker. Check your connection and open CRUX on your GitHub Pages site.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Error(typeof data?.error === 'string' ? data.error : 'Worker returned HTTP ' + res.status + '.');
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
    $('coachSettings').open = true;
    status('Connect your Worker in Coach settings, then send your question or tap Review latest attempt.');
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
    status(job.controller.signal.aborted ? 'Request timed out. Try again.' : e.message);
  } finally {
    clearTimeout(timer);
    if (active === job) { active = null; render(); }
  }
}

function attach(next) {
  cancelPending();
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
$('motionCoachJump').onclick = () => $('coachMessages').scrollIntoView({block:'center'});
$('coachClear').onclick = () => {
  if (!confirm('Clear your saved coaching conversation?')) return;
  cancelPending(); stopVoice(); history = []; save(HISTORY,history); render(); status('Conversation cleared.');
};

function modeUI() {
  $('cruxCloud').hidden = !cloud();
  $('cruxLocal').hidden = cloud();
  $('cruxConnection').textContent = token ? 'Worker token saved for this browser session.' : 'Connect with your Worker access token. Your Gemini key belongs in Cloudflare.';
}
$('cruxMode').value = load('crux_coach_mode','gemini') === 'local' ? 'local' : 'gemini';
$('cruxMode').onchange = () => { cancelPending(); stopVoice(); save('crux_coach_mode',$('cruxMode').value); modeUI(); status(''); };
$('cruxConnect').onclick = async () => {
  if (connecting) return;
  const candidate = $('coachAccess').value.trim() || token;
  if (!candidate || candidate.startsWith('AIza')) { $('cruxConnection').textContent = 'Enter COACH_ACCESS_TOKEN from your Worker. Keep your Google key in Cloudflare.'; return; }
  connecting = true; $('cruxConnect').disabled = true; $('cruxForget').disabled = true;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 12000);
  try {
    $('cruxConnection').textContent = 'Checking Worker…';
    const data = await workerRequest('GET',candidate,controller.signal);
    if (data?.service !== 'crux-gemini' || !data.configured) throw Error('This Worker is running the older backend. Deploy the worker.js in this update.');
    sessionStorage.setItem(TOKEN,candidate); token=candidate; $('coachAccess').value='';
    $('cruxConnection').textContent = 'Worker connected. Gemini key configured.';
    status(report ? 'Worker connected. Tap Review latest attempt.' : 'Worker connected. Ask a question or analyze a clip.');
  } catch(e) { $('cruxConnection').textContent = controller.signal.aborted ? 'Connection check timed out.' : e.message; }
  finally { clearTimeout(timer); connecting=false; $('cruxConnect').disabled=false; $('cruxForget').disabled=false; }
};
$('cruxForget').onclick = () => { cancelPending(); sessionStorage.removeItem(TOKEN); token=''; $('coachAccess').value=''; modeUI(); status('Worker token removed.'); };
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
$('coachSettings').open = cloud() && !token;
attach(null); modeUI(); render();
