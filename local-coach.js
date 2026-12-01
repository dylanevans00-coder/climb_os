let engine;

export async function loadLocal(progress) {
  if (engine) return;
  if (!navigator.gpu) throw Error('WebGPU is unavailable on this device.');
  const {CreateMLCEngine} = await import('https://esm.run/@mlc-ai/web-llm@0.2.79');
  engine = await CreateMLCEngine('Qwen2.5-0.5B-Instruct-q4f16_1-MLC', {initProgressCallback:p => progress(p.text)});
}

export async function localAnswer(payload) {
  const {question, report, context, history} = payload;
  if (!engine) {
    if (!report) return {reply:'Analyze a clip or import its motion report for a local measurement review. Connect Gemini or load the local model for conversational coaching.', label:'Local measurement review'};
    const observations = report.cues.map(n => n.t.toFixed(1) + 's — ' + n.title + '. ' + n.detail);
    const limits = report.kind !== 'video' || report.coverage < .6 || report.trackedFrames < 4;
    return {label:'Local measurement review', reply:[
      'Torso tracking covered ' + Math.round(report.coverage * 100) + '% of sampled frames.' + (report.partial ? ' This analysis stopped early.' : ''),
      limits ? 'There are too few reliable sequential measurements for a movement cue.' : observations.join('\n') || 'No timestamp crossed the review thresholds.'
    ].join('\n\n')};
  }
  const result = await engine.chat.completions.create({messages:[
    {role:'system', content:'Coach a climber concisely using only supplied measurements. Do not diagnose injuries or infer causes, grip force, falls or hold contact from 2D landmarks. Account for reported swelling and avoid maximal loading.'},
    ...history.slice(-4), {role:'user',content:question + '\n' + JSON.stringify({context,report:report && {...report,timeline:report.timeline.slice(0,8)}})}
  ], max_tokens:350});
  const reply = result.choices[0]?.message?.content?.trim();
  if (!reply) throw Error('The local model returned an empty reply.');
  return {reply, label:'Local AI'};
}
