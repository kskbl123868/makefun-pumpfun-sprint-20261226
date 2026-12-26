[![make.fun · u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![rank](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/kskbl123868/makefun-pumpfun-sprint-20261226/rank.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![reward](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/kskbl123868/makefun-pumpfun-sprint-20261226/reward.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)

# Second Wave

A deterministic paper trader for the make.fun bounty [Pump.fun 6H Paper Sprint (Dec 25): Free Entry, Top 10 Paid](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899).

## Strategy

Second Wave watches each launch for 2,400 slots. Rising SOL reserves indicate a rising curve price. The latest trade must be an eligible buy, reserves must be higher than 45 slots ago (or the end of the opening slot for younger coins), and at least three distinct buyers must have participated in that short window.

The bot counts buys of at least 0.02 SOL, excluding the creator, the launch user and wallets present in the opening slot. A **new** buyer's first observed purchase in the replay was on this coin. A **returning** buyer first bought a different coin. These labels depend on the sample. They cannot establish wallet age or independence.

| Rule | Starter | Confirmed position |
| --- | --- | --- |
| Distinct buyers in 120 slots | 28+, including 10 new | 50+, including 30 new |
| Real SOL reserves | 2–75 SOL | 25–75 SOL, at least 2.5 SOL below the prior high at entry |
| Size | 0.015 SOL once per mint | Up to 0.35 SOL per order, 1.40 SOL total per position |
| Take profit / stop loss | +25% / −12% | +65% / −25% |
| Time limit | 120 slots | 400 slots |

Starters stop once 45 coins have a filled buy of at least 0.01 SOL. The confirmed position budget starts at 0.10 SOL and increases by 0.10 SOL per returning buyer. The cap stays at 0.70 SOL until 20 coins have qualifying buys. A starter can become a confirmed position. After confirmation, further purchases require renewed buying and at least a 2% marked gain. They can follow the price to a new high.

Buys allow 15% slippage, respect the 1% reserve cap and leave at least 75% of peak equity in uncommitted cash. Exits allow the full price move during execution.

Exits use the estimated proceeds of selling the whole position after curve fees and the exit transaction fee. A 32% trailing stop applies to proceeds per token. A portfolio drawdown over 20% triggers liquidation and disables buying for the rest of the replay. Failed exits are retried. With two slots of latency, losses can exceed the stop thresholds.

## Dev replay

The local kit replay started with 10 SOL and earned **+8.463662745 SOL net** after fees. Maximum drawdown was **5.90%**. The grader counted **69 qualifying round trips on 63 coins**, with 197 fills, 3 failed transactions and 2 rejections. Both guardrails passed. Excluding the three best coins left +5.209 SOL. Repricing the action log at twice the fees gave +7.586 SOL.

**Stress warning.** Four of the five windows rebuilt by `grade-local --stress 5` lost money. Net PnL ranged from −0.664 to +0.322 SOL with a median of −0.196 SOL. The rebuild mixes blocks of trades from other coins and assigns trader identities separately per coin. That removes cross-coin wallet history, and no buy in these runs exceeded 0.10 SOL. The original dev result depends on the particular market and buyer sequences in this sample.

Both executions produced byte-identical replies to all 63,369 batches. The grader reproduced the action log with SHA-256 `1792d4e88e4f0c344d43b9e5d028cc33a1dd03eb99d9bd23decb2c5542d55f21`.

These are local dev results only. Docker was unavailable, so the run used the kit's process driver on Node 24.22.1. A temporary local wrapper connected the bot through shell pipes and closed unused Git stdin to handle this VM's subprocess errors. The kit files and scoring logic were unchanged.

### Variant checks

Local estimates below use the kit's pilot simulator with the dev grader's `hello` and all three event chunks. The cap comparison uses ten fixed-seed shuffles of the 1,222 coins, replaying both halves separately in chronological order. Each cap starts at half size until 20 distinct coins have qualifying buys.

| Per-coin cap | Full dev net SOL | Full max drawdown | Median net SOL on 20 half samples | Worst drawdown on halves |
| --- | ---: | ---: | ---: | ---: |
| 0.70 SOL | +4.941 | 4.69% | +0.877 | 15.17% |
| **1.40 SOL** | **+8.464** | **5.90%** | **+1.727** | **17.23%** |
| 2.10 SOL | +10.924 | 7.65% | +1.768 | 19.03% |

The largest cap added only 0.041 SOL to the median half sample and increased drawdown. With 1.40 SOL, 5 of the 20 halves lost money. Four independent six-hour runs, each starting with empty wallet history and using only launches within that interval, returned +0.408, +0.166, +2.194 and +0.430 SOL.

Removing the pullback rule raised full-window drawdown to 15.34% and reduced net PnL to +5.466 SOL. Changing one exit at a time gave +6.014 SOL with a 40% profit target, +5.816 with a 15% stop and +5.769 with a 200-slot limit. Twenty alternative transaction-failure seeds returned +7.727 to +8.602 SOL. All tests reuse the same day of data.

## Run locally

Use Node 22.18 or later with the unpacked bounty kit. From the repository root, set `KIT` to its path and run

```sh
node "$KIT/cli/makefun.mjs" grade-local --kit "$KIT" --bot "$PWD" --worktree --driver process --json
```

Add `--stress 5` for five rebuilt windows or use `--driver docker` for the kit's container runtime. To drive the bot directly, run `node main.ts` and supply the replay protocol on stdin. The vendored TypeScript SDK reads `hello`, emits one reply with orders per `batch` and exits on `done`. No build or dependency install is needed.
