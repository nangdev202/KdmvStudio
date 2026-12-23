/** Timeline scale in pixels per second: from a whole episode on screen down to single words. */
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 300;

export const clampZoom = (zoom: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));

/** The slider is logarithmic, so each step changes the scale by the same proportion at both ends. */
export const sliderToZoom = (position: number) => clampZoom(MIN_ZOOM * (MAX_ZOOM / MIN_ZOOM) ** (position / 1000));
export const zoomToSlider = (zoom: number) => Math.round((1000 * Math.log(clampZoom(zoom) / MIN_ZOOM)) / Math.log(MAX_ZOOM / MIN_ZOOM));

/** The scale at which `seconds` of timeline fill `width` pixels. */
export const zoomForSpan = (width: number, seconds: number) => clampZoom((width - 40) / Math.max(1, seconds));
