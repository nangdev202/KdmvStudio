import { describe, expect, it } from 'vitest';
import { buildAssAnimationTags, computeTextAnimation } from './textAnimations';

describe('textAnimations', () => {
  it('computes Fade, Pop, Slide Up, and Typewriter animation frames', () => {
    const fade = computeTextAnimation({ animationIn: 'Fade', animationDuration: 0.4 }, 0.2, 3);
    expect(fade.opacity).toBeCloseTo(0.5, 2);

    const slide = computeTextAnimation({ animationIn: 'Slide Up', animationDuration: 0.4 }, 0, 3);
    expect(slide.translateY).toBeGreaterThan(20);

    const typewriter = computeTextAnimation({ animationIn: 'Typewriter', animationDuration: 0.5 }, 0.25, 3);
    expect(typewriter.visibleRatio).toBeCloseTo(0.5, 2);

    const pulse = computeTextAnimation({ animationLoop: 'Pulse' }, 0.2, 3);
    expect(pulse.scale).not.toBe(1);
  });

  it('builds ASS tags for Fade, Pop, and Slide Up', () => {
    const popTags = buildAssAnimationTags({ animationIn: 'Pop', animationOut: 'Fade', animationDuration: 0.3 }, 3, 960, 900);
    expect(popTags).toContain('\\fad(300,300)');
    expect(popTags).toContain('\\fscx65');
    expect(popTags).toContain('\\pos(960,900)');

    const slideTags = buildAssAnimationTags({ animationIn: 'Slide Up', animationDuration: 0.25 }, 2, 960, 900);
    expect(slideTags).toContain('\\move(960,942,960,900,0,250)');
  });
});

