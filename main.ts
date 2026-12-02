// Core + Tactical: a two-sleeve bot for tokenized stocks (NVDAX, QQQX, SPYX, TSLAX).
//
// Why two sleeves: on 1-minute pool prices a full round trip costs ~30 bps in
// fees and slippage alone (10 bps fee + 5 bps slippage each way, impact near zero
// at our sizes), while the gross edge of any frequent 1-minute signal on the dev
// window is only ~+17 bps per round trip. So frequent trading can never pay for
// itself -- it can only buy trade count. The money has to come from staying
// invested through the day's drift and catching the rare big burst, and the trade
// count has to come from small, cheap tactical trades. The two sleeves split the
// jobs:
//
// Core sleeve (the money): build $200 per asset by dollar-cost averaging -- four
// $50 tranches at bars 0, 60, 120 and 180 -- then hold it. Buying everything on
// the first bar was tried and lost to the early dip: on the dev window the four
// assets fell first and the burst came later, so averaging the first three hours
// beat a lump sum by ~$0.60 on $800. It sells only on a crash (120-bar return
// below -4%) and resumes averaging when the 120-bar return is back above +1%
// (120-bar cooldown after an exit). A tighter exit was tried and removed: NVDA's
// 120-bar return has a ~1% standard deviation, so a -1.5% exit fired five times
// on the dev window and each whipsaw round trip lost ~$3.50.
//
// Tactical sleeve (the trade count): on every asset, buy a $25 slice when the
// 60-bar return exceeds +0.5% (a move is under way) and sell it when the 60-bar
// return turns negative, or at a 2% stop / 4% take-profit on its own cost. Small
// size keeps each round trip's cost near $0.08, so ~30 tactical trades cost well
// under a dollar while the core carries the PnL. A 30-bar cooldown after a
// tactical exit stops the rapid buy-sell-buy churn that a choppy stretch would
// otherwise produce (the 60-bar return flips sign every few bars there).
//
// Bookkeeping: the engine holds one combined position per asset, so each sleeve
// tracks its own qty and cost from the fills (client ids carry the sleeve: c-*
// for core, t-* for tactical). A sleeve sells only its own qty.
//
// Deterministic: float64 arithmetic only, no randomness, no clock, no environment.

