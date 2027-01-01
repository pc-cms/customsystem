import { cleanup, render, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import Expenses from './Expenses';
import { fmtDateOnly } from '@/lib/format-date';

const session = vi.hoisted(() => ({ role: 'manager', day: '2026-12-28' }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ roles: [session.role], managerOverride: {}, casinoId: 'site' }) }));
vi.mock('@/lib/casino-context', () => ({ useCasino: () => ({ activeCasino: { id:'site' } }) }));
vi.mock('@/hooks/use-business-day-closure', () => ({ useEffectiveBusinessDate: () => ({ data: session.day }) }));
vi.mock('@/hooks/use-session-state', () => ({ useSessionState: (_:string, value:unknown) => [value,vi.fn()] }));
vi.mock('@/hooks/use-casino-data', () => ({ useExpenses:()=>({data:[]}),useCreateExpense:()=>({}),useApproveExpense:()=>({}),useDeleteExpense:()=>({}) }));
vi.mock('@/hooks/use-expenses',()=>({useCreateSlotsExpense:()=>({}),useCancelExpenseAsManager:()=>({})}));
vi.mock('@/hooks/use-expense-categories',()=>({useCreateOfficeExpense:()=>({})}));
vi.mock('@/hooks/use-fin',()=>({useFinCategories:()=>({data:[]}),useFinWallets:()=>({data:[]})}));
vi.mock('@/hooks/use-fin-daily-rates',()=>({useFinDailyRatesForDate:()=>({}),useFinDailyRate:()=>({})}));
vi.mock('@/hooks/use-fin-month-closures',()=>({useMonthClosures:()=>({data:[],isSuccess:true})}));
vi.mock('@/hooks/use-fin-month-opening',()=>({useMonthOpenings:()=>({data:[{year:2026,month:12}],isSuccess:true})}));
vi.mock('@/hooks/use-shift',()=>({useActiveShift:()=>({})}));
vi.mock('@/hooks/use-cage-slots',()=>({useActiveCageSlotsShift:()=>({})}));
vi.mock('@/components/expenses/CategoryCombobox',()=>({CategoryCombobox:()=>null}));
vi.mock('@/components/expenses/EditExpenseDialog',()=>({EditExpenseDialog:()=>null}));
vi.mock('@/components/PlayerNameAutocomplete',()=>({PlayerNameAutocomplete:()=>null,default:()=>null}));
afterEach(()=>{cleanup();vi.useRealTimers()});
for(const [time,day] of [['06:59:59','2026-12-28'],['07:00:00','2026-12-29']]){
  it('Manager Office entry uses EAT '+time,()=>{
    session.day=day;session.role='manager';
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-29T'+time+'+03:00'));
    const {container}=render(<MemoryRouter><Expenses officeEmbedded periodFrom="2026-12-01" periodTo="2026-12-31"/></MemoryRouter>);
    expect(container.querySelector('.expense-entry')).toHaveTextContent(fmtDateOnly(day));
  });
}
it('Shift Manager cannot choose Office wallet for an expense',async()=>{
  session.role='shift_manager';
  Element.prototype.scrollIntoView = vi.fn();
  const {container}=render(<MemoryRouter><Expenses/></MemoryRouter>);
  const button=container.querySelector('.expense-entry [role=combobox]')!;
  fireEvent.keyDown(button,{key:'Enter'});
  expect(await screen.findByRole('option',{name:/Slots/})).toBeInTheDocument();
  expect(screen.queryByRole('option',{name:/Office/})).toBeNull();
});

it('Manager can choose a date in the explicitly open previous Office month',()=>{
  session.day='2026-12-30';session.role='manager';
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-01T12:00:00+03:00'));
  const {container}=render(<MemoryRouter><Expenses officeEmbedded periodFrom="2026-12-01" periodTo="2026-12-31"/></MemoryRouter>);
  expect(container.querySelector('.expense-entry')).toHaveTextContent(fmtDateOnly('2026-12-31'));
  expect(screen.getByRole('button',{name:'OK'})).toBeEnabled();
});
