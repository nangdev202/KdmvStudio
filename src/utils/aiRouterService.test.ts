import { describe, expect, it, vi } from 'vitest';
import { orderedProviders, runCapabilityRoute } from './aiRouterService';

const route = { primaryProvider:'a', fallbackOrder:['b','a'], timeoutMs:20, retries:1 };
describe('AI capability router',()=>{
  it('keeps the primary first and de-dupes fallbacks',()=>expect(orderedProviders(route)).toEqual(['a','b']));
  it('retries with exponential delay before moving to fallback',async()=>{
    const calls:string[]=[];const waits:number[]=[];const result=await runCapabilityRoute('chat',route,{a:async()=>{calls.push('a');throw new Error('down')},b:async()=>{calls.push('b');return 'ok'}},{sleep:async ms=>{waits.push(ms)},baseDelayMs:7});
    expect(result.provider).toBe('b');expect(calls).toEqual(['a','a','b']);expect(waits).toEqual([7]);
  });
  it('aborts a timed out attempt and continues to fallback',async()=>{
    const signal=vi.fn();const result=await runCapabilityRoute('translate',{...route,retries:0},{a:async s=>new Promise<string>(resolve=>s.addEventListener('abort',()=>{signal();resolve('late')})),b:async()=>'fallback'});
    expect(result.value).toBe('fallback');expect(signal).toHaveBeenCalledOnce();expect(result.attempts[0].error).toMatch(/timed out/i);
  });
});
