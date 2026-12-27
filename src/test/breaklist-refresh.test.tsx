import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,renderHook} from '@testing-library/react';
import {QueryClient,QueryClientProvider,focusManager} from '@tanstack/react-query';
import {useBreaklistData} from '@/hooks/use-dealers';
const env=vi.hoisted(()=>({site:'a',read:vi.fn(),records:[{employee_id:'one',role:'BR'}]}));
vi.mock('@/lib/casino-context',()=>({useCasino:()=>({activeCasinoId:env.site})}));
vi.mock('@/lib/auth-context',()=>({useAuth:()=>({})}));
vi.mock('@/lib/logging',()=>({logAction:vi.fn()}));
vi.mock('@/lib/offline-mutation',()=>({offlineMutation:vi.fn()}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{from:(table:string)=>{
 const filters:Record<string,string>={};
 const q={select:()=>q,eq:(k:string,v:string)=>{filters[k]=v;return q},order:()=>q,range:async()=>{env.read(table,filters);return {data:env.records,error:null}}};
 return q;
}}}));
const wait=(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms)});
function mount(){
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
 const hook=renderHook(({active,date='2026-12-26'}:{active:boolean;date?:string})=>useBreaklistData(date,active),{initialProps:{active:true} as {active:boolean;date?:string},wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>});
 return {client,...hook};
}
afterEach(()=>{cleanup();focusManager.setFocused(undefined);vi.useRealTimers();env.site='a';env.read.mockClear()});
it('propagates a remote change in one visible polling cycle and stops on history and hidden tabs',async()=>{
 vi.useFakeTimers();focusManager.setFocused(true);const a=mount();await wait(10);
 expect(env.read).toHaveBeenCalledWith('breaklist',{casino_id:'a',date:'2026-12-26'});
 env.records=[{employee_id:'one',role:'TR'}];await wait(970);expect(env.read).toHaveBeenCalledTimes(1);
 await wait(50);expect(a.result.current.data?.[0].role).toBe('TR');expect(env.read).toHaveBeenCalledTimes(2);
 focusManager.setFocused(false);await wait(3000);expect(env.read).toHaveBeenCalledTimes(2);
 a.rerender({active:false});focusManager.setFocused(true);await wait(3000);expect(env.read).toHaveBeenCalledTimes(2);
});
it('does not carry a previous casino into a new view',async()=>{
 vi.useFakeTimers();const a=mount();await wait(10);expect(a.result.current.data).toBeDefined();env.site='b';a.rerender({active:true});
 expect(a.result.current.data).toBeUndefined();await wait(10);expect(env.read).toHaveBeenLastCalledWith('breaklist',{casino_id:'b',date:'2026-12-26'});
});
it('pauses refresh until local cell editing has settled',async()=>{
 vi.useFakeTimers();const a=mount();await wait(10);
 let finish!:()=>void;
 const write=a.client.getMutationCache().build(a.client,{mutationKey:['breaklist-cell'],mutationFn:()=>new Promise<void>(resolve=>{finish=resolve}),onSettled:()=>a.client.invalidateQueries({queryKey:['breaklist']})});
 const saving=write.execute(undefined);await wait(20);await wait(3100);expect(env.read).toHaveBeenCalledTimes(1);
 await act(async()=>{finish();await saving});await wait(20);expect(env.read).toHaveBeenCalledTimes(2);
});

it('does not expose yesterday during an uncached date switch at the same casino',async()=>{
 vi.useFakeTimers();
 env.records=[{employee_id:'one',role:'BR'}];
 const a=mount(); await wait(10);
 expect(a.result.current.data?.[0].role).toBe('BR');
 env.records=[{employee_id:'one',role:'TR'}];
 a.rerender({active:true,date:'2026-12-27'});
 expect(a.result.current.data).toBeUndefined();
 expect(a.result.current.isSuccess).toBe(false);
 await wait(10);
 expect(a.result.current.data?.[0].role).toBe('TR');
 expect(a.client.getQueryData(['breaklist','a','2026-12-26'])).toMatchObject([{role:'BR'}]);
});
