/** Export plain requests only. No scripts, stored keys, redirects or implicit model selection. */
export function agentCollection(origin:string,client:string,model?:string) {
  const url=new URL(origin);
  if (!['127.0.0.1','localhost','[::1]'].includes(url.hostname) ||
      !['http:','https:'].includes(url.protocol) || url.origin!==origin)
    throw new Error('Expected loopback origin');
  const base=origin+'/v1/gateway/agent';
  const request=(name:string,path:string,body?:object)=>({
    name,
    protocolProfileBehavior:{followRedirects:false},
    request:{
      method:body?'POST':'GET',url:base+path,
      header:[{key:'Authorization',value:'Bearer {{NEVERDARK_API_KEY}}'},
        ...(body?[{key:'Content-Type',value:'application/json'}]:[])],
      ...(body?{body:{mode:'raw',options:{raw:{language:'json'}},
        // Escape template delimiters in user-controlled strings, retaining their JSON values.
        raw:JSON.stringify(body,null,2).replace(/[{][{%#]/g,s=>'\\u007b'+(s[1]==='{'?'\\u007b':s[1]))}}:{}),
    }
  });
  return {
    info:{name:'Neverdark Gateway',schema:'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'},
    item:[
      request('POST /verify','/verify',{client,...(model?{model}:{})}),
      request('GET /gateway/agent',''),
      ...(model?[false,true].map(stream=>request('POST /chat/completions · stream='+stream,'/chat/completions',
        {model,stream,messages:[{role:'user',content:'<TEXT>'}]})):[]),
    ],
  };
}
