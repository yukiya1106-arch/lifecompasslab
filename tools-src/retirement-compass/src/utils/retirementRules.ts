// 金額は万円。税制とDC加入制度は施行日を分けて管理する。
export const retirementRules = {
  version: '2026-01',
  source: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2732.htm',
  sameYearSource: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2735.htm',
  dcFirstEffectiveFrom: '2026-01',
  generalLookback: 4,
  dcFirstLookback: 9,
  dcCurrentLookback: 19,
  minimumDeduction: 80,
  firstBandYears: 20,
  firstBandAnnual: 40,
  laterBandAnnual: 70,
} as const;

/** 最低額を適用しない控除相当額。重複年数にはこちらを使う。 */
export function deductionForYears(years: number): number {
  const n = Math.max(0, years);
  const { firstBandYears, firstBandAnnual, laterBandAnnual } = retirementRules;
  return Math.min(n, firstBandYears) * firstBandAnnual + Math.max(0, n - firstBandYears) * laterBandAnnual;
}
export function basicRetirementDeduction(years: number): number {
  return Math.max(retirementRules.minimumDeduction, deductionForYears(Math.ceil(years)));
}

export const dcRuleVersions = [
  { effectiveFrom: '2024-12', combinedLimit: 5.5, selfEmployedLimit: 6.8, employeeLimit: 2.3, employeeWithPensionLimit: 2, expandedAge: false },
  { effectiveFrom: '2026-12', combinedLimit: 6.2, selfEmployedLimit: 7.5, employeeLimit: 6.2, employeeWithPensionLimit: 6.2, expandedAge: true },
] as const;
export const dcRuleSource = 'https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/nenkin/nenkin/kyoshutsu/2025kaisei.html';
