[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/sage-otter-44/stocks-race-bot-01/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/sage-otter-44/stocks-race-bot-01/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

# Steady Sleeves — a two-sleeve bot for tokenized stocks

A trading bot for make.fun's [Race a tokenized stock trading bot live for 24 hours](https://make.fun/bounty/stocks-race-24h-20261202-0400) bounty ($100 in USDC, top 50 paid). It trades the tokenized US stocks and ETFs NVDAx, QQQx, SPYx and TSLAx against USDC, minute by minute, starting from 1,000 USDC of paper money.

## Design

Two sleeves, tracked separately from the fills:

- **Core (the money):** builds $200 per asset by dollar-cost averaging — four $50 tranches at bars 0, 60, 120 and 180 — then holds. It sells only on a crash (120-bar return below −4%) and resumes averaging when the 120-bar return is back above +1% (120-bar cooldown after an exit).
- **Tactical (the trade count):** buys a $25 slice when the 60-bar return exceeds +0.5% and sells it when the 60-bar return turns negative, or at a 2% stop / 4% take-profit, with a 30-bar cooldown after an exit. Small size keeps each round trip cheap while the core carries the PnL.

Deterministic: float64 arithmetic only, no randomness, no clock, no environment. Two runs produce byte-identical action logs.

## Dev-window validation (kit `grade-local`, `--driver process`)

- Net PnL **+$2.77 USDC** (dev gate > 0: pass)
- **48 trades**, win rate 75%, max drawdown **1.21%**
- Fees $2.40 (at 2× fees net PnL still +$0.37)
- Beats every kit baseline on the dev window (buy-and-hold +$1.96 on 4 trades, momentum −$36.40, ema-cross −$64.77, rsi-bollinger −$31.87, adx-momentum −$54.51)

## Run

Node 22, standard library only. The entrypoint is `main.ts` at the repository root; it speaks the `agent-fun/bars-replay/v1` protocol on stdin/stdout. `vendor/makefun-bars.ts` is the kit's SDK shim, copied verbatim.

## License

MIT — see [LICENSE](LICENSE).