import { BPS, runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const LOOKBACK_LONG = 120;
const LOOKBACK_TACTICAL = 60;
const CORE_TARGET = 200_000_000n; // $200 per asset, in quote units
const CORE_TRANCHE = 50_000_000n; // $50 per DCA tranche
const CORE_TRANCHES = 4;
const CORE_TRANCHE_EVERY = 60; // bars between DCA tranches
const TACTICAL_STAKE = 25_000_000n; // $25 per tactical trade
const CORE_EXIT_BPS = -400; // sell the core only on a crash: 120-bar return below -4%
const CORE_REENTER_BPS = 100; // resume averaging when it is back above +1%
const CORE_COOLDOWN = 120;
const TACTICAL_ENTRY_BPS = 50; // 60-bar return above +0.5% to enter
const TACTICAL_EXIT_BPS = 0; // sell when the 60-bar return turns negative
const TACTICAL_STOP_BPS = 200; // sell 2% below the sleeve's cost
const TACTICAL_TAKE_BPS = 400; // sell 4% above the sleeve's cost
const TACTICAL_COOLDOWN = 30; // bars to wait after a tactical exit before re-entering
const MAX_SLIPPAGE_BPS = 100;

interface Sleeve {
  qty: bigint;
  cost: bigint; // quote units spent on the sleeve's open lots
}

interface Series {
  closes: number[]; // last LOOKBACK_LONG + 1 closes, oldest first
  core: Sleeve;
  tactical: Sleeve;
  coreTranches: number; // DCA tranches filled for the core (0..CORE_TRANCHES)
  corePaused: boolean; // true after a crash exit until the re-entry condition holds
  coreCooldownUntil: number;
  tacticalCooldownUntil: number;
  counter: number;
}

const series = new Map<string, Series>();

function getSeries(symbol: string): Series {
  let s = series.get(symbol);
  if (s === undefined) {
    s = {
      closes: [],
      core: { qty: 0n, cost: 0n },
      tactical: { qty: 0n, cost: 0n },
      coreTranches: 0,
      corePaused: false,
      coreCooldownUntil: -1,
      tacticalCooldownUntil: -1,
      counter: 0,
    };
    series.set(symbol, s);
  }
  return s;
}

function retBps(closes: number[], lookback: number): number | null {
  if (closes.length <= lookback) return null;
  const now = closes[closes.length - 1];
  const then = closes[closes.length - 1 - lookback];
  return ((now - then) / then) * 10000;
}

await runBars({
  onBatch(state: BarsState, batch) {
    const fresh = new Set<string>();
    for (const bar of batch.bars) {
      const s = getSeries(bar.symbol);
      s.closes.push(Number(bar.c) / 10 ** 7);
      // Keep one extra close so a LOOKBACK_LONG-bar return can be read
      // (it needs closes[i] and closes[i - LOOKBACK_LONG]).
      if (s.closes.length > LOOKBACK_LONG + 1) s.closes.shift();
      fresh.add(bar.symbol);
    }
    // Attribute fills to sleeves by client-id prefix and keep each sleeve's
    // qty/cost in step with the fills (the fills are authoritative).
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      const s = getSeries(f.symbol);
      const sleeve = f.client_id.startsWith('c-') ? s.core : f.client_id.startsWith('t-') ? s.tactical : null;
      if (sleeve === null) continue;
      if (f.side === 'buy') {
        sleeve.qty += BigInt(f.qty);
        sleeve.cost += BigInt(f.notional_quote_units);
        if (sleeve === s.core) s.coreTranches += 1;
      } else {
        const sold = BigInt(f.qty);
        if (sleeve.qty > 0n) {
          sleeve.cost = (sleeve.cost * (sleeve.qty - sold)) / sleeve.qty;
          sleeve.qty -= sold;
        }
        if (sleeve === s.core) {
          s.coreCooldownUntil = batch.seq + CORE_COOLDOWN;
          s.corePaused = true;
          s.coreTranches = 0;
        } else {
          s.tacticalCooldownUntil = batch.seq + TACTICAL_COOLDOWN;
        }
      }
    }
    if (state.warmingUp) return [];

    const { caps, fees } = state.hello;
    const sells: SellInput[] = [];
    const buys: BuyInput[] = [];
    let cash = state.cash;

    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol)) continue;
      const s = getSeries(symbol);
      const held = state.positions.get(symbol);
      const rLong = retBps(s.closes, LOOKBACK_LONG);
      const rTac = retBps(s.closes, LOOKBACK_TACTICAL);

      // --- core sleeve: DCA in, crash out ---
      if (s.corePaused) {
        // Resume averaging once the long return is positive again and the
        // cooldown has passed.
        if (rLong !== null && rLong > CORE_REENTER_BPS && batch.seq >= s.coreCooldownUntil) {
          s.corePaused = false;
        }
      } else if (s.core.qty > 0n && rLong !== null && rLong < CORE_EXIT_BPS) {
        const qty = s.core.qty > (held?.qty ?? 0n) ? (held?.qty ?? 0n) : s.core.qty;
        if (qty > 0n) {
          sells.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `c-${symbol}-${s.counter++}` });
        }
      } else if (
        s.coreTranches < CORE_TRANCHES &&
        batch.seq % CORE_TRANCHE_EVERY === 0 &&
        state.value(symbol, s.core.qty) < CORE_TARGET
      ) {
        // A DCA tranche: $50, or the remainder to the $200 target, or the cash.
        let stake = CORE_TRANCHE;
        const room = CORE_TARGET - state.value(symbol, s.core.qty);
        if (stake > room) stake = room;
        if (stake > cash) stake = cash;
        if (stake >= BigInt(fees.min_notional_quote_units) && stake > 0n) {
          buys.push({ side: 'buy', symbol, notional_quote_units: stake, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `c-${symbol}-${s.counter++}` });
          cash -= stake;
        }
      }

      // --- tactical sleeve ---
      if (s.tactical.qty === 0n && s.tactical.cost === 0n) {
        if (rTac !== null && rTac > TACTICAL_ENTRY_BPS && batch.seq >= s.tacticalCooldownUntil) {
          let stake = TACTICAL_STAKE;
          if (stake > cash) stake = cash;
          if (stake >= BigInt(fees.min_notional_quote_units) && stake > 0n) {
            buys.push({ side: 'buy', symbol, notional_quote_units: stake, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `t-${symbol}-${s.counter++}` });
            cash -= stake;
          }
        }
      } else if (held !== undefined) {
        const value = state.value(symbol, s.tactical.qty);
        const gone = rTac !== null && rTac < TACTICAL_EXIT_BPS;
        const stopped = value * 10000n < s.tactical.cost * BigInt(10000 - TACTICAL_STOP_BPS);
        const took = value * 10000n > s.tactical.cost * BigInt(10000 + TACTICAL_TAKE_BPS);
        if (gone || stopped || took) {
          const qty = s.tactical.qty > held.qty ? held.qty : s.tactical.qty;
          if (qty > 0n) {
            sells.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `t-${symbol}-${s.counter++}` });
          }
        }
      }
    }

    // Sells first, then buys, in universe order; cap at the per-bar order cap.
    const orders: (SellInput | BuyInput)[] = [...sells, ...buys].slice(0, caps.max_orders_per_bar);
    return orders;
  },
});
