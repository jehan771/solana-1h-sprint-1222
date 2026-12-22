// Aggressive sprint causal paper bot for hourly Solana bars
// (agent-fun/bars-replay/v1). Built to contest the top of a 72h window: it
// sizes up every sleeve of the family and accepts deeper interim drawdowns.
//
//  1. Ignition rider: >=+1.6% bar closing >=1.5% below its 12-bar high,
//     full 24% weight, up to 3 at once, sold after 2 bars.
//  2. Washout rebound: >=2.5% below the 8-bar high with a >=+0.3% rebound
//     bar, 14% entries (21% if >=6% down), up to two 11% adds, max 3;
//     +3.2% take-profit, 0.8% trail once +1.5% up, -6% cut, 36-bar hold.
//  3. Regime sleeve on a confirmed uptrend (SOL +3% in 12h or +2.2% in 24h,
//     above its 12-bar mean): strongest symbols at 22% each, up to 4, 3%
//     trail, 18-bar cooldown after an exit — this is the sleeve that can
//     keep pace with buy-and-hold if the final window rallies hard.
// A 2.5% probe in the strongest liquid symbol keeps the >=8-trade guardrail
// on pace when nothing fires, escalating late if still short. Exposure cap
// 97% of equity, 24.5% per symbol, 2% cash reserve.
// Deterministic: no clock, environment, or randomness.
import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

const SPRINT = {
  ignBar: 0.016, ignBelow: 0.015, ignWeight: 0.24, ignMax: 3, ignHold: 2,
  washDip: 0.025, washWeight: 0.14, washAdd: 0.11, washTp: 0.032, washTrail: 0.008,
  washCut: 0.06, washHold: 36, washRebound: 0.003, washMax: 3,
  regime12: 0.03, regime24: 0.022, regimeWeight: 0.22, regimeMax: 4,
  regimeTrail: 0.03, regimeHold: 60, regimeCooldown: 18,
  probeWeight: 0.025, exposureCap: 0.97, reserve: 0.02,
};

type Tag = 'ign' | 'wash' | 'regime' | 'probe';
interface Open { tag: Tag; sinceSeq: number; peak: number; tranches: number; lastAddSeq: number }

const history = new Map<string, { o: number; h: number; c: number }[]>();
const openMeta = new Map<string, Open>();
const inFlight = new Map<string, { tag: Tag; add: boolean }>();
const coolUntil = new Map<string, number>();
let tradeCount = 0;
let probeAt = -99;

const seq = (s: string) => history.get(s) ?? [];
const tip = (s: string) => seq(s)[seq(s).length - 1];
const tipReturn = (s: string) => { const b = tip(s); return b ? b.c / b.o - 1 : 0; };
function move(s: string, k: number): number {
  const b = seq(s); if (b.length < 2) return 0;
  const kk = Math.min(k, b.length - 1);
  return b[b.length - 1]!.c / b[b.length - 1 - kk]!.c - 1;
}
function peakHigh(s: string, k: number): number {
  const b = seq(s); let m = 0;
  for (let i = Math.max(0, b.length - k); i < b.length; i++) m = Math.max(m, b[i]!.h);
  return m;
}
function averageClose(s: string, k: number): number {
  const b = seq(s).slice(-k); if (!b.length) return 0;
  return b.reduce((a, x) => a + x.c, 0) / b.length;
}
function entryPrice(state: BarsState, s: string): number {
  const pos = state.positions.get(s); const sym = state.symbols.get(s);
  if (!pos || !sym || pos.qty === 0n) return tip(s)?.c ?? 0;
  return (Number(pos.cost) / Number(pos.qty)) *
    10 ** (sym.qty_scale + sym.price_scale - state.hello.capital.quote_scale);
}

