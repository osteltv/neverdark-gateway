import { expect, it, vi } from 'vitest';
import { prepareResponse, cancelLocal, localInputs, localResponse } from '../src/gateway/responses.ts';

const create=(previous_response_id?:string,scope='target') =>
  prepareResponse({model:'local',input:'next',background:true,previous_response_id},'owner',scope,true);
const result=()=>({object:'response',id:'resp_provider',status:'incomplete',output:[
  {type:'message',id:'msg_partial',role:'assistant',content:[{type:'output_text',text:'partial'}]}
]});

it('retains incomplete output only for this target and expires all views together',()=>{
  const turn=create();
  const {initial:{id}}=turn.start();
  turn.finish(result());
  expect(localResponse('owner',id,false)).toMatchObject({id,status:'incomplete',usage:null});
  expect(create(id).payload.input[1]).toMatchObject({id:'msg_partial'});
  expect(()=>create(id,'other')).toThrow(/continuation/);
  const future=Date.now()+900001;
  const clock=vi.spyOn(Date,'now').mockReturnValue(future);
  try {
    expect(()=>create(id)).toThrow(/continuation/);
    expect(()=>localResponse('owner',id,false)).toThrow(/expired/);
    expect(()=>localInputs('owner',id,{})).toThrow(/expired/);
  } finally { clock.mockRestore(); }
});

it('never revives a cancelled job on late completion or timeout',()=>{
  const turn=create();
  const {initial:{id},controller}=turn.start();
  cancelLocal('owner',id);
  expect(controller.signal.aborted).toBe(true);
  expect(()=>turn.finish(result())).toThrow(/Inactive/);
  turn.fail(true);
  expect(localResponse('owner',id,false)).toMatchObject({id,status:'cancelled',output:[]});
  expect(()=>create(id)).toThrow(/continuation/);
});
