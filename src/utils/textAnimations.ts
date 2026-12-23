import type { TextStyle } from '../types/editor';

export interface TextAnimationFrame {
  opacity: number;
  translateX: number;
  translateY: number;
  scale: number;
  /** When set (Typewriter), limits how many grapheme/characters are visible. */
  visibleRatio?: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
const easeOutBounce = (t: number) => {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  return 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
};

/** Evaluates CapCut-style In / Out / Loop text animations at `localTime` seconds into a clip. */
export function computeTextAnimation(
  style: Partial<TextStyle> | undefined,
  localTime: number,
  duration: number
): TextAnimationFrame {
  const frame: TextAnimationFrame = { opacity: 1, translateX: 0, translateY: 0, scale: 1 };
  if (!style || duration <= 0) return frame;

  const animDur = Math.max(0.1, Math.min(duration * 0.45, style.animationDuration ?? 0.35));
  const animIn = (style.animationIn ?? 'none') as string;
  const animOut = (style.animationOut ?? 'none') as string;
  const animLoop = (style.animationLoop ?? 'none') as string;

  // In animation
  if (animIn && animIn !== 'none' && localTime < animDur) {
    const p = clamp01(localTime / animDur);
    switch (animIn) {
      case 'Fade':
        frame.opacity *= p;
        break;
      case 'Pop':
        frame.opacity *= clamp01(p * 2.5);
        frame.scale *= Math.max(0.05, easeOutBack(p));
        break;
      case 'Slide Up':
        frame.opacity *= clamp01(p * 1.8);
        frame.translateY += (1 - p) * 36;
        break;
      case 'Slide Down':
        frame.opacity *= clamp01(p * 1.8);
        frame.translateY -= (1 - p) * 36;
        break;
      case 'Zoom In':
        frame.opacity *= p;
        frame.scale *= 0.6 + 0.4 * p;
        break;
      case 'Bounce':
        frame.opacity *= clamp01(p * 3);
        frame.translateY -= (1 - easeOutBounce(p)) * 45;
        break;
      case 'Typewriter':
        frame.visibleRatio = Math.max(0.05, p);
        break;
    }
  }

  // Out animation
  const remaining = duration - localTime;
  if (animOut && animOut !== 'none' && remaining < animDur) {
    const p = clamp01(remaining / animDur);
    switch (animOut) {
      case 'Fade':
        frame.opacity *= p;
        break;
      case 'Pop':
      case 'Zoom In':
        frame.opacity *= p;
        frame.scale *= 0.7 + 0.3 * p;
        break;
      case 'Slide Up':
        frame.opacity *= p;
        frame.translateY -= (1 - p) * 36;
        break;
      case 'Slide Down':
        frame.opacity *= p;
        frame.translateY += (1 - p) * 36;
        break;
      case 'Bounce':
        frame.opacity *= p;
        frame.translateY += (1 - p) * 28;
        break;
      case 'Typewriter':
        frame.visibleRatio = Math.min(frame.visibleRatio ?? 1, p);
        break;
    }
  }

  // Loop animation (runs gently across the clip)
  if (animLoop && animLoop !== 'none') {
    const phase = localTime * Math.PI * 2;
    switch (animLoop) {
      case 'Pulse':
      case 'Pop':
        frame.scale *= 1 + 0.05 * Math.sin(phase * 1.2);
        break;
      case 'Bounce':
      case 'Float':
        frame.translateY += 6 * Math.sin(phase * 0.9);
        break;
      case 'Fade':
      case 'Glow':
        frame.opacity *= 0.8 + 0.2 * Math.sin(phase * 1.1);
        break;
      case 'Jitter':
        frame.translateX += 3 * Math.sin(localTime * 37);
        frame.translateY += 2 * Math.cos(localTime * 29);
        break;
    }
  }

  return frame;
}

/** Builds ASS override tags matching the clip's In/Out animations for FFmpeg export. */
export function buildAssAnimationTags(
  style: Partial<TextStyle> | undefined,
  durationSec: number,
  posX: number,
  posY: number
): string {
  const animIn = (style?.animationIn ?? 'none') as string;
  const animOut = (style?.animationOut ?? 'none') as string;
  const ms = Math.round(Math.max(100, Math.min(durationSec * 450, (style?.animationDuration ?? 0.35) * 1000)));
  const totalMs = Math.max(ms, Math.round(durationSec * 1000));

  const fadeInMs = animIn !== 'none' ? ms : 0;
  const fadeOutMs = animOut !== 'none' ? ms : 0;
  const tags: string[] = [];

  if (fadeInMs > 0 || fadeOutMs > 0) {
    tags.push(`\\fad(${fadeInMs},${fadeOutMs})`);
  }

  if (animIn === 'Pop' || animIn === 'Zoom In') {
    tags.push(`\\fscx65\\fscy65\\t(0,${ms},\\fscx100\\fscy100)`);
  }
  if (animOut === 'Pop' || animOut === 'Zoom In') {
    tags.push(`\\t(${Math.max(0, totalMs - ms)},${totalMs},\\fscx70\\fscy70)`);
  }

  if (animIn === 'Slide Up') {
    tags.push(`\\move(${posX},${posY + 42},${posX},${posY},0,${ms})`);
  } else if (animIn === 'Slide Down') {
    tags.push(`\\move(${posX},${posY - 42},${posX},${posY},0,${ms})`);
  } else if (animIn === 'Bounce') {
    tags.push(`\\move(${posX},${posY - 48},${posX},${posY},0,${ms})`);
  } else {
    tags.push(`\\pos(${posX},${posY})`);
  }

  return tags.join('');
}

