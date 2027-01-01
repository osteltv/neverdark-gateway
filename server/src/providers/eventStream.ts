// Retain only the current SSE frame. CRLF may span two reads. Incomplete
// frames at EOF must not commit a response or a continuation.
export function responseFrames() {
  let cr=false, declared='', size=0;
  let partial:string[]=[];
  let data:string[]=[];
  return function* decode(chunk:string) {
    let start=0;
    for (let i=0;i<chunk.length;i++) {
      const char=chunk[i];
      const skip=cr && char==='\n';
      cr=char==='\r';
      if (skip) { start=i+1; continue; }
      if (++size>4*1024*1024) throw new Error('Event too large');
      if (!cr && char!=='\n') continue;
      partial.push(chunk.slice(start,i));
      start=i+1;
      const line=partial.join('');
      partial=[];
      if (!line) {
        if (data.length) yield {json:data.join('\n'),declared};
        data=[];
        declared='';
        size=0;
      } else if (line.startsWith('data:') || line==='data') data.push(line.slice(5).replace(/^ /,''));
      else if (line.startsWith('event:')) declared=line.slice(6).trim();
    }
    if (start<chunk.length) partial.push(chunk.slice(start));
  };
}

export async function* agentEvents(body:ReadableStream<Uint8Array>) {
  const decode=responseFrames();
  for await (const chunk of body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true}))) {
    for (const {json,declared} of decode(chunk)) {
      if (declared==='error') throw new Error('Provider stream error');
      yield json;
    }
  }
}
