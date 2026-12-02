import {runFfmpeg} from './runtime.mjs';

export const analysisParameters = {version:1, sampleRate:24000, analysisRate:60, fftSize:2048, bandCount:96};

export function decodeAnalysisSamples(source) {
  const pcm = runFfmpeg(['-v','error','-i',source,'-map','0:a:0','-ac','2',
    '-ar',String(analysisParameters.sampleRate),'-f','f32le','pipe:1'],true);
  if(!pcm.length) throw new Error('音频没有可分析的采样。');
  return new Float32Array(pcm.buffer,pcm.byteOffset,pcm.byteLength/4);
}

export function analyzeSpectrum(samples, onProgress = () => {}) {
  const {sampleRate, analysisRate, fftSize:size, bandCount} = analysisParameters;
  const hop = sampleRate / analysisRate;
  const sampleCount = samples.length / 2;
  const frameCount = Math.ceil(sampleCount / hop);
  const duration = sampleCount / sampleRate;
  if (frameCount < 1) throw new Error('音频没有可分析的采样。');
  const window = Float64Array.from({length: size}, (_, n) => 0.5 - 0.5 * Math.cos(2 * Math.PI * n / (size - 1)));
  const windowGain = window.reduce((sum, value) => sum + value, 0);
  const reversal = new Uint16Array(size);
  const cosine = Float64Array.from({length: size / 2}, (_, i) => Math.cos(-2 * Math.PI * i / size));
  const sine = Float64Array.from({length: size / 2}, (_, i) => Math.sin(-2 * Math.PI * i / size));
  for (let i = 1; i < size; i++) reversal[i] = (reversal[i >> 1] >> 1) | ((i & 1) * size / 2);

  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const spectrum = new Float64Array(size / 2);
  function addSpectrum(start, channel) {
    imag.fill(0);
    for (let j = 0; j < size; j++) {
      real[reversal[j]] = (samples[(start + j) * 2 + channel] ?? 0) * window[j];
    }
    for (let width = 2; width <= size; width *= 2) {
      const half = width / 2;
      for (let block = 0; block < size; block += width) {
        for (let j = 0; j < half; j++) {
          const angle = j * size / width;
          const a = block + j;
          const b = a + half;
          const r = real[b] * cosine[angle] - imag[b] * sine[angle];
          const i = real[b] * sine[angle] + imag[b] * cosine[angle];
          real[b] = real[a] - r;
          imag[b] = imag[a] - i;
          real[a] += r;
          imag[a] += i;
        }
      }
    }
    for (let bin = 1; bin < spectrum.length; bin++) spectrum[bin] += (real[bin] ** 2 + imag[bin] ** 2) * 2 / windowGain ** 2;
  }

  const edges = Array.from({length: bandCount + 1}, (_, i) => 38 * (11500 / 38) ** (i / bandCount));
  const binsFor = (lo, hi) => [Math.max(1, Math.ceil(lo * size / sampleRate)), Math.min(size / 2, Math.ceil(hi * size / sampleRate))];
  const groups = [[38, 160], [160, 2300], [2300, 11500]].map(([lo, hi]) => binsFor(lo, hi));
  const storage = new Float32Array(frameCount * (bandCount + 5));
  const levels = Array.from({length: 5}, () => new Float32Array(frameCount));
  const previous = new Float32Array(bandCount);
  const bandRanges = edges.slice(0, -1).map((lo, i) => {
    const [first, last] = binsFor(lo, edges[i + 1]);
    return {first, last, center: Math.sqrt(lo * edges[i + 1]) * size / sampleRate};
  });
  let fluxAverage = 0;
  const reportEvery = Math.max(1, Math.floor(frameCount / 40));
  for (let frame = 0; frame < frameCount; frame++) {
    const base = frame * (bandCount + 5);
    const center = frame * hop;
    const start = center - size / 2;
    spectrum.fill(0);
    addSpectrum(start, 0);
    addSpectrum(start, 1);

    let energy = 0;
    for (let j = Math.max(0, start); j < Math.min(sampleCount, start + size); j++) {
      energy += (samples[j * 2] ** 2 + samples[j * 2 + 1] ** 2) / 2;
    }
    levels[0][frame] = Math.sqrt(energy / size);
    groups.forEach(([first, last], i) => {
      let power = 0;
      for (let bin = first; bin < last; bin++) power += spectrum[bin];
      levels[i + 1][frame] = Math.sqrt(power);
    });

    let flux = 0;
    bandRanges.forEach(({first, last, center: bandCenter}, i) => {
      let power = 0;
      for (let bin = first; bin < last; bin++) power = Math.max(power, spectrum[bin]);
      if (last <= first) {
        const bin = Math.max(1, Math.floor(bandCenter));
        const weight = Math.max(0, bandCenter - bin);
        power = spectrum[bin] * (1 - weight) + spectrum[bin + 1] * weight;
      }
      const amplitude = Math.sqrt(power) * (edges[i] / 200) ** 0.14;
      const compressed = Math.log1p(amplitude * 90);
      storage[base + i] = compressed;
      flux += Math.max(0, compressed - previous[i]);
      previous[i] = compressed;
    });
    flux /= bandCount;
    levels[4][frame] = Math.max(0, flux - fluxAverage * 1.2);
    fluxAverage = fluxAverage * 0.94 + flux * 0.06;
    if ((frame + 1) % reportEvery === 0) onProgress((frame + 1) / frameCount);
  }

  function percentile(values, proportion) {
    const ordered = values.filter((value) => value > 0.0001).sort();
    return ordered[Math.floor((ordered.length - 1) * proportion)] || 1;
  }
  const levelCeilings = levels.map((values) => percentile(values, 0.96));
  const spectrumCeiling = percentile(storage, 0.92);
  const output = Buffer.alloc(storage.length);
  const activity = new Float32Array(frameCount);
  let onsetEnvelope = 0;
  for (let frame = 0; frame < frameCount; frame++) {
    const base = frame * (bandCount + 5);
    for (let i = 0; i < bandCount; i++) {
      output[base + i] = Math.round(255 * Math.min(1, Math.max(0, (storage[base + i] / spectrumCeiling - 0.12) / 1.09)));
    }
    for (let i = 0; i < levels.length; i++) {
      const level = Math.min(1, levels[i][frame] / levelCeilings[i]);
      if (i === 4) onsetEnvelope = Math.max(level, onsetEnvelope * 0.67);
      output[base + bandCount + i] = Math.round(255 * (i === 4 ? onsetEnvelope : level));
    }
    activity[frame] = 0.42 * levels[0][frame] / levelCeilings[0] +
      0.35 * levels[1][frame] / levelCeilings[1] + 0.23 * onsetEnvelope;
  }

  // Use the most rhythmically active 15 seconds in the early part of the song.
  const span = Math.min(frameCount, 15 * analysisRate);
  let previewStart = 0;
  let bestScore = -1;
  const minStart = duration >= 45 ? 15 : 0;
  const maxStart = Math.min(Math.max(0, Math.floor(duration) - 15), 105);
  for (let seconds = minStart; seconds <= maxStart; seconds++) {
    const start = seconds * analysisRate;
    const windowScore = activity.subarray(start, start + span).reduce((sum, value) => sum + value, 0);
    if (windowScore > bestScore) {
      bestScore = windowScore;
      previewStart = seconds;
    }
  }
  return {data:output, info:{duration,analysisRate,bandCount,frameCount,sampleRate,fftSize:size,previewStart,
    channels:['rms','bass','mid','treble','onset']}};
}
