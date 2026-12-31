export type SseEvent = { data: string; raw: string };

/** Incremental server-sent-events parser. `raw` keeps the original bytes for lossless forwarding. */
export function sseParser() {
  let buffer = '';
  return (chunk: string): SseEvent[] => {
    buffer += chunk;
    const out: SseEvent[] = [];
    for (;;) {
      const m = /\r\n\r\n|\n\n|\r\r/.exec(buffer);
      if (!m) break;
      const block = buffer.slice(0, m.index);
      const raw = buffer.slice(0, m.index + m[0].length);
      buffer = buffer.slice(raw.length);
      const data = block
        .split(/\r\n|\n|\r/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(l[5] === ' ' ? 6 : 5))
        .join('\n');
      out.push({ data, raw });
    }
    return out;
  };
}
