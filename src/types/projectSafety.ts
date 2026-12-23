/** Autosave recovery, relinking and packaging, as passed between electron/ and the renderer. */

export interface RecoverySnapshot {
  createdAt: string;
  project: unknown;
  title?: string;
  filePath?: string;
  /** Had changes that were not in a saved project file. */
  dirty?: boolean;
}

export interface RecoveryStatus {
  /** The last run ended without closing properly. True only the first time it is asked. */
  uncleanExit: boolean;
  /** Newest first. */
  snapshots: RecoverySnapshot[];
}

export interface MissingProjectMedia {
  clipId: string;
  fileName: string;
  absolutePath: string;
  fileSize?: number;
  mtimeMs?: number;
  mediaType?: string;
  sha256?: string;
  durationSec?: number;
}

export interface RelinkCandidate {
  path: string;
  fileName: string;
  fileSize: number;
  durationSec?: number;
  /** See `scoreCandidate` in electron/mediaIo.cjs; 100 and up means the same file contents. */
  score: number;
  reasons: string[];
}

export interface RelinkMatch {
  clipId: string;
  candidates: RelinkCandidate[];
}

export interface CollectResult {
  ok: boolean;
  folder?: string;
  mediaCount?: number;
  /** Timeline files that could not be found, so are not in the package. */
  missing?: string[];
}