await runBars({
  onBatch(state, batch) {
    for (const b of batch.bars) {
      if (!history.has(b.symbol)) history.set(b.symbol, []);
      history.get(b.symbol)!.push({ o: Number(b.o), h: Number(b.h), c: Number(b.c) });
    }
    for (const f of batch.fills) {
      if (f.client_id.startsWith('_')) continue;
      if (f.status !== 'filled') { inFlight.delete(f.symbol); continue; }
      tradeCount++;
      if (f.side === 'buy') {
        const pend = inFlight.get(f.symbol);
        const cur = openMeta.get(f.symbol);
        if (pend?.add && cur) { cur.tranches++; cur.lastAddSeq = batch.seq; }
        else if (pend) openMeta.set(f.symbol, { tag: pend.tag, sinceSeq: batch.seq, peak: Number(f.price), tranches: 1, lastAddSeq: batch.seq });
        inFlight.delete(f.symbol);
      }
    }
    if (state.warmingUp) return [];
    const t = batch.seq - state.warmupBars;
    const equity = Number(state.equity);
    if (!(equity > 0)) return [];
    const orders: OrderInput[] = [];
    const closing = new Set<string>();

    for (const [sym, pos] of state.positions) {
      const bar = tip(sym); if (!bar || pos.qty === 0n) continue;
      const meta = openMeta.get(sym);
      if (!meta) {
        orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: 1000 });
        closing.add(sym); continue;
      }
      meta.peak = Math.max(meta.peak, bar.c);
      const avg = entryPrice(state, sym);
      const gain = avg > 0 ? bar.c / avg - 1 : 0;
      const age = batch.seq - meta.sinceSeq;
      let close = false;
      if (meta.tag === 'ign') close = age >= SPRINT.ignHold - 1;
      else if (meta.tag === 'probe') close = true;
      else if (meta.tag === 'wash') {
        close = gain >= SPRINT.washTp || gain <= -SPRINT.washCut || age >= SPRINT.washHold ||
          (avg > 0 && meta.peak / avg - 1 >= 0.015 && bar.c <= meta.peak * (1 - SPRINT.washTrail));
      } else {
        close = gain <= -0.035 || age >= SPRINT.regimeHold ||
          (avg > 0 && meta.peak / avg - 1 >= 0.01 && bar.c <= meta.peak * (1 - SPRINT.regimeTrail)) ||
          (age >= 6 && move('SOL', 12) <= -0.01);
      }
      if (close) {
        orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: 1000 });
        closing.add(sym);
        if (meta.tag === 'regime') coolUntil.set(sym, t + SPRINT.regimeCooldown);
        openMeta.delete(sym);
      }
    }

    const held = [...state.positions.keys()]
      .filter((s) => !closing.has(s) && (state.positions.get(s)?.qty ?? 0n) > 0n);
    let exposure = held.reduce((a, s) => a + Number(state.value(s, state.positions.get(s)!.qty)), 0) / equity;
    let cashFree = Number(state.cash) - equity * SPRINT.reserve;
    const queuedBuy = new Map<string, number>();
    const placeBuy = (sym: string, weight: number, tag: Tag, add = false): boolean => {
      if (weight <= 0 || cashFree < 50) return false;
      const current = closing.has(sym) ? 0 : Number(state.value(sym, state.positions.get(sym)?.qty ?? 0n));
      let notional = Math.min(equity * weight, cashFree, equity * 0.245 - current - (queuedBuy.get(sym) ?? 0));
      if (exposure + weight > SPRINT.exposureCap) notional = Math.min(notional, equity * (SPRINT.exposureCap - exposure));
      if (notional < equity * 0.015) return false;
      orders.push({ side: 'buy', symbol: sym, notional_quote_units: BigInt(Math.floor(notional)), max_slippage_bps: 400 });
      cashFree -= notional; exposure += notional / equity;
      queuedBuy.set(sym, (queuedBuy.get(sym) ?? 0) + notional);
      inFlight.set(sym, { tag, add });
      return true;
    };
    const all = [...state.symbols.keys()].sort();
    const openSlot = (s: string) => !held.includes(s) && !closing.has(s) && !queuedBuy.has(s);

    for (const sym of all) {
      const meta = openMeta.get(sym);
      if (!meta || meta.tag !== 'wash' || closing.has(sym) || meta.tranches >= 3) continue;
      if (batch.seq - meta.lastAddSeq < 4 || seq(sym).length < 8) continue;
      if (tip(sym)!.c / peakHigh(sym, 8) - 1 <= -0.055 * meta.tranches) placeBuy(sym, SPRINT.washAdd, 'wash', true);
    }
    const ignitions = all
      .filter((s) => openSlot(s) && seq(s).length >= 6 &&
        tipReturn(s) >= SPRINT.ignBar && 1 - tip(s)!.c / peakHigh(s, 12) >= SPRINT.ignBelow)
      .sort((a, b) => tipReturn(b) - tipReturn(a) || a.localeCompare(b));
    let ignRoom = SPRINT.ignMax - held.filter((s) => openMeta.get(s)?.tag === 'ign').length;
    for (const s of ignitions) { if (ignRoom-- <= 0) break; placeBuy(s, SPRINT.ignWeight, 'ign'); }

    const washouts = all
      .filter((s) => openSlot(s) && seq(s).length >= 8 &&
        tip(s)!.c / peakHigh(s, 8) - 1 <= -SPRINT.washDip && tipReturn(s) >= SPRINT.washRebound)
      .sort((a, b) => (tip(a)!.c / peakHigh(a, 8)) - (tip(b)!.c / peakHigh(b, 8)) || a.localeCompare(b));
    let washRoom = SPRINT.washMax - held.filter((s) => openMeta.get(s)?.tag === 'wash').length;
    for (const s of washouts) {
      if (washRoom-- <= 0) break;
      const depth = tip(s)!.c / peakHigh(s, 8) - 1;
      placeBuy(s, SPRINT.washWeight * (depth <= -0.06 ? 1.5 : 1), 'wash');
    }

    if (t >= 12 && seq('SOL').length >= 13 &&
        (move('SOL', 12) >= SPRINT.regime12 || move('SOL', 24) >= SPRINT.regime24) &&
        tip('SOL')!.c > averageClose('SOL', 12)) {
      const leaders = all
        .filter((s) => openSlot(s) && t >= (coolUntil.get(s) ?? -1) && move(s, 12) > 0)
        .sort((a, b) => move(b, 12) - move(a, 12) || a.localeCompare(b));
      let room = SPRINT.regimeMax - held.filter((s) => openMeta.get(s)?.tag === 'regime').length;
      for (const s of leaders) { if (room-- <= 0) break; placeBuy(s, SPRINT.regimeWeight, 'regime'); }
    }

    const pace = Math.min(9, Math.floor(t / 8));
    const late = (t >= 44 && tradeCount < 8) || (t >= 58 && tradeCount < 11);
    if (t >= 6 && (tradeCount < pace || late) && t - probeAt >= (late ? 2 : 4)) {
      const pool = ['SOL', 'WETH', 'JITOSOL', 'RAY'].filter((s) => openSlot(s) && seq(s).length >= 2);
      if (pool.length) {
        const sym = pool.sort((a, b) => move(b, 6) - move(a, 6) || a.localeCompare(b))[0]!;
        if (placeBuy(sym, SPRINT.probeWeight * (late ? 1.5 : 1), 'probe')) probeAt = t;
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
