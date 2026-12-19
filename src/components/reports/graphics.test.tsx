import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { graphicsHold, graphicsSlotsResult, graphicsSlotsDrop, graphicsPoints, graphicsTablePoints, completedGraphicsMonths } from './graphics-model';
import YearlyGraphicsReport from './YearlyGraphicsReport';
const {rpc} = vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('@/lib/auth-context',()=>({useAuth:()=>({casinoId:'casino'})}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{rpc}}));
vi.mock('./GraphicsChart',()=>({GRAPHICS_COLORS:['blue','green','purple','pink','gold','grey'],GraphicsChart:({title,points,series}: {title: string; points: unknown[]; series: {key: string; name: string}[]})=><div role="region" aria-label={title} data-points={JSON.stringify(points)}>{series.map((s: {key: string; name: string})=><span key={s.key}>{s.name}</span>)}</div>}));
const row = {m:8,dropTable:1000,resultTable:-100,dropSlots:2000,resultSlots:400,headCount:12,uniquePlayers:4,newPlayers:2};
beforeEach(()=>{rpc.mockReset();rpc.mockResolvedValue({data:{monthly:[row],tables:[{m:8,tableId:'t',name:'AR1',game:'Roulette',drop:1000,result:20}]},error:null});});
describe('Graphics rules',()=>{
 it('subtracts Card Balance once, not Net Win',()=>expect(graphicsSlotsResult({cashdesk_win:100,players_card_balance:20,slots_result:7})).toBe(80));
 it('uses saved historic Arusha result when explicitly selected',()=>expect(graphicsSlotsResult({cashdesk_win:0,players_card_balance:0,slots_result:190195970},true)).toBe(190195970));
 it('does not replace legitimate zero cashdesk elsewhere',()=>expect(graphicsSlotsResult({cashdesk_win:0,players_card_balance:0,slots_result:999})).toBe(0));
 it('uses saved result when CashDesk Win is null',()=>expect(graphicsSlotsResult({cashdesk_win:null,players_card_balance:2,slots_result:12})).toBe(12));
 it('closing Drop has priority over manual Drop',()=>expect(graphicsSlotsDrop(100,90)).toBe(100));
 it('preserves recorded zero Drop without a manual shift',()=>expect(graphicsSlotsDrop(0,null)).toBe(0));
 it('keeps entirely missing Drop unknown',()=>expect(graphicsSlotsDrop(null,null)).toBeNull());
 it('uses manual Drop for missing closing figure',()=>expect(graphicsSlotsDrop(null,90)).toBe(90));
 it('follows Reports zero closing Drop fallback',()=>expect(graphicsSlotsDrop(0,90)).toBe(90));
 it('preserves negative Hold',()=>expect(graphicsHold(100,-10)).toBe(-10));
 it('does not invent Hold for zero Drop',()=>expect(graphicsHold(0,10)).toBeNull());
 it('does not invent Hold for unknown Result',()=>expect(graphicsHold(100,null)).toBeNull());
 it('uses EAT month boundary',()=>expect(completedGraphicsMonths(2026,new Date('2026-12-31T22:00:00Z'))).toBe(12));
 it('blanks the open month and future months',()=>expect(graphicsPoints([{...row,m:12}],2026,new Date('2026-12-19T00:00:00Z'))[11].resultSlots).toBeNull());
 it('keeps unknown financial months unknown',()=>expect(graphicsPoints([],2026)[0].dropTable).toBeNull());
 it('groups tables by game and preserves missing months',()=>{const r=graphicsTablePoints([{m:8,tableId:'1',name:'AR1',game:'AR',drop:100,result:20},{m:8,tableId:'2',name:'AR2',game:'AR',drop:200,result:-5}],2026,'game','result');expect(r.points[7].series0).toBe(15);expect(r.points[6].series0).toBeNull();});
 it('does not merge distinct tables sharing a name',()=>{const r=graphicsTablePoints([{m:8,tableId:'1',name:'AR',game:'AR',drop:100,result:20},{m:8,tableId:'2',name:'AR',game:'AR',drop:200,result:5}],2026,'table','drop');expect(r.series).toHaveLength(2);expect(r.points[7].series0).toBe(100);});
});
function mount(path='/reports/graphics?year=2026') { return render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><YearlyGraphicsReport/></QueryClientProvider></MemoryRouter>); }
describe('Graphics screen',()=>{
 it('loads monthly totals with one RPC and shows all four sections',async()=>{mount();await screen.findByRole('region',{name:'Players'});expect(rpc).toHaveBeenCalledTimes(1);expect(rpc).toHaveBeenCalledWith('graphics_yearly',{_casino_id:'casino',_year:2026});for(const name of ['Slots','Tables','Table details']) expect(screen.getByRole('region',{name})).toBeInTheDocument();});
 it('loads selected year on direct entry and changes year',async()=>{mount('/reports/graphics?year=2025');await screen.findByRole('region',{name:'Players'});expect(rpc).toHaveBeenLastCalledWith('graphics_yearly',{_casino_id:'casino',_year:2025});fireEvent.click(screen.getByRole('button',{name:'Previous year'}));await waitFor(()=>expect(rpc).toHaveBeenLastCalledWith('graphics_yearly',{_casino_id:'casino',_year:2024}));});
 it('switches table grouping and metric',async()=>{mount();await screen.findByRole('region',{name:'Table details'});fireEvent.click(screen.getByRole('button',{name:'By table'}));expect(within(screen.getByRole('region',{name:'Table details'})).getByText('AR1')).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:/^Drop$/}));expect(JSON.parse(screen.getByRole('region',{name:'Table details'}).getAttribute('data-points')!)[7].series0).toBe(1000);});
 it('shows an error rather than silent zero totals',async()=>{rpc.mockResolvedValue({data:null,error:new Error('Denied')});mount();expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load Graphics');expect(screen.queryByRole('region',{name:'Slots'})).toBeNull();});
});
