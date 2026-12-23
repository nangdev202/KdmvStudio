export async function decodeAudioPeaks(src: string, bins = 160) {
  const buffer = await (await fetch(src)).arrayBuffer();
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(buffer);
    const channel = audio.getChannelData(0);
    const step = Math.max(1, Math.floor(channel.length / bins));
    const peaks = Array.from({ length: bins }, (_, i) => {
      let peak = 0;
      for (let j = i * step; j < Math.min(channel.length, (i + 1) * step); j++) peak = Math.max(peak, Math.abs(channel[j]));
      return peak;
    });
    return { peaks, duration: audio.duration };
  } finally {
    await context.close();
  }
}
