import type { CompassInputs, PastLumpSum, PastLumpSumAnalysis } from '../types';
import { basicRetirementDeduction, deductionForYears, retirementRules } from './retirementRules';

export interface ServicePeriod { start: string; end: string }
export interface RetirementReceipt extends PastLumpSum {
  periods?: ServicePeriod[];
  current?: 'company' | 'dc';
}
export interface RetirementTaxYear {
  year: number;
  currentAmount: number;
  priorSameYearAmount: number;
  totalAmount: number;
  serviceMonths: number;
  serviceYears: number;
  periods: ServicePeriod[];
  analysis: PastLumpSumAnalysis;
  taxableIncome: number;
  incomeTax: number;
  incomeTaxRate: number;
  incomeTaxDeduction: number;
  residentTax: number;
  annualTax: number;
  paidTax: number;
  paidTaxEstimated: boolean;
  taxOnCurrent: number;
  companyTax: number;
  dcTax: number;
  warnings: string[];
}
export interface RetirementTaxPlan {
  years: RetirementTaxYear[];
  estimatedTax: number;
  companyTax: number;
  dcTax: number;
  netAmount: number;
}

export function monthValue(ym: string): number {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym || '')) return NaN;
  const [y, m] = ym.split('-').map(Number);
  return y * 12 + m - 1;
}
export function monthLabel(value: number): string {
  return `${Math.floor(value / 12)}-${String(value % 12 + 1).padStart(2, '0')}`;
}
export function ageMonth(inputs: CompassInputs, age: number): string {
  return monthLabel(monthValue(inputs.birthYearMonth) + Math.round(age * 12));
}
export function receiptDates(inputs: CompassInputs) {
  return {
    companyEnd: inputs.companyServiceEndYearMonth || ageMonth(inputs, inputs.companyRetirementAge),
    company: inputs.companyReceiptYearMonth || ageMonth(inputs, inputs.companyRetirementAge),
    dc: inputs.dcReceiptYearMonth || ageMonth(inputs, inputs.dcIdecoReceiptAge),
  };
}
// 年月入力の概算は全て [開始月, 終了月) に統一。日単位の確定税額とは区別する。
export function periodMonths(periods: ServicePeriod[]): Set<number> {
  const result = new Set<number>();
  for (const p of periods) {
    const start = monthValue(p.start), end = monthValue(p.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 1200) continue;
    for (let m = start; m < end; m++) result.add(m);
  }
  return result;
}
export function receiptPeriods(item: RetirementReceipt): ServicePeriod[] {
  return item.periods || [{ start: item.joinStart, end: item.joinEnd }];
}
export function compactPeriods(periods: ServicePeriod[]): ServicePeriod[] {
  const months = [...periodMonths(periods)].sort((a, b) => a - b);
  const result: ServicePeriod[] = [];
  for (const m of months) {
    const last = result[result.length - 1];
    if (last && last.end === monthLabel(m)) last.end = monthLabel(m + 1);
    else result.push({ start: monthLabel(m), end: monthLabel(m + 1) });
  }
  return result;
}
export function validateCompassInputs(inputs: CompassInputs): string[] {
  const messages: string[] = [];
  const dates = receiptDates(inputs);
  if (!Number.isFinite(monthValue(inputs.birthYearMonth))) messages.push('生年月を入力してください。');
  for (const [label, start, end] of [
    ['会社の勤続期間', inputs.joinedYearMonth, dates.companyEnd],
    ['DC/iDeCoの加入期間', inputs.dcJoinedYearMonth, inputs.dcJoinedEndYearMonth],
  ]) {
    if (!Number.isFinite(monthValue(start)) || !Number.isFinite(monthValue(end)) || end <= start) messages.push(`${label}の開始月と終了月を確認してください。終了月は開始月より後にします。`);
  }
  if (dates.companyEnd > dates.company) messages.push('会社退職金の受取年月は勤続終了年月以後にしてください。');
  if (inputs.dcJoinedEndYearMonth > dates.dc) messages.push('DC/iDeCoの加入終了年月は受取年月以前にしてください。');
  if (inputs.companyRetirementAge < 18 || inputs.companyRetirementAge > 100 || inputs.dcIdecoReceiptAge < 60 || inputs.dcIdecoReceiptAge > 75) messages.push('退職年齢（18〜100歳）・DC受取年齢（60〜75歳）を確認してください。');
  if ([inputs.companyRetirementEstimate, inputs.corporateDcEstimate, inputs.idecoEstimate].some(n => !Number.isFinite(n) || n < 0)) messages.push('受取額は0以上の金額を入力してください。');
  return messages;
}
const isDc = (item: PastLumpSum) => item.type === 'corporateDc' || item.type === 'ideco';
const round = (value: number) => Math.round(value * 10000) / 10000;
const yearOf = (ym: string) => Number(ym.slice(0, 4));

