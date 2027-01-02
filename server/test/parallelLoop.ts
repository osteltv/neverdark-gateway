import type { ServerResponse } from 'node:http';

// Only the isolated runner's two temporary files may be requested.
export function reader(body:any) {
  const tools=body.tools?.map((t:any)=>t.function ?? t) ?? [];
  for (const id of ['read','read_file','readfile','exec_command','shell_command','shell']) {
    const tool=tools.find((t:any)=>t.name?.toLowerCase()===id);
    if(tool) return tool;
  }
}

export function parallelReply(res:ServerResponse, body:any, native:boolean) {
  const tool=reader(body);
  const name=tool?.name;
  const fields=Object.keys(tool?.parameters?.properties ?? {});
  console.log('selected tool',name,fields.join(','));
  const history=native?body.input:body.messages;
  const done=['fixture-marker-581','second-marker-792'].every((value,i)=>history.some((m:any)=>
    (native?m.type==='function_call_output' && m.call_id==='read'+i:m.role==='tool' && m.tool_call_id==='read'+i)
    && JSON.stringify(m).includes(value)));
  const files=['marker.txt','second.txt'];
  const calls=files.map((file,i)=>{
    const cmd='cat '+file;
    const args=name==='exec_command'?{cmd}:name==='shell'?{command:['sh','-c',cmd]}:
      name==='shell_command'?{command:cmd}:name==='Shell'?{command:cmd}:
      {[fields.find(k=>/^(file_?path|path|target_file)$/i.test(k)) ?? 'path']:file};
    return {type:'function_call',id:'fc_'+i,call_id:'read'+i,name,arguments:JSON.stringify(args),status:'completed'};
  });
  console.log('fixture',native?'responses':'chat',{stream:body.stream,name,done,results:history.filter((m:any)=>m.role==='tool'||m.type==='function_call_output').length});
  if (!name || !body.stream || !done && history.some((m:any)=>m.tool_call_id || m.type==='function_call_output')) {
    res.writeHead(400);res.end();return false;
  }
  res.writeHead(200,{'content-type':'text/event-stream'});
  const emit=(data:any)=>res.write('data: '+JSON.stringify(data)+'\n\n');
  const text='second-marker-792';
  if (native) {
    const response={id:done?'resp_end':'resp_begin',object:'response',model:body.model,status:'in_progress',output:[]};
    emit({type:'response.created',response});
    const output=done?[{id:'msg_1',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]}]:calls;
    output.forEach((item,index)=>{
      emit({type:'response.output_item.added',output_index:index,item:{...item,status:'in_progress',...(done?{content:[]}:{arguments:''})}});
      if(done) emit({type:'response.output_text.delta',output_index:index,item_id:item.id,content_index:0,delta:text});
      else emit({type:'response.function_call_arguments.delta',output_index:index,item_id:item.id,delta:calls[index].arguments});
      emit({type:'response.output_item.done',output_index:index,item});
    });
    emit({type:'response.completed',response:{...response,status:'completed',output}});
  } else {
    const chunk=(delta:any,finish_reason:string|null=null)=>emit({choices:[{index:0,delta,finish_reason}]});
    chunk({role:'assistant'});
    if(done) chunk({content:text});
    else chunk({tool_calls:calls.map((c,index)=>({index,id:c.call_id,type:'function',function:{name,arguments:c.arguments}}))});
    chunk({},done?'stop':'tool_calls');
    res.write('data: [DONE]\n\n');
  }
  res.end();
  return done;
}
