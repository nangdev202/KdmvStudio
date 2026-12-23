import { expect, it } from 'vitest';
import { MAX_ZOOM, MIN_ZOOM, sliderToZoom, zoomForSpan, zoomToSlider } from './timelineZoom';

it('fits a whole episode on screen', () => {
  const zoom = zoomForSpan(1300, 2537);
  expect(zoom * 2537).toBeLessThanOrEqual(1300);
});

it('maps the slider ends to the limits and back', () => {
  expect(sliderToZoom(0)).toBeCloseTo(MIN_ZOOM);
  expect(sliderToZoom(1000)).toBeCloseTo(MAX_ZOOM);
  expect(zoomToSlider(sliderToZoom(500))).toBe(500);
});
