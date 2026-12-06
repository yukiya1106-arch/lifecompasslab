# Retirement COMPASS

Source for `public/tools/retirement-compass/`, restored from the original project
that produced the previously published assets. The calculation update below changes
the calculation modules, tool components and input data types.

```sh
npm ci
npm test
npm run build
```

Copy the built `dist/index.html` and `dist/assets/` into the matching public tool
directory. The main site's build publishes these static assets.

Navigation is shared through `ToolNavigation` in `CompassHeader`. App keeps only
visited tools mounted, hiding inactive views with the native hidden attribute.
This retains input and result state within the current browser session without
changing input structures or adding browser storage. Refreshing or leaving the
application still resets local state as before. Existing shared-data updates and
dashboard entry points remain in use. Every view transition resets page scroll.
The existing explicit "continue with these inputs" actions reinitialize the
total diagnosis from shared data as before; tab navigation instead resumes its
previous inputs.

## Calculation model (2026-12 update)

- `utils/retirementRules.ts`: retirement tax and DC policy effective dates and sources.
- `utils/retirementTax.ts`: receipt-year aggregation, period unions, historical overlap,
  amount-based deemed service periods, tax rounding, and trace data.
- `utils/dcPolicy.ts`: monthly iDeCo eligibility and contribution limits before/after
  2026-12; minimum contribution and transition period through 2029-11.
- `components/CalculationBreakdown.tsx`: renders the same trace used by the scenarios,
  including applied/excluded history, equations, rates, and copyable explanation.

The engine uses amounts in **10,000 JPY** and month intervals **[start, end)**.
An end month is an exclusive boundary, not a claim to model actual retirement days.
Year fractions round up for basic deductions and down for overlap adjustments.
Periods remain a union (gaps are never filled). Multiple overlaps count once.
The base deduction has an 800,000 JPY minimum; overlap deduction equivalents do not.

Same-year registered payments join the year's amount and service periods. The
current-payment net amount excludes historical receipts. The optional `paidTax`
is the combined national and resident tax already withheld. If any same-year
payment lacks this value, the entire same-year historical tax is estimated and
clearly labelled; actual and estimated payments are not partially mixed.
The scenario is for general retirement allowances with the declaration submitted.
Short-service/officer allowances, disability retirement, and special service
aggregation require separate review and are explicitly outside this estimate.

DC timing comparisons require the user to select their post-retirement iDeCo
category. With an unknown category no new contributions are assumed. Contributions
are checked monthly, capped, and stopped at benefit receipt/age limits. Contribution
months (including gaps) are carried into the selected scenario. Company rules,
national-pension exemption conditions and future changes not represented by inputs
still require confirmation. This is a post-retirement **iDeCo** contribution model,
not a full corporate-DC matching-contribution simulator. Directly entered balances
and service periods remain user-supplied estimates.

The total diagnosis imports the source inputs, not a cached tax number; its lump
sums are recalculated after allocation/amount/age changes. Other income and pension
cash flows retain their existing simplified assumptions. An imported explicit
payment month is used until the corresponding age is changed. Annual rows map
calendar payment years to birth-year-relative age.

Validation: `npm test`, `npm run lint`, `npm run build`. Copy the build output into `public/tools/retirement-compass/` before publishing.
The deployment workflow builds the main site and publishes these static assets.

Sources:
- https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2732.htm
- https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2735.htm
- https://www.mhlw.go.jp/content/10600000/001773795.pdf
- https://www.ideco-koushiki.jp/start/entry.html
