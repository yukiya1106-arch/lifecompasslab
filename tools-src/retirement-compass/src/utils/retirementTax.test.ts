import assert from 'node:assert/strict';
import test from 'node:test';
import type { CompassInputs, PastLumpSum } from '../types';
import { analyzeReceiptHistory, calculateRetirementTaxPlan, retirementTax } from './retirementTax';
import { calculateRetirementDeduction, runCompassCalculation, calculateCustomCompassScenario, calculateDcTimingComparison } from './calculations';
import { defaultDcProfile, getDcContributionPolicy, allowedMonthlyContribution } from './dcPolicy';

const base: CompassInputs = {
  birthYearMonth: '1966-07', joinedYearMonth: '1989-04', dcJoinedYearMonth: '2001-10', dcJoinedEndYearMonth: '2026-07',
  companyRetirementAge: 60, companyRetirementEstimate: 2000, corporateDcEstimate: 500, idecoEstimate: 0,
  dcIdecoReceiptAge: 65, dcIdecoReceiptMethod: 'lumpSum', publicPensionEstimate: 200, publicPensionStartAge: 65,
  workAfterRetirement: false, workUntilAge: 65, workAnnualSalary: 0, companyRetirementMonth: 7, companyRetirementPaymentMonth: 8,
  corporateDcJoinStart: '2001-10', corporateDcJoinEnd: '2026-07', idecoJoinStart: '', idecoJoinEnd: '',
  hasPastLumpSum: 'yes', pastLumpSums: [],
};
const past: PastLumpSum = { id: 'past', name: '既受取DC', type: 'corporateDc', receiveYearMonth: '2025-07', amount: 1000, joinStart: '2001-10', joinEnd: '2025-07' };

