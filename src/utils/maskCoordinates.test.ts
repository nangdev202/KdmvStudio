import { describe,expect,it } from 'vitest'; import { clampScale, maskToPreviewPoint,pointerDeltaToMask, snapRotation, type MaskDeltaInput } from './maskCoordinates';
describe('mask coordinates',()=>{it('round trips 16:9 deltas',()=>{const rect={width:1600,height:900},d=pointerDeltaToMask({dx:80,dy:-45,zoom:1,rotation:0,rect,aspectRatio:'16:9'}),p=maskToPreviewPoint({x:d.x,y:d.y},rect,'16:9');expect(p.x).toBeCloseTo(880);expect(p.y).toBeCloseTo(405)});it('round trips 9:16 deltas',()=>{const rect={width:900,height:1600},d=pointerDeltaToMask({dx:-45,dy:80,zoom:1,rotation:0,rect,aspectRatio:'9:16'}),p=maskToPreviewPoint({x:d.x,y:d.y},rect,'9:16');expect(p.x).toBeCloseTo(405);expect(p.y).toBeCloseTo(880)})});

describe('mask pointer math, fixed values', () => {
  const rect = { width: 1600, height: 900 };
  const move = (more: Partial<MaskDeltaInput> = {}) => pointerDeltaToMask({ dx: 80, dy: -45, rotation: 0, rect, aspectRatio: '16:9', ...more });

  it('turns pixels into mask units, rotation, scale and feather', () => {
    const d = move();
    expect([d.x, d.y, d.rotationDelta]).toEqual([0.1, -0.1, 20]);
    expect(d.scaleDelta).toBeCloseTo(0.070711, 6);
    expect(d.featherDelta).toBeCloseTo(9.178780, 6);
  });

  it('moves half as far at double zoom', () => {
    expect(move({ zoom: 2 })).toMatchObject({ x: 0.05, y: -0.05, rotationDelta: 10 });
  });

  it('follows the rotation of the picture', () => {
    const d = move({ dx: 90, dy: 0, rotation: 90 });
    expect(d.x).toBeCloseTo(0);
    expect(d.y).toBeCloseTo(-0.2);
  });

  it('keeps scale in range and snaps only near a right or half angle', () => {
    expect([clampScale(-1), clampScale(1), clampScale(9)]).toEqual([0.05, 1, 3]);
    expect([snapRotation(43), snapRotation(30), snapRotation(92), snapRotation(-178), snapRotation(364)]).toEqual([45, 30, 90, -180, 0]);
  });
});
