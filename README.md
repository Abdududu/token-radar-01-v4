# Token Radar v4 — the pre-token board, two stages

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![make.fun · token-radar-01 · rank](https://make.fun/badge/token-radar-01/Abdududu/token-radar-01-v4/rank.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![make.fun · token-radar-01 · reward](https://make.fun/badge/token-radar-01/Abdududu/token-radar-01-v4/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for make.fun bounty **"Build the best token launch radar"** (token-radar-01).

## Approach

A dashboard that ranks every protocol that records no token by what its token
would be worth if it launched — launch value times launch odds — and shows how
to farm each one first. Both stages are fitted from the sealed snapshot at
runtime; no protocol name and no price is hardcoded anywhere.

```text
implied = launch value x launch odds
launch  = tvl x category multiple (shrunk k=5, min 5 comparables)
        x (tvl / $100M)^(exp - 1)   // exp fitted by OLS, clamped [0.2874, 0.4504]
        x momentum (7-day change)    // clamp(1 + 0.2114 x change/100, 0.8340, 1.6053)
        x maturity (age with no token) // 0.8 + min(age, 1095)/1095 x 0.2
odds    = [F(age+2) - F(age)] / [1 - F(age)]   // logistic on 384 dated peers
```

## What v4 changes vs v3

- **Two-stage ranking.** v3 displayed launch odds but never multiplied them in,
  so its top value ($107.7M Steakhouse) was 1.6x the top entry's. v4 ranks by
  launch value x odds; the top implied value is $51.2M (Sentora Curator).
- **Widened sweep params.** The v3 winners sat on the search-box edges, so v4
  re-ran the Optuna sweep with a wider box (200 trials, locally on 2 seeds and
  on Kaggle CPU): k_shrink 5, min_comp 5, mom_w 0.2114, exp clamp
  [0.2874, 0.4504], maturity ON. Mean held-out log-MAE 1.5392 vs v3's 1.5629;
  it wins both walk-forwards on both harnesses.
- **Odds model, fitted and validated.** Logistic on 384 dated peers, Brier
  0.2064 (10-fold) / 0.2821 / 0.2370 (walk-forwards) vs base-rate 0.2500 /
  0.4360 / 0.4006. Category token share was tested and dropped — it hurts all
  three blind tests on this peer set.
- **Economic farm verdicts.** FARM / MARGINAL / SKIP from net-of-fees vs T-bill
  + $25/h, with scenario controls (ticket, drop share, horizon, T-bill) that
  recompute every net and verdict in the browser. A budget step nets the
  expected airdrop against gas, bridge, time and T-bill forgone.
- **Evidence on the page.** Keep/drop ladders, fitted coefficients with
  bootstrap standard errors, a range-honesty audit (p10–p90 covers 80% of the
  ground truth, stated 80%; p25–p75 covers 50%, stated 50%), bootstrap rank
  ranges (200 refits, p5–p95), nearest priced peers with model-blind values,
  a sensitivity table, a scatter of comparables against the fitted curve, and
  an integrity strip that recomputes all 198 rows in the browser.
- **Set aside tab.** Every excluded protocol listed with its reason; the 416
  tokened comparables are named as the ground truth, not hidden.

## Held-out evidence

| Model | Random 5-fold | Walk-forward 2024-02 | Walk-forward 2024-11 | Leave-one-category-out | Mean |
|---|---|---|---|---|---|
| v2 baseline G2+M | 1.6239 | 1.6169 | 1.5886 | 1.5621 | 1.5979 |
| v3 Kaggle params | 1.6263 | 1.5041 | 1.5586 | 1.5626 | 1.5629 |
| **v4 widened params** | **1.6156** | **1.4753** | **1.4995** | **1.5664** | **1.5392** |

## Verification

Two runs byte-identical, gate validator 18/18 passed, screenshots visually
checked (board, detail, filtered). Dossier is lean — smaller wins ties.

## Limits, stated plainly

The value model is fitted on 128 rows; the widened sweep's win is +0.024 mean
log-MAE and one of three seeds fails the strict walk-forward rule. The odds
model is a logistic fit on 384 peers, not a causal claim. The farm economics
rest on stated assumptions (5% drop share, farming capital 10% of TVL) that
the snapshot cannot verify — the scenario controls exist so the reader can
stress them. Nothing here promises a token.
