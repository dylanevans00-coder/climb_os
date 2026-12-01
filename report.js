import {summarize} from './intelligence.js';

export function makeReport(samples, {width, height, kind, partial, clipDuration=null}) {
  const dimensionsKnown = width > 0 && height > 0;
  const {rows, notes, coverage} = summarize(samples, dimensionsKnown ? width : 1, dimensionsKnown ? height : 1);
  const sampledThrough = samples.at(-1)?.t ?? 0;
  const count = Math.min(60, rows.length);
  const timeline = Array.from({length:count}, (_, i) => {
    const index = count <= 1 ? 0 : Math.round(i * (rows.length - 1) / (count - 1));
    return {t:rows[index].t, elbows:rows[index].a};
  });
  return {
    kind, partial, clipDuration, sampledFrames:samples.length, sampledThrough, trackedFrames:rows.length,
    coverage, elbowOrder:['left','right'], angleUnit:'projected degrees', timeline,
    cues:kind === 'video' ? notes.filter(n => dimensionsKnown || n.title !== 'Largest visible hip transition') : []
  };
}

export function importReport(data) {
  if (![1,2].includes(data?.version) || !Array.isArray(data.samples) || !data.samples.length || data.samples.length > 240)
    throw Error('Choose a CRUX Motion Lab export with 1–240 sampled frames.');
  if (data.version === 2 && (!['photo','video'].includes(data.kind) || typeof data.partial !== 'boolean' ||
      !Number.isFinite(data.width) || data.width <= 0 || !Number.isFinite(data.height) || data.height <= 0 ||
      (data.kind === 'photo' && data.samples.length !== 1)))
    throw Error('Report metadata is incomplete.');
  let previous = -1;
  for (const sample of data.samples) {
    if (!Number.isFinite(sample?.t) || sample.t < 0 || sample.t <= previous ||
        !(sample.p === null || (Array.isArray(sample.p) && sample.p.length === 33 && sample.p.every(p =>
          p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility == null || Number.isFinite(p.visibility))))) ||
        !Array.isArray(sample.a) || (sample.p ? sample.a.length !== 2 : sample.a.length !== 0) ||
        !sample.a.every(a => a === null || (Number.isFinite(a) && a >= 0 && a <= 180)))
      throw Error('This report contains invalid timestamps, landmarks or angles.');
    previous = sample.t;
  }
  const legacy = data.version === 1;
  return makeReport(data.samples, {
    kind:legacy ? (data.samples.length === 1 ? 'single frame' : 'video') : data.kind,
    partial:legacy ? null : data.partial,
    width:legacy ? null : data.width, height:legacy ? null : data.height,
    clipDuration:!legacy && Number.isFinite(data.clipDuration) ? data.clipDuration : null
  });
}
