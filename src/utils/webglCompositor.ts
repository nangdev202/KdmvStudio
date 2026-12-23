/** Draws a video frame or picture with its chroma key, up to three 3D LUTs and its mask, as the export will. */
import type { CubeLut } from './cubeLut';
import { hasMask, keyValues, maskAlpha, type Key, type Mask } from '../../electron/compositing';

export interface Cutout { key?: Key; mask?: Mask; mirrored?: boolean; }

export interface WebGLPreviewCompositorOptions {
  onContextChange?: (lost: boolean) => void;
}

export const MAX_PREVIEW_LUTS = 3;

export type FrameSource = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

const VERTEX = 'attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0,1);}';

const FRAGMENT = `
precision highp float;
varying vec2 uv;
uniform sampler2D source;
uniform sampler2D lut0, lut1, lut2;
uniform float size0, size1, size2;
uniform sampler2D mask;
uniform bool keyed, masked, mirrored;
uniform vec2 texel, keyUv;
uniform float similarity, blend, spill, blueScreen;

// distance from the key colour in video chroma, as FFmpeg's chromakey measures it
float away(vec2 at) {
  vec3 c = texture2D(source, at).rgb * 255.;
  vec2 d = vec2(128. + dot(c, vec3(-.148223, -.290993, .439216)), 128. + dot(c, vec3(.439216, -.367788, -.071427))) - keyUv;
  return sqrt(dot(d, d) / 130050.);
}

vec3 point(sampler2D t, float n, vec3 i) {
  return texture2D(t, vec2((i.r + .5) / n, (i.b * n + i.g + .5) / (n * n))).rgb;
}

// tetrahedral interpolation, as FFmpeg's lut3d does it
vec3 apply(sampler2D t, float n, vec3 c) {
  vec3 p = clamp(c, 0., 1.) * (n - 1.);
  vec3 i = min(floor(p), vec3(n - 2.));
  vec3 f = p - i;
  vec3 a, b;
  vec3 w;
  if (f.r >= f.g) {
    if (f.g >= f.b) { a = vec3(1,0,0); b = vec3(1,1,0); w = f.rgb; }
    else if (f.r >= f.b) { a = vec3(1,0,0); b = vec3(1,0,1); w = f.rbg; }
    else { a = vec3(0,0,1); b = vec3(1,0,1); w = f.brg; }
  } else {
    if (f.b >= f.g) { a = vec3(0,0,1); b = vec3(0,1,1); w = f.bgr; }
    else if (f.b >= f.r) { a = vec3(0,1,0); b = vec3(0,1,1); w = f.gbr; }
    else { a = vec3(0,1,0); b = vec3(1,1,0); w = f.grb; }
  }
  vec3 c0 = point(t, n, i);
  vec3 c1 = point(t, n, i + a);
  vec3 c2 = point(t, n, i + b);
  vec3 c3 = point(t, n, i + 1.);
  return c0 + w.x * (c1 - c0) + w.y * (c2 - c1) + w.z * (c3 - c2);
}

void main() {
  vec4 colour = texture2D(source, uv);
  if (keyed) {
    float d = 0.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) d += away(uv + vec2(x, y) * texel);
    d /= 9.;
    colour.a *= blend > .0001 ? clamp((d - similarity) / blend, 0., 1.) : step(similarity, d);
    // and despill, as FFmpeg's filter of that name
    if (blueScreen > .5) colour.b -= spill * max(0., colour.b - (colour.r + colour.g) / 2.);
    else colour.g -= spill * max(0., colour.g - (colour.r + colour.b) / 2.);
  }
  if (size0 > 0.) colour.rgb = apply(lut0, size0, colour.rgb);
  if (size1 > 0.) colour.rgb = apply(lut1, size1, colour.rgb);
  if (size2 > 0.) colour.rgb = apply(lut2, size2, colour.rgb);
  if (masked) colour.a *= texture2D(mask, vec2(mirrored ? 1. - uv.x : uv.x, uv.y)).a;
  gl_FragColor = colour;
}`;

/** One row per (blue, green) pair, red along the row. */
function atlas({ size, data }: CubeLut) {
  const pixels = new Uint8Array(size ** 3 * 4);
  for (let i = 0; i < size ** 3; i++) {
    for (let c = 0; c < 3; c++) pixels[i * 4 + c] = Math.round(Math.max(0, Math.min(1, data[i * 3 + c])) * 255);
    pixels[i * 4 + 3] = 255;
  }
  return pixels;
}