test('最低控除80万円と重複1年分40万円を区別する', () => {
  assert.equal(calculateRetirementDeduction(1), 80);
  const a = analyzeReceiptHistory([{ start: '2020-01', end: '2026-01' }], '2026-07', false,
    [{ ...past, type: 'companyRetirement', receiveYearMonth: '2025-01', joinStart: '2020-01', joinEnd: '2021-01' }]);
  assert.equal(a.originalDeduction, 240);
  assert.equal(a.reductionAmount, 40);
});
test('同年合算の空白期間を過去履歴との重複として数えない', () => {
  const inputs = { ...base, joinedYearMonth: '2020-07', dcJoinedYearMonth: '2000-07', dcJoinedEndYearMonth: '2010-07', dcIdecoReceiptAge: 60, companyRetirementEstimate: 1000, corporateDcEstimate: 1000 };
  const without = runCompassCalculation(inputs);
  const withGap = runCompassCalculation({ ...inputs, pastLumpSums: [{ ...past, type: 'companyRetirement', receiveYearMonth: '2019-07', joinStart: '2011-07', joinEnd: '2019-07' }] });
  assert.equal(without.combinedAdjustedDeduction, 640);
  assert.equal(withGap.combinedAdjustedDeduction, 640);
  assert.equal(withGap.lumpSumScenario.estimatedTax, without.lumpSumScenario.estimatedTax);
});
test('国税庁2735の同年受取例：合算税額と既徴収税額を区別する', () => {
  const plan = calculateRetirementTaxPlan({ ...base, joinedYearMonth: '2019-04', companyServiceEndYearMonth: '2026-08', companyReceiptYearMonth: '2026-09', companyRetirementEstimate: 180,
    pastLumpSums: [{ ...past, type: 'companyRetirement', receiveYearMonth: '2026-05', joinStart: '2017-04', joinEnd: '2026-04', amount: 400, paidTax: 3.021 }] }, 0);
  const y = plan.years[0];
  assert.equal(y.totalAmount, 580);
  assert.equal(y.analysis.adjustedDeduction, 400);
  assert.equal(y.taxableIncome, 90);
  assert.equal(y.incomeTax, 4.5945);
  assert.equal(y.residentTax, 9);
  assert.equal(y.taxOnCurrent, 10.5735);
  assert.equal(plan.netAmount, 169.4265);
});
test('同年履歴で税額が変わり、過去の受取額は今回の手取りに足さない', () => {
  const without = runCompassCalculation(base);
  const input = { ...base, pastLumpSums: [{ ...past, receiveYearMonth: '2026-01' }] };
  const result = runCompassCalculation(input);
  assert.ok(result.lumpSumScenario.estimatedTax > without.lumpSumScenario.estimatedTax);
  assert.equal(result.taxPlan.years[0].paidTaxEstimated, true);
  assert.equal(result.lumpSumScenario.netAmount, 2500 - result.lumpSumScenario.estimatedTax);
  assert.equal(calculateCustomCompassScenario(input, result, 500).estimatedTaxLumpSum, result.lumpSumScenario.estimatedTax);
  assert.equal(calculateCustomCompassScenario(input, result, 0).companyRetirementTax, result.pensionScenario.companyRetirementTax);
});
test('11か月と12か月、重複履歴の二重計上、終了月を統一', () => {
  const periods = [{ start: '2000-01', end: '2026-01' }];
  const receipt = { ...past, joinStart: '2020-01', joinEnd: '2020-12' };
  assert.equal(analyzeReceiptHistory(periods, '2026-01', true, [receipt]).overlapYears, 0);
  const full = { ...receipt, joinEnd: '2021-01' };
  const a = analyzeReceiptHistory(periods, '2026-01', true, [full, { ...full, id: 'second' }]);
  assert.equal(a.overlapMonths, 12);
  assert.equal(a.overlapYears, 1);
});
test('9年ルールの対象DCがあると2026年以後の通常退職金も9年内判定に含める', () => {
  const dc = { ...past, receiveYearMonth: '2026-01', amount: 40, joinStart: '2000-01', joinEnd: '2001-01' };
  const regular = { ...past, id: 'regular', type: 'companyRetirement' as const, receiveYearMonth: '2027-01', joinStart: '2010-01', joinEnd: '2012-01' };
  const a = analyzeReceiptHistory([{ start: '2000-01', end: '2035-01' }], '2035-01', false, [dc, regular]);
  assert.equal(a.details[1].adjustmentRule, 'dc-first-10-year');
  assert.equal(a.overlapYears, 3);
});
test('同年のDC金額が0なら19年ルールを発動しない', () => {
  const a = calculateRetirementTaxPlan({ ...base, dcIdecoReceiptAge: 60, pastLumpSums: [{ ...past, type: 'companyRetirement', receiveYearMonth: '2020-01' }] }, 0);
  assert.equal(a.years[0].analysis.reductionAmount, 0);
});
test('受取年月の年またぎを年齢より優先する', () => {
  const r = runCompassCalculation({ ...base, dcIdecoReceiptAge: 60, companyReceiptYearMonth: '2027-01', dcReceiptYearMonth: '2026-12' });
  assert.equal(r.lumpSumScenario.sameYearReceipt, false);
  assert.deepEqual(r.taxPlan.years.map(y => y.year), [2026, 2027]);
  assert.ok(r.pastLumpSumAnalysis.reductionAmount > 0);
});
test('課税所得は1,000円未満切捨て、国税庁800万円・11年の例', () => {
  assert.equal(retirementTax(800, 440).incomeTax, 9.189);
  assert.equal(retirementTax(800.19, 440).taxableIncome, 180);
});
test('過去受取額800万円境界と控除未満の期間換算を説明に含める', () => {
  for (const [amount, years] of [[799, 19], [800, 20], [869, 20], [870, 21]]) {
    const a = analyzeReceiptHistory([{ start: '1980-01', end: '2026-01' }], '2026-01', true,
      [{ ...past, amount, joinStart: '1980-01', joinEnd: '2020-01' }]);
    assert.equal(a.details[0].effectivePastYears, years);
    assert.equal(a.details[0].usedAmountBasedPeriod, true);
  }
});
test('2026年11月と12月のiDeCo上限、第3号、基金合算', () => {
  const employee = { ...defaultDcProfile, category: 'employee' as const, basicPensionStartAge: 75, employmentEndAge: 70 };
  assert.equal(getDcContributionPolicy('2026-11', '1980-01', employee).limit, 2.3);
  assert.equal(getDcContributionPolicy('2026-12', '1980-01', employee).limit, 6.2);
  assert.equal(getDcContributionPolicy('2026-12', '1980-01', { ...employee, employerContribution: 1.2, dbEquivalent: 2 }).limit, 3);
  assert.equal(getDcContributionPolicy('2026-12', '1980-01', { ...employee, category: 'self', nationalPensionFund: 2 }).limit, 5.5);
  assert.equal(getDcContributionPolicy('2026-12', '1980-01', { ...employee, category: 'dependent' }).limit, 2.3);
});
test('70歳・受給開始・マッチング・経過措置・最低掛金の境界', () => {
  const p = { ...defaultDcProfile, category: 'nonInsured' as const, basicPensionStartAge: 75 };
  assert.equal(getDcContributionPolicy('2026-11', '1960-01', p).limit, 0);
  assert.equal(getDcContributionPolicy('2026-12', '1960-01', p).limit, 6.2);
  assert.equal(getDcContributionPolicy('2030-01', '1960-01', p).limit, 0);
  assert.equal(getDcContributionPolicy('2026-12', '1960-01', { ...p, alreadyReceivedBasicPension: true }).limit, 0);
  assert.equal(getDcContributionPolicy('2026-12', '1960-01', { ...p, matchingContribution: true }).limit, 0);
  assert.equal(getDcContributionPolicy('2029-11', '1965-01', { ...p, hasContinuationHistory: false }).limit, 6.2);
  assert.equal(getDcContributionPolicy('2029-12', '1965-01', { ...p, hasContinuationHistory: false }).limit, 0);
  assert.equal(allowedMonthlyContribution(.4, getDcContributionPolicy('2026-12', '1960-01', p)), 0);
});
test('比較表は未設定の掛金を加えず、施行前の空白月を加入年数に加えない', () => {
  assert.equal(calculateDcTimingComparison(base, 0, .5).find(c => c.receiptAge === 65)?.additionalContributions, 0);
  const input = { ...base, dcContributionProfile: { ...defaultDcProfile, category: 'nonInsured' as const, basicPensionStartAge: 75 } };
  const result = calculateDcTimingComparison(input, 0, .5).find(c => c.receiptAge === 65)!;
  assert.equal(result.additionalContributions, 55 * .5); // 2026-12〜2031-06
  assert.ok(result.servicePeriods?.some(p => p.start === '2026-12'));
  assert.ok(!result.servicePeriods?.some(p => p.start === '2026-07' && p.end === '2026-08'));
});

test('登録済みiDeCo老齢一時金の受取後には追加掛金を計上しない', () => {
  const input = { ...base, pastLumpSums: [{ ...past, type: 'ideco' as const }],
    dcContributionProfile: { ...defaultDcProfile, category: 'nonInsured' as const, basicPensionStartAge: 75 } };
  assert.equal(calculateDcTimingComparison(input, 0, .5).find(c => c.receiptAge === 65)?.additionalContributions, 0);
});
