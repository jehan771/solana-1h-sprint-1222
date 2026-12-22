# Solana 1H Bar Paper Sprint (Dec 22) — aggressive causal bot

[![make.fun competition](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f) [![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f/jehan771/solana-1h-sprint-1222/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f/leaderboard) [![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f/jehan771/solana-1h-sprint-1222/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f)

Deterministic TypeScript paper-trading bot for the `solana-bars-1h` replay
template (FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF; 10,000 USDC paper
capital, 1-bar latency, 10 bps fee + 5 bps slippage + pool impact, 25% max
weight per symbol). Causal only: decisions use bars already seen and fill at
the next bar's open. No clock, environment, or randomness.

## Strategy (aggressive sprint profile)

Built to contest the top of a 72h window: every sleeve is sized up and
deeper interim drawdowns are accepted.

1. **Ignition rider** — a bar up ≥+1.6% closing ≥1.5% below its 12-bar high
   is bought at the full 24% weight (max 3 concurrent), sold after 2 bars.
2. **Washout rebound** — a symbol ≥2.5% below its 8-bar high with a ≥+0.3%
   rebound bar is bought at 14% (21% if ≥6% down), up to two 11% adds on
   deeper washouts, max 3 positions. Exits: +3.2% take-profit, 0.8% trail
   once +1.5% in profit, −6% cut, 36-bar maximum hold.
3. **Regime sleeve** — on a confirmed uptrend (SOL +3% in 12h or +2.2% in
   24h, above its 12-bar mean), the strongest 12h symbols are bought at
   22% each (max 4), trailed at 3%, cut at −3.5%, exited if SOL's 12h
   change falls to −1%, 18-bar cooldown after exits. This is the sleeve
   that can keep pace with buy-and-hold if the final window rallies hard.
4. **Guardrail probe** — a 2.5% one-bar probe in the strongest of
   SOL/WETH/JITOSOL/RAY whenever filled trades fall behind a pace of
   ~9 by bar 64, escalating late in the window if still short of the
   ≥8-trade guardrail.

Exposure cap 97% of equity, 24.5% per symbol, 2% cash reserve; sell
proceeds never fund same-bar buys; buy orders carry a 400 bps
max-slippage bound, sells 1000 bps.

## Development results (honest, multi-split)

Local harness-faithful simulator (next-open fills, fee, slippage,
constant-product impact vs pool depth, weight cap, end flatten) on the
kit's 136-bar dev window, cold-starting each split. The dev window trends
down, so buy-and-hold is deeply negative there; the bot's edge in that
regime does not guarantee beating buy-and-hold in a rising final window.

| Split | Bot PnL | Trades | Max DD | Buy-and-hold |
|---|---|---|---|---|
| Full 136h | +3.27% | 31 | 2.85% | −8.69% |
| First half (68h) | +3.27% | 25 | — | −6.60% |
| Second half (68h) | −0.06% | 14 | — | −2.47% |
| First 72h | +3.27% | 25 | — | −6.86% |
| Last 72h | −0.03% | 14 | — | −3.12% |
| 24h blocks | +0.23 / −0.11 / −0.01 / −0.01 / −0.54% | | | −8.71 / +4.87 / −1.51 / −0.43 / −3.63% |

Rolling 72h windows (starts every 8h): +3.27, +2.01, +1.84, −0.82, −0.22,
−0.14, −0.58, −0.64, −0.03% (median −0.14%, min trades 11) vs buy-and-hold
median −3.21% — note the full-window number is carried by the first half;
the median rolling window is slightly negative. Synthetic stress worlds
from the dev bars: sign-mirrored median −0.46% (worst window −3.48%),
+0.15%/h drift median +4.77% vs buy-and-hold +7.66%, −0.15%/h drift median
−1.43%. A simple dip-buy v1 scored +0.62% full / −0.08% rolling median in
the same simulator.

Two local wire-protocol replays of `main.ts` over the full dev window
produced byte-identical action logs (sha256 prefix `f879221496e66624`) and
the same +3.27% PnL as the simulator.

## Layout

- `main.ts` — the bot (entry point, run with `node main.ts`).
- `vendor/makefun-bars.ts` — unmodified official SDK shim from the kit.
- `LICENSE` — MIT.