export class WebGLPreviewCompositor {
  private gl: WebGLRenderingContext;
  private program: WebGLProgram | null = null;
  private textures: WebGLTexture[] = [];
  private luts: CubeLut[] = [];
  private cutout: Cutout = {};
  private maskSize = '';
  private contextLost = false;
  private lostHandler: (e: Event) => void;
  private restoredHandler: () => void;

  constructor(private canvas: HTMLCanvasElement, private options: WebGLPreviewCompositorOptions = {}) {
    const gl = canvas.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl;
    this.lostHandler = (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.options.onContextChange?.(true);
    };
    this.restoredHandler = () => {
      this.contextLost = false;
      this.rebuild();
      this.options.onContextChange?.(false);
    };
    canvas.addEventListener('webglcontextlost', this.lostHandler);
    canvas.addEventListener('webglcontextrestored', this.restoredHandler);
    this.rebuild();
  }

  setLuts(luts: CubeLut[]) {
    this.luts = luts.slice(0, MAX_PREVIEW_LUTS);
    this.uploadLuts();
  }

  setCutout(cutout: Cutout) {
    this.cutout = cutout;
    this.maskSize = '';
  }

  private applyCutout(w: number, h: number) {
    const gl = this.gl;
    const at = (name: string) => gl.getUniformLocation(this.program!, name);
    const { key, mask, mirrored } = this.cutout;
    gl.uniform1i(at('keyed'), key?.enabled ? 1 : 0);
    if (key?.enabled) {
      const k = keyValues(key);
      gl.uniform2f(at('texel'), 1 / w, 1 / h);
      gl.uniform2f(at('keyUv'), k.u, k.v);
      gl.uniform1f(at('similarity'), k.similarity);
      gl.uniform1f(at('blend'), k.blend);
      gl.uniform1f(at('spill'), k.spill);
      gl.uniform1f(at('blueScreen'), k.screen === 'blue' ? 1 : 0);
    }
    const masked = hasMask(mask);
    gl.uniform1i(at('masked'), masked ? 1 : 0);
    gl.uniform1i(at('mirrored'), mirrored ? 1 : 0);
    if (!masked || this.maskSize === `${w}x${h}`) return;
    // rows run bottom to top in a texture
    const pixels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixels[(h - 1 - y) * w + x] = Math.round(255 * maskAlpha(mask!, x, y, w, h));
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[4]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.ALPHA, w, h, 0, gl.ALPHA, gl.UNSIGNED_BYTE, pixels);
    this.maskSize = `${w}x${h}`;
  }

  private rebuild() {
    const gl = this.gl;
    const shader = (type: number, source: string) => {
      const made = gl.createShader(type)!;
      gl.shaderSource(made, source);
      gl.compileShader(made);
      if (!gl.getShaderParameter(made, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(made) ?? 'Shader failed');
      return made;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    gl.useProgram(program);
    this.program = program;

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    this.maskSize = '';
    this.textures = [0, 1, 2, 3, 4].map((unit) => {
      const texture = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      // unit 0 is the picture; the lattice points of a LUT must not be blended by the GPU
      const filter = unit && unit < 4 ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return texture;
    });
    ['source', 'lut0', 'lut1', 'lut2', 'mask'].forEach((name, unit) => gl.uniform1i(gl.getUniformLocation(program, name), unit));
    this.uploadLuts();
  }

  private uploadLuts() {
    if (this.contextLost || !this.program) return;
    const gl = this.gl;
    for (let slot = 0; slot < MAX_PREVIEW_LUTS; slot++) {
      const lut = this.luts[slot];
      gl.uniform1f(gl.getUniformLocation(this.program, `size${slot}`), lut?.size ?? 0);
      if (!lut) continue;
      gl.activeTexture(gl.TEXTURE1 + slot);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[slot + 1]);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lut.size, lut.size * lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas(lut));
    }
  }

  /** Draws the source's current frame. False when there is nothing to draw yet. */
  render(source?: FrameSource) {
    if (this.contextLost || !source) return false;
    const width = source instanceof HTMLVideoElement ? source.videoWidth : source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const height = source instanceof HTMLVideoElement ? source.videoHeight : source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    if (!width || !height || (source instanceof HTMLVideoElement && source.readyState < 2)) return false;
    // the preview is never larger than this on screen
    const scale = Math.min(1, 1920 / Math.max(width, height));
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const gl = this.gl;
    gl.viewport(0, 0, w, h);
    this.applyCutout(w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  dispose() {
    this.canvas.removeEventListener('webglcontextlost', this.lostHandler);
    this.canvas.removeEventListener('webglcontextrestored', this.restoredHandler);
    if (this.contextLost) return;
    for (const texture of this.textures) this.gl.deleteTexture(texture);
    if (this.program) this.gl.deleteProgram(this.program);
    // browsers allow only a handful of live contexts
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
