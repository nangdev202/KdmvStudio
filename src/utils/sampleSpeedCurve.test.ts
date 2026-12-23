import { describe, expect, it } from 'vitest';
import { sampleSpeedCurve } from './sampleSpeedCurve';

describe('sampleSpeedCurve',()=>{
  it('interpolates and clamps timeline time while preserving the final keyframe past its endpoint',()=>{
    const points=[{x:0,y:.5},{x:.5,y:2},{x:1,y:.75}];expect(sampleSpeedCurve(points,.25)).toBeCloseTo(1.25);expect(sampleSpeedCurve(points,2)).toBe(.75);expect(sampleSpeedCurve(points,-1)).toBe(.5);
  });
  it('returns a stable default when there are no finite points',()=>expect(sampleSpeedCurve([{x:NaN,y:2}],.5)).toBe(1));
});