export function analyzeReceiptHistory(
  periods: ServicePeriod[], receiptYearMonth: string, currentHasDc: boolean,
  history: RetirementReceipt[], original = basicRetirementDeduction(Math.ceil(periodMonths(periods).size / 12)),
): PastLumpSumAnalysis {
  const currentMonths = periodMonths(periods);
  const year = yearOf(receiptYearMonth);
  const triggersNineYears = history.some(p => isDc(p) && p.amount > 0
    && p.receiveYearMonth >= retirementRules.dcFirstEffectiveFrom
    && year - yearOf(p.receiveYearMonth) >= 1 && year - yearOf(p.receiveYearMonth) <= 9);
  const overlap = new Set<number>();
  const details = history.map(item => {
    const diff = year - yearOf(item.receiveYearMonth);
    const valid = Number.isFinite(monthValue(item.receiveYearMonth)) && periodMonths(receiptPeriods(item)).size > 0 && Number.isFinite(item.amount) && item.amount >= 0;
    let adjustmentRule: PastLumpSumAnalysis['details'][number]['adjustmentRule'] = 'none';
    if (valid && item.amount > 0 && diff > 0) {
      if (currentHasDc && diff <= retirementRules.dcCurrentLookback) adjustmentRule = 'dc-current-20-year';
      else if (triggersNineYears && item.receiveYearMonth >= retirementRules.dcFirstEffectiveFrom && diff <= retirementRules.dcFirstLookback) adjustmentRule = 'dc-first-10-year';
      else if (diff <= retirementRules.generalLookback) adjustmentRule = 'general-5-year';
    }
    const months = [...periodMonths(receiptPeriods(item))].sort((a, b) => a - b);
    const years = Math.ceil(months.length / 12);
    const usedAmountBasedPeriod = item.amount >= 0 && item.amount < basicRetirementDeduction(years);
    const effectivePastYears = usedAmountBasedPeriod
      ? Math.floor(item.amount <= 800 ? item.amount / 40 : (item.amount - 800) / 70 + 20) : years;
    const effective = usedAmountBasedPeriod ? months.slice(0, effectivePastYears * 12) : months;
    const matched = adjustmentRule === 'none' ? [] : effective.filter(m => currentMonths.has(m));
    matched.forEach(m => overlap.add(m));
    const ruleLabel = adjustmentRule === 'dc-current-20-year' ? '前年以前19年内（今回DC）'
      : adjustmentRule === 'dc-first-10-year' ? '前年以前9年内（2026年以後のDC受取あり）'
      : adjustmentRule === 'general-5-year' ? '前年以前4年内' : '調整対象外';
    const reason = !valid ? '年月・金額・対象期間を確認してください'
      : item.amount === 0 ? '受取額が0円のため対象外'
      : diff === 0 ? '同年受取として金額・期間を合算（過去年の重複控除はしません）'
      : diff < 0 ? 'この受取より後の年のため対象外'
      : adjustmentRule === 'none' ? '確認対象の年数の範囲外'
      : matched.length === 0 ? '対象年内ですが、計算上の期間に重なりなし'
      : matched.length < 12 ? '重複は1年未満のため、切捨て後の減額は0円'
      : `${ruleLabel}。重複期間を合算して控除を調整`;
    return { id: item.id, name: item.name || '過去の一時金', overlapYears: Math.floor(matched.length / 12),
      isWithin19Years: adjustmentRule !== 'none', adjustmentRule, effectivePastYears, usedAmountBasedPeriod,
      receiveYearMonth: item.receiveYearMonth, amount: item.amount, originalPeriod: receiptPeriods(item),
      effectivePeriod: effective.length ? compactPeriods(effective.map(m => ({ start: monthLabel(m), end: monthLabel(m + 1) }))).map(p => `${p.start}〜${p.end}`).join('、') + '（終了月を除く）' : '0年',
      overlapMonths: matched.length, ruleLabel, reason };
  });
  const overlapYears = Math.floor(overlap.size / 12);
  const reductionAmount = Math.min(original, deductionForYears(overlapYears));
  return { hasImpact: reductionAmount > 0, overlapYears, overlapMonths: overlap.size,
    originalDeduction: original, adjustedDeduction: original - reductionAmount, reductionAmount,
    statusMessage: `${original.toLocaleString()}万円 − 重複${overlapYears}年分 ${reductionAmount.toLocaleString()}万円 ＝ ${(original - reductionAmount).toLocaleString()}万円。重複月は複数履歴にあっても1回だけ数えます。`, details };
}

/** 一般退職手当等の概算。課税所得は1,000円未満切捨て。 */
export function retirementTax(amount: number, deduction: number) {
  const taxableYen = Math.floor(Math.max(0, amount - deduction) * 10000 / 2 / 1000 + 1e-8) * 1000;
  const bands = [[40000000, .45, 4796000], [18000000, .40, 2796000], [9000000, .33, 1536000], [6950000, .23, 636000], [3300000, .20, 427500], [1950000, .10, 97500], [0, .05, 0]];
  const [, rate, offset] = bands.find(([lower]) => taxableYen > lower) || bands[bands.length - 1];
  const incomeTax = Math.floor(Math.max(0, taxableYen * rate - offset) * 1.021 + 1e-8) / 10000;
  const residentTax = Math.floor(taxableYen * .05 / 100) * 100 * 2 / 10000;
  return { taxableIncome: taxableYen / 10000, incomeTax, incomeTaxRate: rate, incomeTaxDeduction: offset / 10000, residentTax, total: round(incomeTax + residentTax) };
}

