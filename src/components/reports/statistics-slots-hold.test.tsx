import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SlotsHistoryReport from './SlotsHistoryReport';
import Reports from '@/pages/Reports';

const state = vi.hoisted(() => ({ roles: [] as string[], rpc: vi.fn(), closings: [] as Record<string, unknown>[], calls: [] as string[] }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ casinoId: 'casino', roles: state.roles }) }));
vi.mock('@/hooks/use-cage-slots', () => ({ useCageSlotsHistory: () => ({ data: state.roles.length ? [{ id: "s1", business_date: "2026-12-01", status: "closed" }] : [], isLoading: false }) }));
vi.mock('@/components/cage-slots/PrintSlotsShiftDialog', () => ({ default: () => null }));
vi.mock('@/components/cage/ReprintShiftDialog', () => ({ default: () => null }));
vi.mock('@/pages/MissChips', () => ({ default: () => null }));
vi.mock('@/components/layout/PageShell', () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('@/hooks/use-session-state', () => ({ useSessionState: (_key: string, initial: unknown) => [initial, vi.fn()] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  rpc: state.rpc,
  from: (table: string) => {
    state.calls.push(table);
    const response = { data: table === 'fin_day_closing' ? state.closings : [], error: null };
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'gte', 'lte', 'lt', 'order']) chain[method] = () => chain;
    chain.limit = chain.range = () => Promise.resolve(response);
    return chain;
  },
} }));

beforeEach(() => {
  state.calls = []; state.roles = []; state.rpc.mockReset();
  // Saved final CashDesk = entered 100 − IN 30 + OUT 10 = 80.
  state.closings = [{ business_date: '2026-12-01', cashdesk_win: 80, cashdesk_win_base: 100,
    cashdesk_in: 30, cashdesk_out: 10, net_win: 7, players_card_balance: 50, drop_slots: 200 }];
});
afterEach(cleanup);

function mount(tab: 'slots' | 'total') {
  window.history.replaceState({}, '', `/reports?tab=${tab}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}>
    {tab === 'slots' ? <SlotsHistoryReport from="2026-12-01" to="2026-12-31" embedded /> : <Reports />}
  </QueryClientProvider></MemoryRouter>);
}
async function stat(label: string, value: string) {
  // Wait for real rows so an initial empty-state dash cannot pass a zero-Drop test.
  expect(await screen.findByText('01/12/2026', { exact: true })).toBeInTheDocument();
  await waitFor(() => {
    // Overview names the Slots denominator explicitly.
    const labels = screen.getAllByText(label, { exact: true }).filter(el => el.tagName === 'P');
    const item = labels[labels.length - 1];
    expect(item).toBeDefined();
    expect(within(item.parentElement!).getByText(value, { exact: true })).toBeInTheDocument();
  });
}

describe.each(['slots', 'total'] as const)('Statistics %s Hold source', tab => {
  it('uses saved final CashDesk without double IN/OUT, Card Balance or Net Win', async () => {
    mount(tab);
    await stat(tab === 'total' ? 'Slots Hold %' : 'Hold', '40.0%');
    if (tab === 'slots') await stat('Net Win', '7');
    else await stat('Result Slots', '80');
    expect(state.calls).toContain('fin_day_closing');
  });
  it('divides period sums, not the average of daily percentages', async () => {
    state.closings.push({ business_date: '2026-12-02', cashdesk_win: 20, net_win: 900,
      players_card_balance: 999, drop_slots: 800 });
    mount(tab);
    await stat(tab === 'total' ? 'Slots Hold %' : 'Hold', '10.0%');
  });
  it('preserves negative results', async () => {
    state.closings[0].cashdesk_win = -40;
    mount(tab);
    await stat(tab === 'total' ? 'Slots Hold %' : 'Hold', '-20.0%');
  });
  it('preserves a legitimate zero CashDesk with nonzero Net Win and Card Balance', async () => {
    state.closings[0].cashdesk_win = 0;
    mount(tab);
    await stat(tab === 'total' ? 'Slots Hold %' : 'Hold', '0.0%');
  });
  it.each([0, -200])('does not calculate Hold for Drop %s', async drop => {
    state.closings[0].drop_slots = drop;
    mount(tab);
    await stat(tab === 'total' ? 'Slots Hold %' : 'Hold', '—');
  });
});
describe('Statistics Slots fill scope', () => {
  for (const role of ['manager', 'shift_manager']) {
    it(role + ' uses server eligibility without opening finance edits', async () => {
      state.roles = [role];
      state.closings = [{ business_date: '2026-12-01', drop_slots: 200 }];
      state.rpc.mockResolvedValue({ data: ['2026-12-01'], error: null });
      mount('slots');
      await screen.findByText('01/12/2026');
      if (role === 'shift_manager') {
        await waitFor(() => expect(screen.queryAllByText('+ add')).toHaveLength(0));
        expect(state.rpc.mock.calls.map(([name]) => name)).toEqual(['day_shift_managers']);
        return;
      }
      await waitFor(() => expect(screen.getAllByText('+ add')).toHaveLength(3));
      fireEvent.click(screen.getAllByText('+ add')[0]);
      const input = document.querySelector('tbody input')!;
      fireEvent.change(input, { target: { value: '42' } });
      fireEvent.blur(input);
      await waitFor(() => expect(state.rpc).toHaveBeenCalledWith('cms_slots_fill', {
        p_site: 'casino', p_day: '2026-12-01', p_field: 'net_win', p_value: 42,
      }));
    });
  }
});
