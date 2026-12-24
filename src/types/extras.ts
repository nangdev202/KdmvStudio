export interface BatchItem {
  path: string;
  name: string;
  status: 'waiting' | 'working' | 'done' | 'failed' | 'cancelled';
  step: string;
  percent: number;
  message: string;
  output?: string;
}

export interface BatchState {
  running: boolean;
  folder: string;
  items: BatchItem[];
}

export interface ModelList {
  ok: boolean;
  models?: Array<{ name: string; downloaded: boolean }>;
  error?: string;
}