export function currentReceipts(inputs: CompassInputs, dcAmount: number): RetirementReceipt[] {
  const dates = receiptDates(inputs);
  const dcEnd = inputs.dcJoinedEndYearMonth || inputs.corporateDcJoinEnd || dates.companyEnd;
  return [
    { id: '__current-company-retirement__', name: '今回の会社退職金', type: 'companyRetirement' as const, current: 'company' as const,
      receiveYearMonth: dates.company, amount: inputs.companyRetirementEstimate, joinStart: inputs.joinedYearMonth, joinEnd: dates.companyEnd },
    { id: '__current-dc-ideco__', name: '今回のDC/iDeCo一時金', type: 'corporateDc' as const, current: 'dc' as const,
      receiveYearMonth: dates.dc, amount: dcAmount, joinStart: inputs.dcJoinedYearMonth || inputs.joinedYearMonth,
      periods: inputs.dcServicePeriods?.map(p => ({ ...p, end: monthValue(p.end) > monthValue(dates.dc) ? dates.dc : p.end })),
      joinEnd: monthValue(dcEnd) > monthValue(dates.dc) ? dates.dc : dcEnd },
  ].filter(item => item.amount > 0);
}

export function calculateRetirementTaxPlan(inputs: CompassInputs, dcAmount: number): RetirementTaxPlan {
  const current = currentReceipts(inputs, dcAmount);
  const history: RetirementReceipt[] = inputs.hasPastLumpSum === 'yes' ? inputs.pastLumpSums : [];
  const all = [...history, ...current];
  const years = [...new Set(current.map(item => yearOf(item.receiveYearMonth)))].sort().map(year => {
    const now = current.filter(p => yearOf(p.receiveYearMonth) === year);
    const paid = history.filter(p => yearOf(p.receiveYearMonth) === year && p.amount > 0);
    const thisYear = [...now, ...paid];
    const prior = all.filter(p => yearOf(p.receiveYearMonth) < year && p.amount > 0);
    const periods = compactPeriods(thisYear.flatMap(receiptPeriods));
    const serviceMonths = periodMonths(periods).size;
    const analysis = analyzeReceiptHistory(periods, `${year}-12`, thisYear.some(isDc), [...prior, ...paid]);
    const currentAmount = now.reduce((sum, p) => sum + p.amount, 0);
    const priorSameYearAmount = paid.reduce((sum, p) => sum + p.amount, 0);
    const totalAmount = currentAmount + priorSameYearAmount;
    const tax = retirementTax(totalAmount, analysis.adjustedDeduction);
    const paidAnalysis = analyzeReceiptHistory(paid.flatMap(receiptPeriods), `${year}-12`, paid.some(isDc), prior);
    const paidTaxEstimated = paid.some(p => p.paidTax === undefined);
    // 未入力時は同年既受取分全体を同条件で再計算。実額と推計を混ぜない。
    const paidTax = paidTaxEstimated ? retirementTax(priorSameYearAmount, paidAnalysis.adjustedDeduction).total
      : paid.reduce((sum, p) => sum + (p.paidTax || 0), 0);
    const taxOnCurrent = round(Math.max(0, tax.total - paidTax));
    const companyAmount = now.filter(p => p.current === 'company').reduce((sum, p) => sum + p.amount, 0);
    const companyTax = round(taxOnCurrent * companyAmount / Math.max(1, currentAmount));
    const warnings = [
      ...(paidTaxEstimated ? ['同年の既徴収税額が未入力のため、既受取分の税額を推計して差し引いています。'] : []),
      ...(paidTax > tax.total ? ['既徴収税額が年分の税額を上回ります。還付は今回の手取りに加算していません。'] : []),
      ...(inputs.hasPastLumpSum === 'unknown' ? ['受取履歴が不明のため、未登録の履歴は反映していません。'] : []),
    ];
    return { year, currentAmount, priorSameYearAmount, totalAmount, serviceMonths, serviceYears: Math.ceil(serviceMonths / 12), periods, analysis,
      taxableIncome: tax.taxableIncome, incomeTax: tax.incomeTax, incomeTaxRate: tax.incomeTaxRate, incomeTaxDeduction: tax.incomeTaxDeduction, residentTax: tax.residentTax, annualTax: tax.total,
      paidTax, paidTaxEstimated, taxOnCurrent, companyTax, dcTax: round(taxOnCurrent - companyTax), warnings };
  });
  const estimatedTax = round(years.reduce((sum, y) => sum + y.taxOnCurrent, 0));
  return { years, estimatedTax, companyTax: round(years.reduce((sum, y) => sum + y.companyTax, 0)),
    dcTax: round(years.reduce((sum, y) => sum + y.dcTax, 0)),
    netAmount: round(Math.max(0, inputs.companyRetirementEstimate + dcAmount - estimatedTax)) };
}
