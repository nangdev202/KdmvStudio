export type MediaKind = 'video' | 'audio' | 'image';
const KINDS: Record<MediaKind, RegExp> = { video: /\.(mp4|m4v|mov|webm|mkv|avi)$/i, audio: /\.(mp3|wav|m4a|aac|ogg|flac)$/i, image: /\.(png|jpe?g|webp|bmp|svg)$/i };

export const mediaKind = (path: string): MediaKind | null => {
  if (path.startsWith('data:image/')) return 'image';
  return (Object.keys(KINDS) as MediaKind[]).find(k => KINDS[k].test(path)) ?? null;
};
export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
export const isLocalPath = (src: string) => /^(\/|[A-Za-z]:[\\/])/.test(src);
export const isMediaSource = (src: string) => isLocalPath(src) || src.startsWith('data:image/') || src.startsWith('blob:');
export const mediaUrl = (src: string) => (isLocalPath(src) ? `kdmv-media://file/${encodeURIComponent(src)}` : src);

export const IMAGE_SECONDS = 5;

/** Resolves with the length in seconds; rejects if the app cannot play the file. */
export function probeDuration(path: string, kind: MediaKind): Promise<number> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(`Cannot read ${fileName(path)}`));
    if (kind === 'image') {
      const image = new Image();
      image.onload = () => resolve(IMAGE_SECONDS);
      image.onerror = fail;
      image.src = mediaUrl(path);
      return;
    }
    const element = document.createElement(kind);
    element.preload = 'metadata';
    element.onloadedmetadata = () => (Number.isFinite(element.duration) && element.duration > 0 ? resolve(element.duration) : fail());
    element.onerror = fail;
    element.src = mediaUrl(path);
  });
}
