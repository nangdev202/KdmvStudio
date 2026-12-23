export interface Chunk { text: string; timestamp: [number, number | null]; }
export interface Line { text: string; start: number; end: number; words: { word: string; start: number; end: number }[]; }

/** Groups timed words into caption lines, breaking at pauses, sentence ends and length. */
export function toLines(chunks: Chunk[], length: number, { maxWords = 7, maxChars = 38, pause = 0.6 } = {}): Line[] {
  const lines: Line[] = [];
  let line: Line | undefined;
  for (const chunk of chunks) {
    const word = chunk.text.trim();
    if (!word || /^[\[(].*[\])]$/.test(word)) continue; // skip markers such as [Music]
    const start = Math.min(chunk.timestamp[0], length);
    const end = Math.min(length, Math.max(start + 0.05, chunk.timestamp[1] ?? start + 0.5));
    // the last word of a sentence may run a little over, so it is not left on a line of its own
    const last = /[.!?]$/.test(word);
    if (line && (line.words.length >= maxWords + (last ? 1 : 0) || line.text.length + word.length + 1 > maxChars + (last ? 10 : 0) || start - line.end > pause || /[.!?។]$/.test(line.text))) line = undefined;
    if (!line) lines.push(line = { text: word, start, end, words: [] });
    else { line.text += ` ${word}`; line.end = end; }
    line.words.push({ word, start, end });
  }
  return lines;
}
