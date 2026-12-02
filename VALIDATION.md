# stocks-race-24h-20261202-0400 — validation summary (2026-12-02)

Bot: root `main.ts` (Node 22 erasable TS, stdlib only, imports kit `vendor/makefun-bars.ts`).
Design: two sleeves. Core = DCA $200/asset (4 x $50 tranches at bars 0/60/120/180), hold,
crash-only exit (120-bar return < -4%, re-enter > +1%, 120-bar cooldown). Tactical = $25
slices on 60-bar return > +0.5%, exit on 60-bar < 0% / -2% stop / +4% TP, 30-bar cooldown.

## grade-local (official kit CLI, --driver process), 2026-12-02
- net PnL **+$2.771764 USDC** (dev gate > 0: PASS)
- **48 trades**, win rate 75%, max drawdown **1.21%** (guardrail <= 25%: PASS, aim <= 5%: PASS)
- exposure 0.765, 0 rejected, fees $2.404 (at 2x fees net PnL still +$0.37)
- L1 regrade reproduced byte for byte (deterministic: PASS)
- action_log_sha256 519dac3be3065fb15017d5c8c6ed6bed484ea477a08f2778178c02118caadebf

## Segment validation (independent replay, calibrated to grade-local, exact match on full window)
- 0-480:   **+$9.62**, 22 trades, DD 0.43%
- 480-960: **-$0.14**, 33 trades, DD 0.70%
- 960-1440: **-$10.32**, 20 trades, DD 1.10%
- (4 x 360-bar split: -2.52 / +8.78 / -3.23 / -10.13)
- Only 1 of 3 segments positive: the last 8h of the dev window fell ~2% across all
  four assets, and any long-only bot loses there. Exit rules and trend filters that
  dodge it were tested and cost more than they save (a -1.5% core exit whipsawed
  5x on NVDA, -$3.50 each; a DCA trend filter gave up $5.64 in the burst to save
  $3.02 in the decline). DCA already cuts the decline-segment loss vs lump-sum
  (-$10.32 vs -$11.10).

## Baselines (grade-local, dev window)
- momentum -36.40 / 75 trades / DD 3.83%
- ema-cross -64.77 / 175 / 6.48%
- rsi-bollinger -31.87 / 77 / 3.23%
- adx-momentum -54.51 / 126 / 5.45%
- buy-and-hold +1.96 / 4 trades / 1.48% (only 4 trades: fails the >= 20 guardrail)
- This bot +2.77 / 48 / 1.21% — beats buy-and-hold on PnL and passes the trade guardrail.
