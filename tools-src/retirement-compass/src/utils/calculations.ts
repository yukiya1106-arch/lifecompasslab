import { defaultDcProfile, getDcContributionPolicy, allowedMonthlyContribution } from './dcPolicy';
import { monthValue, monthLabel, compactPeriods } from './retirementTax';
import { basicRetirementDeduction } from './retirementRules';
import { analyzeReceiptHistory, calculateRetirementTaxPlan, currentReceipts, receiptDates, receiptPeriods, periodMonths, type RetirementTaxPlan } from './retirementTax';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CompassInputs,
  CompassResults,
  DcContributionContinuationImpact,
  DcTimingComparisonResult,
  LumpSumScenarioResult,
  PensionScenarioResult,
  HybridScenarioResult,
  PastLumpSum,
  PastLumpSumAnalysis,
} from '../types';

type CurrentLumpSumKind = 'companyRetirement' | 'dcIdeco' | 'combined';

/**
 * 勤続年数の概算計算（月数切り上げ）
 */
export function calculateServiceYears(joinedYearMonth: string, birthYearMonth: string, retirementAge: number): number {
  if (!joinedYearMonth || !birthYearMonth) return 38; // デフォルト：38年

  try {
    const [birthY, birthM] = birthYearMonth.split('-').map(Number);
    const [joinY, joinM] = joinedYearMonth.split('-').map(Number);
    
    if (isNaN(birthY) || isNaN(birthM) || isNaN(joinY) || isNaN(joinM)) {
      return 38;
    }

    // 退職年月の計算（生年月 + 退職年齢）
    const retireY = birthY + retirementAge;
    const retireM = birthM;

    // 勤続期間の月数
    const diffMonths = (retireY * 12 + retireM) - (joinY * 12 + joinM);
    
    if (diffMonths <= 0) return 1;

    // 月数から年数への換算（1ヶ月でも端数があれば1年に切り上げ）
    const years = Math.ceil(diffMonths / 12);
    return Math.max(1, years);
  } catch (e) {
    return 38;
  }
}

/**
 * 開始年月から終了年月までの加入・勤続年数を月単位で計算する。
 * 受取を待つ期間と、実際に加入していた期間を分けるために使用する。
 */
export function calculateServiceYearsBetween(startYearMonth: string, endYearMonth: string): number {
  const start = getYearMonthValue(startYearMonth);
  const end = getYearMonthValue(endYearMonth);
  if (!start || !end || end <= start) return 1;
  return Math.max(1, Math.ceil((end - start) / 12));
}

/**
 * DC/iDeCoの通算加入終了年月を解決する。
 * 新しい入力がない旧データでは、既存の企業型DC・iDeCo終了年月を補助的に使う。
 */
export function resolveDcJoinEndYearMonth(inputs: CompassInputs): string {
  if (inputs.dcJoinedEndYearMonth) return inputs.dcJoinedEndYearMonth;

  const legacyEnds = [inputs.corporateDcJoinEnd, inputs.idecoJoinEnd]
    .filter(Boolean)
    .sort((a, b) => getYearMonthValue(b) - getYearMonthValue(a));
  if (legacyEnds.length > 0) return legacyEnds[0];

  const [birthY, birthM] = (inputs.birthYearMonth || '1966-01').split('-').map(Number);
  return `${birthY + inputs.companyRetirementAge}-${String(birthM).padStart(2, '0')}`;
}

/**
 * 退職所得控除の計算
 * @param years 勤続年数
 */
export function calculateRetirementDeduction(years: number): number {
  return basicRetirementDeduction(years);
}

/**
 * 令和8年分の所得税基礎控除（万円）。
 * 合計所得金額に応じた概算で、非居住者などの個別条件は扱わない。
 */
export function calculateBasicDeduction2026(totalIncomeInManYen: number): number {
  if (totalIncomeInManYen <= 132) return 104;
  if (totalIncomeInManYen <= 336) return 88;
  if (totalIncomeInManYen <= 489) return 68;
  if (totalIncomeInManYen <= 655) return 67;
  if (totalIncomeInManYen <= 2350) return 62;
  if (totalIncomeInManYen <= 2400) return 48;
  if (totalIncomeInManYen <= 2450) return 32;
  if (totalIncomeInManYen <= 2500) return 16;
  return 0;
}

/**
 * 簡易税額計算（所得税＋復興特別所得税＋住民税）
 * 日本の所得税率（令和6年現在）および住民税（一律10%）に基づく簡易モデル
 */
export function calculateTaxModel(taxableIncomeInManYen: number): number {
  if (taxableIncomeInManYen <= 0) return 0;
  
  const incomeYen = taxableIncomeInManYen * 10000;
  let incomeTax = 0;

  // 所得税率（累進課税）
  if (incomeYen <= 1950000) {
    incomeTax = incomeYen * 0.05;
  } else if (incomeYen <= 3300000) {
    incomeTax = incomeYen * 0.10 - 97500;
  } else if (incomeYen <= 6950000) {
    incomeTax = incomeYen * 0.20 - 427500;
  } else if (incomeYen <= 9000000) {
    incomeTax = incomeYen * 0.23 - 636000;
  } else if (incomeYen <= 18000000) {
    incomeTax = incomeYen * 0.33 - 1536000;
  } else if (incomeYen <= 40000000) {
    incomeTax = incomeYen * 0.40 - 2796000;
  } else {
    incomeTax = incomeYen * 0.45 - 4796000;
  }

  // 復興特別所得税（所得税の2.1%）
  const reconstructionTax = incomeTax * 0.021;

  // 住民税（課税所得の10%）
  const residentTax = incomeYen * 0.10;

  const totalTaxYen = incomeTax + reconstructionTax + residentTax;
  return Math.round((totalTaxYen / 10000) * 100) / 100; // 万円単位で小数点第2位まで四捨五入
}

/**
 * 公的年金等控除の計算
 * @param pensionIncome 雑所得の対象となる年金額 (万円)
 * @param age 受取時の年齢
 */
export function calculatePensionDeduction(pensionIncome: number, age: number): number {
  if (pensionIncome <= 0) return 0;
  
  const Y = pensionIncome;
  if (age < 65) {
    if (Y <= 60) return Y;
    if (Y <= 130) return 60;
    if (Y <= 410) return Math.round((Y * 0.25 + 27.5) * 100) / 100;
    if (Y <= 770) return Math.round((Y * 0.15 + 68.5) * 100) / 100;
    if (Y <= 1000) return Math.round((Y * 0.05 + 145.5) * 100) / 100;
    return 195.5;
  } else {
    if (Y <= 110) return Y;
    if (Y <= 330) return 110;
    if (Y <= 410) return Math.round((Y * 0.25 + 27.5) * 100) / 100;
    if (Y <= 770) return Math.round((Y * 0.15 + 68.5) * 100) / 100;
    if (Y <= 1000) return Math.round((Y * 0.05 + 145.5) * 100) / 100;
    return 195.5;
  }
}

/**
 * 会社退職金の控除枠超過・収まり状況を判定
 */
export function calculateCompanyRetirementStatus(
  companyRetirementEstimate: number,
  deductionLimit: number
) {
  const isExcess = companyRetirementEstimate > deductionLimit;
  const excessAmount = isExcess ? companyRetirementEstimate - deductionLimit : 0;
  const withinLimit = isExcess ? deductionLimit : companyRetirementEstimate;
  const remainingLimit = isExcess ? 0 : deductionLimit - companyRetirementEstimate;

  return {
    isCompanyRetirementExcess: isExcess,
    companyRetirementExcessAmount: excessAmount,
    companyRetirementWithinLimit: withinLimit,
    remainingLimit,
  };
}

/**
 * 会社退職金を単体で受け取る場合の退職所得と税額の概算。
 * 一般退職手当等として2分の1課税を適用する。
 */
export function calculateCompanyRetirementTaxSummary(
  companyRetirementEstimate: number,
  deductionLimit: number
) {
  const excessAmount = Math.max(0, companyRetirementEstimate - deductionLimit);
  const taxableRetirementIncome = Math.round(excessAmount * 0.5 * 100) / 100;
  const estimatedTax = calculateTaxModel(taxableRetirementIncome);
  const estimatedNetAmount = Math.max(
    0,
    Math.round((companyRetirementEstimate - estimatedTax) * 100) / 100
  );

  return {
    companyRetirementEstimate,
    deductionLimit,
    excessAmount,
    taxableRetirementIncome,
    estimatedTax,
    estimatedNetAmount,
  };
}

/**
 * DC/iDeCoの受取時残高予想の合計
 */
export function calculateDcIdecoExpectedTotal(corporateDc: number, ideco: number): number {
  return corporateDc + ideco;
}

/**
 * 一時金受取時の控除超過額
 */
export function calculateLumpSumExcess(
  totalLumpSum: number,
  deductionLimit: number
): number {
  return Math.max(0, totalLumpSum - deductionLimit);
}

/**
 * シナリオ1: すべて一時金として受け取る場合
 */
export function calculateLumpSumScenario(
  companyRetirement: number,
  dcIdecoTotal: number,
  deductionLimit: number,
  timing?: {
    sameYearReceipt: boolean;
    companyDeductionLimit: number;
    dcIdecoDeductionLimit: number;
  }
): LumpSumScenarioResult {
  const totalAmount = companyRetirement + dcIdecoTotal;
  const sameYearReceipt = timing?.sameYearReceipt ?? true;
  const companyDeductionLimit = timing?.companyDeductionLimit ?? deductionLimit;
  const dcIdecoDeductionLimit = timing?.dcIdecoDeductionLimit ?? deductionLimit;

  const companyTaxableIncome = sameYearReceipt
    ? 0
    : Math.max(0, Math.round((companyRetirement - companyDeductionLimit) * 0.5 * 100) / 100);
  const dcIdecoTaxableIncome = sameYearReceipt
    ? 0
    : Math.max(0, Math.round((dcIdecoTotal - dcIdecoDeductionLimit) * 0.5 * 100) / 100);
  const excess = sameYearReceipt
    ? calculateLumpSumExcess(totalAmount, deductionLimit)
    : Math.max(0, companyRetirement - companyDeductionLimit) + Math.max(0, dcIdecoTotal - dcIdecoDeductionLimit);

  const taxableIncome = sameYearReceipt
    ? Math.max(0, Math.round(excess * 0.5 * 100) / 100)
    : Math.round((companyTaxableIncome + dcIdecoTaxableIncome) * 100) / 100;
  const estimatedTax = sameYearReceipt
    ? calculateTaxModel(taxableIncome)
    : Math.round((calculateTaxModel(companyTaxableIncome) + calculateTaxModel(dcIdecoTaxableIncome)) * 100) / 100;
  const netAmount = Math.max(0, Math.round((totalAmount - estimatedTax) * 100) / 100);

  let memo = '';
  if (excess === 0) {
    memo = sameYearReceipt
      ? '会社退職金とDC/iDeCo一時金を同じ年に受け取る前提で、合算後の退職所得控除内に収まる試算です。'
      : '会社退職金とDC/iDeCo一時金を別の年に受け取る前提で、それぞれ調整後の退職所得控除内に収まる試算です。';
  } else {
    memo = sameYearReceipt
      ? `同年の一時金合計が退職所得控除を ${excess.toLocaleString()}万円 超えるため、その2分の1を課税退職所得として概算します。`
      : `受取年ごとに計算すると、控除を超える額の合計は ${excess.toLocaleString()}万円です。各受取年の超過額の2分の1を課税退職所得として税額を概算します。`;
  }

  return {
    dcIdecoLumpSum: dcIdecoTotal,
    companyRetirement,
    totalAmount,
    deductionLimit,
    sameYearReceipt,
    companyDeductionLimit,
    dcIdecoDeductionLimit,
    companyTaxableIncome,
    dcIdecoTaxableIncome,
    taxableIncome,
    estimatedTax,
    netAmount,
    memo,
  };
}

export function calculatePensionScenario(
  companyRetirement: number,
  dcIdecoTotal: number,
  deductionLimit: number,
  publicPensionEstimate: number,
  receiptAge: number
): PensionScenarioResult {
  const pensionYears = 10; // 10年分割受取を想定
  const annualPensionAmount = Math.round((dcIdecoTotal / pensionYears) * 100) / 100;
  
  // 公的年金との合算年額
  const combinedAnnualAmount = publicPensionEstimate + annualPensionAmount;

  // 公的年金等控除の計算
  const pensionDeduction = calculatePensionDeduction(combinedAnnualAmount, receiptAge);
  const rawPensionIncome = Math.max(0, combinedAnnualAmount - pensionDeduction);

  // 簡易税額計算用の課税所得（社会保険料を年金収入の10%とする比較用モデル）
  const socialInsuranceDeduction = Math.round((combinedAnnualAmount * 0.10) * 100) / 100;
  const basicDeduction = calculateBasicDeduction2026(rawPensionIncome);
  const taxablePensionIncome = Math.max(0, Math.round((rawPensionIncome - socialInsuranceDeduction - basicDeduction) * 100) / 100);
  
  // 1年分の概算税額
  const estimatedTaxAnnual = calculateTaxModel(taxablePensionIncome);
  
  // 年額手取り額
  const dcShare = annualPensionAmount / Math.max(1, combinedAnnualAmount);
  const allocatedTax = estimatedTaxAnnual * dcShare;
  const allocatedSocialInsurance = socialInsuranceDeduction * dcShare;
  const netAmountAnnual = Math.max(0, Math.round((annualPensionAmount - allocatedTax - allocatedSocialInsurance) * 100) / 100);

  // 10年間分の手取り累計 (DC/iDeCo年金分)
  const totalNetPayout = Math.round((netAmountAnnual * pensionYears) * 100) / 100;

  // 会社退職金部分の税額と手取り
  const companyRetTaxable = Math.max(0, Math.round((Math.max(0, companyRetirement - deductionLimit) * 0.5) * 100) / 100);
  const companyRetirementTax = calculateTaxModel(companyRetTaxable);
  const companyRetirementNet = Math.max(0, Math.round((companyRetirement - companyRetirementTax) * 100) / 100);

  // 会社退職金を含めた10年間の総手取り額
  const cumulativeNetWithCompanyRetirement = Math.round((companyRetirementNet + totalNetPayout) * 100) / 100;

  const memo = `会社退職金は一時金（退職所得）として受け取り、DC/iDeCoは10年間の年金（雑所得）として分割受取する想定です。公的年金と合算されるため、税金や社会保険料が適用される目安が上がります。一時金課税を抑え、毎年の収入として受け取る比較です。`;

  return {
    annualPensionAmount,
    pensionYears,
    combinedAnnualAmount,
    pensionDeduction,
    rawPensionIncome,
    socialInsuranceDeduction,
    basicDeduction,
    taxablePensionIncome,
    estimatedTaxAnnual,
    netAmountAnnual,
    totalNetPayout,
    companyRetirementNet,
    companyRetirementTax,
    cumulativeNetWithCompanyRetirement,
    memo,
  };
}

/**
 * シナリオ3: 同年受取の配分例 (併用する場合)
 * ※ 同年受取の退職所得控除残額に収まる部分だけを一時金で受け取り、超える部分は年金（10年分割想定）
 */
export function calculateHybridScenario(
  companyRetirement: number,
  dcIdecoTotal: number,
  deductionLimit: number,
  publicPensionEstimate: number,
  receiptAge: number,
  timing?: {
    sameYearReceipt: boolean;
    companyDeductionLimit: number;
    dcIdecoDeductionLimit: number;
  }
): HybridScenarioResult {
  let lumpSumAmount = 0;
  let pensionTotal = 0;
  const sameYearReceipt = timing?.sameYearReceipt ?? true;
  const companyDeductionLimit = timing?.companyDeductionLimit ?? deductionLimit;
  const dcIdecoDeductionLimit = timing?.dcIdecoDeductionLimit ?? deductionLimit;

  // 同年受取の配分例の計算ルール
  if (!sameYearReceipt) {
    lumpSumAmount = Math.min(dcIdecoTotal, dcIdecoDeductionLimit);
    pensionTotal = dcIdecoTotal - lumpSumAmount;
  } else if (companyRetirement <= deductionLimit) {
    const remainingLimit = deductionLimit - companyRetirement;
    lumpSumAmount = Math.min(dcIdecoTotal, remainingLimit);
    pensionTotal = dcIdecoTotal - lumpSumAmount;
  } else {
    lumpSumAmount = 0;
    pensionTotal = dcIdecoTotal;
  }

  const lumpSumRatio = dcIdecoTotal > 0 ? Math.round((lumpSumAmount / dcIdecoTotal) * 100) : 0;
  const pensionRatio = dcIdecoTotal > 0 ? Math.round((pensionTotal / dcIdecoTotal) * 100) : 100;

  // 一時金部分 (会社退職金＋DC一時金部分)
  const totalLumpSumAmount = companyRetirement + lumpSumAmount;
  const companyExcess = Math.max(0, companyRetirement - companyDeductionLimit);
  const dcExcess = Math.max(0, lumpSumAmount - dcIdecoDeductionLimit);
  const excessLumpSum = sameYearReceipt
    ? calculateLumpSumExcess(totalLumpSumAmount, deductionLimit)
    : companyExcess + dcExcess;
  const companyTaxable = sameYearReceipt ? 0 : Math.round(companyExcess * 0.5 * 100) / 100;
  const dcTaxable = sameYearReceipt ? 0 : Math.round(dcExcess * 0.5 * 100) / 100;
  const taxableIncome = sameYearReceipt
    ? Math.max(0, Math.round(excessLumpSum * 0.5 * 100) / 100)
    : Math.round((companyTaxable + dcTaxable) * 100) / 100;
  const companyRetirementTax = sameYearReceipt ? 0 : calculateTaxModel(companyTaxable);
  const dcLumpSumTax = sameYearReceipt ? 0 : calculateTaxModel(dcTaxable);
  const estimatedTaxLumpSum = sameYearReceipt
    ? calculateTaxModel(taxableIncome)
    : Math.round((companyRetirementTax + dcLumpSumTax) * 100) / 100;
  const netLumpSumAmount = sameYearReceipt
    ? Math.max(0, Math.round((lumpSumAmount - (estimatedTaxLumpSum * (lumpSumAmount / Math.max(1, totalLumpSumAmount)))) * 100) / 100)
    : Math.max(0, Math.round((lumpSumAmount - dcLumpSumTax) * 100) / 100);

  // 年金部分 (10年分割)
  const annualPensionAmount = Math.round((pensionTotal / 10) * 100) / 100;
  
  const combinedAnnualAmount = publicPensionEstimate + annualPensionAmount;
  const pensionDeduction = calculatePensionDeduction(combinedAnnualAmount, receiptAge);
  const rawPensionIncome = Math.max(0, combinedAnnualAmount - pensionDeduction);
  const socialInsuranceDeduction = Math.round((combinedAnnualAmount * 0.10) * 100) / 100;
  const basicDeduction = calculateBasicDeduction2026(rawPensionIncome);
  const taxablePensionIncome = Math.max(0, Math.round((rawPensionIncome - socialInsuranceDeduction - basicDeduction) * 100) / 100);
  const estimatedTaxPensionAnnual = calculateTaxModel(taxablePensionIncome);
  const pensionShare = annualPensionAmount / Math.max(1, combinedAnnualAmount);
  const allocatedPensionTax = estimatedTaxPensionAnnual * pensionShare;
  const allocatedPensionInsurance = socialInsuranceDeduction * pensionShare;
  const netPensionAmountAnnual = Math.max(0, Math.round((annualPensionAmount - allocatedPensionTax - allocatedPensionInsurance) * 100) / 100);

  // DC/iDeCo部分のみの合計
  const firstYearNetTotal = Math.round((netLumpSumAmount + netPensionAmountAnnual) * 100) / 100;
  const cumulativeNetTotal = Math.round((netLumpSumAmount + (netPensionAmountAnnual * 10)) * 100) / 100;

  // 会社退職金単体での税額と手取り (他のシナリオと比較するための基準)
  const companyRetTaxable = sameYearReceipt
    ? Math.max(0, Math.round((Math.max(0, companyRetirement - deductionLimit) * 0.5) * 100) / 100)
    : companyTaxable;
  const allocatedCompanyTax = sameYearReceipt
    ? estimatedTaxLumpSum * (companyRetirement / Math.max(1, totalLumpSumAmount))
    : companyRetirementTax;
  const companyRetirementNet = Math.max(0, Math.round((companyRetirement - allocatedCompanyTax) * 100) / 100);

  // 会社退職金を含めた全体の手取り額の計算
  const totalNetLumpSumAmount = Math.max(0, Math.round((totalLumpSumAmount - estimatedTaxLumpSum) * 100) / 100);
  const cumulativeNetWithCompanyRetirement = Math.round((totalNetLumpSumAmount + (netPensionAmountAnnual * 10)) * 100) / 100;
  const firstYearNetWithCompanyRetirement = Math.round((totalNetLumpSumAmount + netPensionAmountAnnual) * 100) / 100;

  let memo = '';
  if (!sameYearReceipt) {
    memo = `会社退職金とDC/iDeCo一時金を別の年に受け取る前提で、DC/iDeCoの調整後控除額 ${dcIdecoDeductionLimit.toLocaleString()}万円までを一時金とし、残りを10年年金とする比較例です。`;
  } else if (companyRetirement <= deductionLimit) {
    const remainingLimit = deductionLimit - companyRetirement;
    if (dcIdecoTotal <= remainingLimit) {
      memo = `現在の入力では、DC/iDeCo全額が同年受取の控除残額に収まる見込みです。一時金部分として ${lumpSumAmount.toLocaleString()}万円（100%）を受け取る比較例です。`;
    } else {
      memo = `会社退職金で使い切らなかった退職所得控除の枠（${remainingLimit.toLocaleString()}万円）を一時金部分に使い、枠を超える部分は年金として分けて受け取る比較です。`;
    }
  } else {
    memo = `会社退職金だけで退職所得控除を超えているため、DC/iDeCoは一時金を0円とし、全額を年金部分（100%）として分割受取する想定です。`;
  }

  return {
    lumpSumRatio,
    pensionRatio,
    lumpSumAmount,
    totalLumpSumAmount,
    excessLumpSum,
    taxableIncome,
    estimatedTaxLumpSum,
    netLumpSumAmount,
    annualPensionAmount,
    combinedAnnualAmount,
    pensionDeduction,
    rawPensionIncome,
    socialInsuranceDeduction,
    basicDeduction,
    taxablePensionIncome,
    estimatedTaxPensionAnnual,
    netPensionAmountAnnual,
    firstYearNetTotal,
    cumulativeNetTotal,
    companyRetirementNet,
    companyRetirementTax: allocatedCompanyTax,
    cumulativeNetWithCompanyRetirement,
    firstYearNetWithCompanyRetirement,
    memo,
  };
}

/**
 * シナリオ: 任意プラン (ユーザーが一時金と年金の配分を自由に設定)
 */
export function calculateCustomScenario(
  companyRetirement: number,
  dcIdecoTotal: number,
  deductionLimit: number,
  publicPensionEstimate: number,
  receiptAge: number,
  customLumpSumAmount: number,
  timing?: {
    sameYearReceipt: boolean;
    companyDeductionLimit: number;
    dcIdecoDeductionLimit: number;
  }
): HybridScenarioResult {
  const sanitizedLumpSum = Math.max(0, Math.min(dcIdecoTotal, customLumpSumAmount));
  const pensionTotal = dcIdecoTotal - sanitizedLumpSum;
  const sameYearReceipt = timing?.sameYearReceipt ?? true;
  const companyDeductionLimit = timing?.companyDeductionLimit ?? deductionLimit;
  const dcIdecoDeductionLimit = timing?.dcIdecoDeductionLimit ?? deductionLimit;

  const lumpSumRatio = dcIdecoTotal > 0 ? Math.round((sanitizedLumpSum / dcIdecoTotal) * 100) : 0;
  const pensionRatio = dcIdecoTotal > 0 ? Math.round((pensionTotal / dcIdecoTotal) * 100) : 100;

  // 一時金部分 (会社退職金＋DC一時金部分)
  const totalLumpSumAmount = companyRetirement + sanitizedLumpSum;
  const companyExcess = Math.max(0, companyRetirement - companyDeductionLimit);
  const dcExcess = Math.max(0, sanitizedLumpSum - dcIdecoDeductionLimit);
  const excessLumpSum = sameYearReceipt
    ? calculateLumpSumExcess(totalLumpSumAmount, deductionLimit)
    : companyExcess + dcExcess;
  const companyTaxable = sameYearReceipt ? 0 : Math.round(companyExcess * 0.5 * 100) / 100;
  const dcTaxable = sameYearReceipt ? 0 : Math.round(dcExcess * 0.5 * 100) / 100;
  const taxableIncome = sameYearReceipt
    ? Math.max(0, Math.round(excessLumpSum * 0.5 * 100) / 100)
    : Math.round((companyTaxable + dcTaxable) * 100) / 100;
  const separateCompanyTax = sameYearReceipt ? 0 : calculateTaxModel(companyTaxable);
  const separateDcTax = sameYearReceipt ? 0 : calculateTaxModel(dcTaxable);
  const estimatedTaxLumpSum = sameYearReceipt
    ? calculateTaxModel(taxableIncome)
    : Math.round((separateCompanyTax + separateDcTax) * 100) / 100;
  const netLumpSumAmount = sameYearReceipt
    ? Math.max(0, Math.round((sanitizedLumpSum - (estimatedTaxLumpSum * (sanitizedLumpSum / Math.max(1, totalLumpSumAmount)))) * 100) / 100)
    : Math.max(0, Math.round((sanitizedLumpSum - separateDcTax) * 100) / 100);

  // 年金部分 (10年分割)
  const annualPensionAmount = Math.round((pensionTotal / 10) * 100) / 100;
  
  const combinedAnnualAmount = publicPensionEstimate + annualPensionAmount;
  const pensionDeduction = calculatePensionDeduction(combinedAnnualAmount, receiptAge);
  const rawPensionIncome = Math.max(0, combinedAnnualAmount - pensionDeduction);
  const socialInsuranceDeduction = Math.round((combinedAnnualAmount * 0.10) * 100) / 100;
  const basicDeduction = calculateBasicDeduction2026(rawPensionIncome);
  const taxablePensionIncome = Math.max(0, Math.round((rawPensionIncome - socialInsuranceDeduction - basicDeduction) * 100) / 100);
  const estimatedTaxPensionAnnual = calculateTaxModel(taxablePensionIncome);
  const pensionShare = annualPensionAmount / Math.max(1, combinedAnnualAmount);
  const allocatedPensionTax = estimatedTaxPensionAnnual * pensionShare;
  const allocatedPensionInsurance = socialInsuranceDeduction * pensionShare;
  const netPensionAmountAnnual = Math.max(0, Math.round((annualPensionAmount - allocatedPensionTax - allocatedPensionInsurance) * 100) / 100);

  // DC/iDeCo部分のみの合計
  const firstYearNetTotal = Math.round((netLumpSumAmount + netPensionAmountAnnual) * 100) / 100;
  const cumulativeNetTotal = Math.round((netLumpSumAmount + (netPensionAmountAnnual * 10)) * 100) / 100;

  // 会社退職金単体での税額と手取り
  const companyRetirementTax = sameYearReceipt
    ? estimatedTaxLumpSum * (companyRetirement / Math.max(1, totalLumpSumAmount))
    : separateCompanyTax;
  const companyRetirementNet = Math.max(0, Math.round((companyRetirement - companyRetirementTax) * 100) / 100);

  // 会社退職金を含めた全体の手取り額の計算
  const totalNetLumpSumAmount = Math.max(0, Math.round((totalLumpSumAmount - estimatedTaxLumpSum) * 100) / 100);
  const cumulativeNetWithCompanyRetirement = Math.round((totalNetLumpSumAmount + (netPensionAmountAnnual * 10)) * 100) / 100;
  const firstYearNetWithCompanyRetirement = Math.round((totalNetLumpSumAmount + netPensionAmountAnnual) * 100) / 100;

  const memo = '一時金で確保したい金額を自分で決め、残りを年金として分けて受け取る比較です。生活費や手元資金の必要額に合わせて調整できます。';

  return {
    lumpSumRatio,
    pensionRatio,
    lumpSumAmount: sanitizedLumpSum,
    totalLumpSumAmount,
    excessLumpSum,
    taxableIncome,
    estimatedTaxLumpSum,
    netLumpSumAmount,
    annualPensionAmount,
    combinedAnnualAmount,
    pensionDeduction,
    rawPensionIncome,
    socialInsuranceDeduction,
    basicDeduction,
    taxablePensionIncome,
    estimatedTaxPensionAnnual,
    netPensionAmountAnnual,
    firstYearNetTotal,
    cumulativeNetTotal,
    companyRetirementNet,
    companyRetirementTax,
    cumulativeNetWithCompanyRetirement,
    firstYearNetWithCompanyRetirement,
    memo,
  };
}

/**
 * 整理結果サマリーの作成
 */
export function buildResultSummary(
  inputs: CompassInputs,
  companyRetirementDeduction: number,
  sameYearDeduction: number,
  dcIdecoTotal: number,
  dcIdecoDeduction: number
): { summaryTitle: string; summaryText: string; keyPoints: string[] } {
  const compRet = inputs.companyRetirementEstimate;
  const isExcess = compRet > companyRetirementDeduction;
  const companyDifference = Math.abs(compRet - companyRetirementDeduction);
  const isSameYearReceipt = inputs.companyRetirementAge === inputs.dcIdecoReceiptAge;
  const sameYearRemaining = Math.max(0, sameYearDeduction - compRet);
  const dcAvailableDeduction = isSameYearReceipt ? sameYearRemaining : dcIdecoDeduction;
  const dcExcess = Math.max(0, dcIdecoTotal - dcAvailableDeduction);

  let summaryTitle = '';
  let summaryText = isSameYearReceipt
    ? '会社退職金とDC/iDeCo一時金を同じ年に受け取る前提で、合算控除額と受取方法を比較します。'
    : `会社退職金を${inputs.companyRetirementAge}歳、DC/iDeCoを${inputs.dcIdecoReceiptAge}歳で受け取る前提で、受取年ごとに控除額を確認します。`;
  const keyPoints: string[] = [];

  if (isExcess) {
    summaryTitle = '会社退職金は退職所得控除を超える見込みです';
    keyPoints.push(`会社退職金単体（${compRet.toLocaleString()}万円）が勤続年数からの概算控除額（${companyRetirementDeduction.toLocaleString()}万円）を ${companyDifference.toLocaleString()}万円 超えるため、一時金受取時は一部が課税対象となる目安です。`);
    keyPoints.push(isSameYearReceipt
      ? `同年受取では、会社退職金とDC/iDeCo一時金を合算して課税退職所得を概算します。`
      : `DC/iDeCo一時金は、先に受け取る一時金との期間の重なりを反映した控除額（${dcIdecoDeduction.toLocaleString()}万円）で別に概算します。`);
    keyPoints.push(`退職後も再雇用や就労の予定がある場合は、働き終える年齢（再雇用終了時など）に合わせて受取を始めると、収入の切り替わりを整理しやすくなります。`);
  } else {
    summaryTitle = dcExcess > 0
      ? `会社退職金は控除内ですが、DC/iDeCo一時金は控除額を${dcExcess.toLocaleString()}万円超える目安です`
      : '会社退職金とDC/iDeCo一時金は、それぞれ控除内に収まる目安です';
    keyPoints.push(`会社退職金（${compRet.toLocaleString()}万円）は、会社退職金単体の概算控除額（${companyRetirementDeduction.toLocaleString()}万円）の範囲内に収まる試算です。`);
    keyPoints.push(isSameYearReceipt
      ? `同年受取の合算控除額から会社退職金を差し引いた ${sameYearRemaining.toLocaleString()}万円 が、DC/iDeCo一時金を比較する際の残額目安です。`
      : `DC/iDeCo一時金（${dcIdecoTotal.toLocaleString()}万円）は、受取順序と期間の重なりを反映した控除額（${dcIdecoDeduction.toLocaleString()}万円）で別に概算します。`);
    keyPoints.push(`表示する控除額は別の年へ持ち越す枠ではありません。受取年と過去の一時金履歴ごとに、期間の重なりを確認した結果です。`);
  }

  return {
    summaryTitle,
    summaryText,
    keyPoints: keyPoints.slice(0, 3), // 3つ以内
  };
}

/**
 * DC/iDeCoの受取方法における確認事項を作成
 */
export function buildDcIdecoGuidance(
  inputs: CompassInputs,
  dcIdecoTotal: number,
  companyDeduction: number,
  sameYearDeduction: number,
  dcIdecoDeduction: number
): string[] {
  const compRet = inputs.companyRetirementEstimate;
  const isSameYearReceipt = inputs.companyRetirementAge === inputs.dcIdecoReceiptAge;
  const availableDeduction = isSameYearReceipt
    ? Math.max(0, sameYearDeduction - compRet)
    : dcIdecoDeduction;
  const advice: string[] = [];

  if (dcIdecoTotal === 0) {
    advice.push('現在、DC/iDeCoの残高予想が0万円に設定されています。DCやiDeCoを利用されている場合は、予想残高を入力することでより詳細なシミュレーションが可能です。');
    return advice;
  }

  if (availableDeduction > 0) {
    if (dcIdecoTotal <= availableDeduction) {
      advice.push(isSameYearReceipt
        ? `【同年に一時金で受け取る場合】DC/iDeCoの合計（${dcIdecoTotal.toLocaleString()}万円）は、同年受取の控除残額目安（${availableDeduction.toLocaleString()}万円）に収まる試算です。`
        : `【受取年を分ける場合】DC/iDeCoの合計（${dcIdecoTotal.toLocaleString()}万円）は、受取順序と期間の重なりを反映した控除額（${availableDeduction.toLocaleString()}万円）に収まる試算です。`);
    } else {
      advice.push(`【一時金と年金を分ける場合】DC/iDeCoの合計（${dcIdecoTotal.toLocaleString()}万円）は、今回使える控除額目安（${availableDeduction.toLocaleString()}万円）を上回ります。一時金を ${availableDeduction.toLocaleString()}万円、残る ${Math.round((dcIdecoTotal - availableDeduction) * 100) / 100}万円 を年金とする比較例を確認できます。`);
    }
  } else {
    advice.push(isSameYearReceipt
      ? `【同年受取の確認】会社退職金（${compRet.toLocaleString()}万円）とDC/iDeCo一時金を合算し、同年分の控除額を超える部分の2分の1を課税退職所得として概算します。`
      : `【受取順序の確認】会社退職金の控除額目安は ${companyDeduction.toLocaleString()}万円、DC/iDeCo一時金の調整後控除額は ${dcIdecoDeduction.toLocaleString()}万円 です。会社退職金を先に受ける場合は19年ルール、DC/iDeCo一時金を先に受ける場合は2026年1月1日以後の受取について10年ルールが関係する場合があります。`);
  }

  advice.push(`【年金受取の見方】DC/iDeCoを年金で受け取る場合は、公的年金などと合算して公的年金等控除を計算します。本ツールでは社会保険料を年金収入の10%とする比較用モデルで手取りを概算しています。`);
  advice.push(`【比較の軸】一時金は受取時の税額、年金は受取期間中の税金・社会保険料、併用はその両方を確認します。手取り額だけでなく、必要な時期に確保したい金額も合わせて整理します。`);

  return advice;
}

/**
 * 月数の重なりを計算するためのヘルパー
 */
function getYearMonthValue(ym: string): number {
  if (!ym) return 0;
  const [y, m] = ym.split('-').map(Number);
  if (isNaN(y) || isNaN(m)) return 0;
  return y * 12 + (m - 1);
}

function calculateAgeAtYearMonth(birthYearMonth: string, targetYearMonth: string): number {
  const [birthY, birthM] = birthYearMonth.split('-').map(Number);
  const [targetY, targetM] = targetYearMonth.split('-').map(Number);
  if ([birthY, birthM, targetY, targetM].some(Number.isNaN)) return 60;
  return targetY - birthY - (targetM < birthM ? 1 : 0);
}

/**
 * 過去の一時金受取履歴の分析・勤続期間の重複調整
 */
export function analyzePastLumpSums(
  inputs: CompassInputs, originalDeduction: number, serviceYears: number,
  targetJoinStart?: string, targetReceiptAge?: number,
  currentLumpSumKind: CurrentLumpSumKind = 'companyRetirement',
  additionalPastLumpSums: PastLumpSum[] = [], targetServiceEndYearMonth?: string
): PastLumpSumAnalysis {
  const dates = receiptDates(inputs);
  const [year, month] = inputs.birthYearMonth.split('-').map(Number);
  const target = targetReceiptAge === undefined ? dates.company
    : String(year + targetReceiptAge) + '-' + String(month).padStart(2, '0');
  const history = [...(inputs.hasPastLumpSum === 'yes' ? inputs.pastLumpSums : []), ...additionalPastLumpSums];
  return analyzeReceiptHistory([{ start: targetJoinStart || inputs.joinedYearMonth, end: targetServiceEndYearMonth || target }],
    target, currentLumpSumKind !== 'companyRetirement', history, originalDeduction);
}

/**
 * 総合シミュレーションの実行エントリー
 */
function applyPlanToHybrid(scenario: HybridScenarioResult, plan: RetirementTaxPlan, inputs: CompassInputs): HybridScenarioResult {
  const netDc = Math.max(0, scenario.lumpSumAmount - plan.dcTax);
  const netCompany = Math.max(0, inputs.companyRetirementEstimate - plan.companyTax);
  return { ...scenario,
    taxableIncome: plan.years.reduce((sum, y) => sum + y.taxableIncome, 0),
    estimatedTaxLumpSum: plan.estimatedTax, netLumpSumAmount: netDc,
    companyRetirementTax: plan.companyTax, companyRetirementNet: netCompany,
    firstYearNetTotal: netDc + scenario.netPensionAmountAnnual,
    cumulativeNetTotal: netDc + scenario.netPensionAmountAnnual * 10,
    firstYearNetWithCompanyRetirement: plan.netAmount + scenario.netPensionAmountAnnual,
    cumulativeNetWithCompanyRetirement: plan.netAmount + scenario.netPensionAmountAnnual * 10,
    memo: scenario.memo + ' 一時金の税額は登録履歴を含めて受取年ごとに計算しています。',
  };
}

export function runCompassCalculation(inputs: CompassInputs): CompassResults {
  const dcIdecoTotal = calculateDcIdecoExpectedTotal(inputs.corporateDcEstimate, inputs.idecoEstimate);
  const dates = receiptDates(inputs);
  const allCurrent = currentReceipts({ ...inputs, companyRetirementEstimate: Math.max(1, inputs.companyRetirementEstimate) }, Math.max(1, dcIdecoTotal));
  const company = allCurrent.find(r => r.current === 'company')!;
  const dc = allCurrent.find(r => r.current === 'dc')!;
  const history = inputs.hasPastLumpSum === 'yes' ? inputs.pastLumpSums : [];
  const companyOriginalDeduction = basicRetirementDeduction(Math.ceil(periodMonths(receiptPeriods(company)).size / 12));
  const dcIdecoOriginalDeduction = basicRetirementDeduction(Math.ceil(periodMonths(receiptPeriods(dc)).size / 12));
  const sameYear = dates.company.slice(0, 4) === dates.dc.slice(0, 4);
  const taxPlan = calculateRetirementTaxPlan(inputs, dcIdecoTotal);
  const companyYear = taxPlan.years.find(y => y.year === Number(dates.company.slice(0, 4)));
  const dcYear = taxPlan.years.find(y => y.year === Number(dates.dc.slice(0, 4)));
  const companyAnalysis = companyYear?.analysis || analyzeReceiptHistory(receiptPeriods(company), dates.company, false, history);
  const dcAnalysis = dcYear?.analysis || analyzeReceiptHistory(receiptPeriods(dc), dates.dc, true, history);
  const combinedPeriods = currentReceipts(inputs, dcIdecoTotal).flatMap(receiptPeriods);
  const combinedAnalysis = sameYear && (companyYear || dcYear)
    ? (companyYear || dcYear)!.analysis
    : analyzeReceiptHistory(combinedPeriods, dates.company > dates.dc ? dates.company : dates.dc, dcIdecoTotal > 0, history);
  const companyRetirementDeduction = companyAnalysis.adjustedDeduction;
  const dcIdecoAdjustedDeduction = dcAnalysis.adjustedDeduction;
  const combinedAdjustedDeduction = combinedAnalysis.adjustedDeduction;
  const status = calculateCompanyRetirementStatus(inputs.companyRetirementEstimate, companyRetirementDeduction);
  const lumpSumScenario = calculateLumpSumScenario(inputs.companyRetirementEstimate, dcIdecoTotal,
    sameYear ? combinedAdjustedDeduction : companyRetirementDeduction + dcIdecoAdjustedDeduction,
    { sameYearReceipt: sameYear, companyDeductionLimit: companyRetirementDeduction, dcIdecoDeductionLimit: dcIdecoAdjustedDeduction });
  Object.assign(lumpSumScenario, { estimatedTax: taxPlan.estimatedTax, netAmount: taxPlan.netAmount,
    taxableIncome: taxPlan.years.reduce((sum, y) => sum + y.taxableIncome, 0),
    companyTaxableIncome: sameYear ? 0 : companyYear?.taxableIncome || 0,
    dcIdecoTaxableIncome: sameYear ? 0 : dcYear?.taxableIncome || 0,
    memo: '登録した既受取分も含めて、受取年ごとに控除と税額を計算します。今回の手取りに過去の受取額は加えません。内訳は「計算の過程」で確認できます。',
  });
  const pensionPlan = calculateRetirementTaxPlan(inputs, 0);
  const pensionScenario = calculatePensionScenario(inputs.companyRetirementEstimate, dcIdecoTotal,
    pensionPlan.years[0]?.analysis.adjustedDeduction || companyOriginalDeduction, inputs.publicPensionEstimate, inputs.dcIdecoReceiptAge);
  pensionScenario.companyRetirementTax = pensionPlan.companyTax;
  pensionScenario.companyRetirementNet = Math.max(0, inputs.companyRetirementEstimate - pensionPlan.companyTax);
  pensionScenario.cumulativeNetWithCompanyRetirement = pensionScenario.companyRetirementNet + pensionScenario.totalNetPayout;
  const dcYearOtherAmount = (dcYear?.priorSameYearAmount || 0) + (sameYear ? inputs.companyRetirementEstimate : 0);
  const hybridAmount = Math.min(dcIdecoTotal, Math.max(0, dcIdecoAdjustedDeduction - dcYearOtherAmount));
  const hybridBase = calculateCustomScenario(inputs.companyRetirementEstimate, dcIdecoTotal, combinedAdjustedDeduction,
    inputs.publicPensionEstimate, inputs.dcIdecoReceiptAge, hybridAmount,
    { sameYearReceipt: sameYear, companyDeductionLimit: companyRetirementDeduction, dcIdecoDeductionLimit: dcIdecoAdjustedDeduction });
  const hybridScenario = applyPlanToHybrid(hybridBase, calculateRetirementTaxPlan(inputs, hybridAmount), inputs);
  hybridScenario.memo = '全額一時金時の調整後控除を基にした配分例です。配分後の税額はその金額で再計算しています。最適配分を保証するものではありません。';
  const summary = {
    summaryTitle: '受取年ごとの計算で手取りを比較しましょう',
    summaryText: '全額一時金では、今回の概算税額は ' + taxPlan.estimatedTax.toLocaleString() + '万円、手取りは ' + taxPlan.netAmount.toLocaleString() + '万円です。',
    keyPoints: taxPlan.years.map(y => y.year + '年分：基本控除 ' + y.analysis.originalDeduction + '万円 − 重複調整 ' + y.analysis.reductionAmount + '万円 ＝ ' + y.analysis.adjustedDeduction + '万円。今回の税額 ' + y.taxOnCurrent + '万円。'),
  };
  return { ...status, ...summary, taxPlan,
    retirementDeduction: companyRetirementDeduction, companyRetirementDeduction,
    companyOriginalDeduction: companyAnalysis.originalDeduction, companyReductionAmount: companyAnalysis.reductionAmount,
    dcIdecoDeduction: dcIdecoAdjustedDeduction, dcIdecoOriginalDeduction: dcAnalysis.originalDeduction,
    dcIdecoAdjustedDeduction, dcIdecoReductionAmount: dcAnalysis.reductionAmount,
    combinedOriginalDeduction: combinedAnalysis.originalDeduction, combinedAdjustedDeduction,
    combinedReductionAmount: combinedAnalysis.reductionAmount, combinedPastLumpSumAnalysis: combinedAnalysis,
    pastLumpSumAnalysis: companyAnalysis, dcIdecoPastLumpSumAnalysis: dcAnalysis,
    dcIdecoTotal, lumpSumScenario, pensionScenario, hybridScenario };
}

export function calculateCustomCompassScenario(inputs: CompassInputs, results: CompassResults, customLumpSumAmount: number): HybridScenarioResult {
  const amount = Math.max(0, Math.min(results.dcIdecoTotal, customLumpSumAmount));
  const dates = receiptDates(inputs);
  const base = calculateCustomScenario(inputs.companyRetirementEstimate, results.dcIdecoTotal, results.combinedAdjustedDeduction,
    inputs.publicPensionEstimate, inputs.dcIdecoReceiptAge, amount,
    { sameYearReceipt: dates.company.slice(0, 4) === dates.dc.slice(0, 4), companyDeductionLimit: results.companyRetirementDeduction, dcIdecoDeductionLimit: results.dcIdecoAdjustedDeduction });
  return applyPlanToHybrid(base, calculateRetirementTaxPlan(inputs, amount), inputs);
}

/**
 * 会社退職金受取後にDC/iDeCoを一時金で受け取る年齢を比較する。
 * 会社退職時点の比較基準残高に、候補年齢までの掛金と運用率を反映する。
 * 各候補では、同じ受取年齢で会社退職時に拠出を終える場合とも比較する。
 */
export function calculateDcTimingComparison(
  inputs: CompassInputs,
  annualReturnRate = 0,
  monthlyContribution = 0,
  comparisonBaseBalance?: number
): DcTimingComparisonResult[] {
  const selectedAge = Math.min(75, Math.max(60, inputs.dcIdecoReceiptAge || 65));
  const firstCandidateAge = Math.min(
    75,
    Math.max(60, inputs.companyRetirementAge)
  );
  const candidateAges = Array.from(new Set([
    firstCandidateAge,
    65,
    70,
    75,
    selectedAge,
  ]))
    .filter((age) => age >= firstCandidateAge && age <= 75)
    .sort((a, b) => a - b);

  const safeRate = Math.max(-99, Math.min(20, annualReturnRate));
  const safeMonthlyContribution = Math.max(0, monthlyContribution);
  const currentDcTotal = calculateDcIdecoExpectedTotal(
    inputs.corporateDcEstimate,
    inputs.idecoEstimate
  );
  const baseDcTotal = Math.max(
    0,
    comparisonBaseBalance === undefined ? currentDcTotal : comparisonBaseBalance
  );
  const corporateShare = currentDcTotal > 0
    ? inputs.corporateDcEstimate / currentDcTotal
    : 1;
  const [birthY, birthM] = (inputs.birthYearMonth || '').split('-').map(Number);
  const dcJoinStart = inputs.dcJoinedYearMonth || inputs.joinedYearMonth;
  const companyRetirementEndYearMonth = receiptDates(inputs).companyEnd;
  const baseMonth = monthValue(companyRetirementEndYearMonth);
  const birthMonth = monthValue(inputs.birthYearMonth);
  const retirementEndServiceYears = calculateServiceYearsBetween(
    dcJoinStart,
    companyRetirementEndYearMonth
  );
  const monthlyRate = safeRate === 0
    ? 0
    : Math.pow(1 + safeRate / 100, 1 / 12) - 1;
  const roundMoney = (value: number) => Math.round(value * 100) / 100;

  const buildScenarioAtAge = (
    receiptAge: number,
    continueContributions: boolean
  ): {
    scenarioInputs: CompassInputs;
    contributionEndAge: number;
    additionalContributionYears: number;
    additionalContributions: number;
    contributionNotes: string[];
    projectedTotal: number;
    serviceYears: number;
  } => {
    let contributionEndAge = continueContributions && safeMonthlyContribution > 0
      ? Math.min(receiptAge, 70)
      : inputs.companyRetirementAge;
    let additionalContributionYears = Math.max(
      0,
      contributionEndAge - inputs.companyRetirementAge
    );
    const monthsToReceipt = Math.max(
      0,
      Math.round(birthMonth + receiptAge * 12 - baseMonth)
    );
    const contributionMonths = Math.max(
      0,
      continueContributions ? Math.max(0, Math.round(birthMonth + Math.min(receiptAge, 70) * 12 - baseMonth)) : 0
    );
    let projectedTotal = baseDcTotal;
    let actualContributionTotal = 0;
    let lastContributionMonth = -1;
    const contributionNotes = new Set<string>();
    const actualContributionPeriods: { start: string; end: string }[] = [];
    let profile = { ...(inputs.dcContributionProfile || defaultDcProfile) };

    for (let month = 0; month < monthsToReceipt; month += 1) {
      projectedTotal *= 1 + monthlyRate;
      if (month < contributionMonths) {
        let contribution = safeMonthlyContribution;
        if (profile) {
          const ym = monthLabel(monthValue(companyRetirementEndYearMonth) + month);
          if (inputs.hasPastLumpSum === 'yes' && inputs.pastLumpSums.some(p => p.type === 'ideco' && p.amount > 0 && p.receiveYearMonth <= ym)) profile.alreadyReceivedIdeco = true;
          const policy = getDcContributionPolicy(ym, inputs.birthYearMonth, profile);
          contribution = allowedMonthlyContribution(safeMonthlyContribution, policy);
          if (contribution !== safeMonthlyContribution) contributionNotes.add(policy.reason + '（上限 ' + policy.limit + '万円/月）');
          if (contribution > 0) profile.hasContinuationHistory = true;
        }
        projectedTotal += contribution;
        actualContributionTotal += contribution;
        if (contribution > 0) {
          const start = monthValue(companyRetirementEndYearMonth) + month;
          actualContributionPeriods.push({ start: monthLabel(start), end: monthLabel(start + 1) });
        }
        if (contribution > 0) lastContributionMonth = month;
      }
    }

    if (profile) {
      contributionEndAge = (baseMonth - birthMonth + lastContributionMonth + 1) / 12;
      additionalContributionYears = actualContributionPeriods.length / 12;
    }
    projectedTotal = roundMoney(Math.max(0, projectedTotal));
    const contributionEndYearMonth = monthLabel(monthValue(inputs.birthYearMonth) + Math.round(contributionEndAge * 12));

    return {
      scenarioInputs: {
        ...inputs,
        dcIdecoReceiptAge: receiptAge,
        dcReceiptYearMonth: undefined,
        dcServicePeriods: compactPeriods([{ start: dcJoinStart, end: companyRetirementEndYearMonth }, ...actualContributionPeriods]),
        dcJoinedEndYearMonth: contributionEndYearMonth,
        corporateDcJoinEnd: contributionEndYearMonth,
        corporateDcEstimate: roundMoney(projectedTotal * corporateShare),
        idecoEstimate: roundMoney(projectedTotal * (1 - corporateShare)),
      },
      contributionEndAge,
      additionalContributionYears,
      additionalContributions: roundMoney(actualContributionTotal),
      contributionNotes: [...contributionNotes],
      projectedTotal,
      serviceYears: profile ? Math.ceil(periodMonths([{ start: dcJoinStart, end: companyRetirementEndYearMonth }, ...actualContributionPeriods]).size / 12) : calculateServiceYearsBetween(dcJoinStart, contributionEndYearMonth),
    };
  };

  return candidateAges.map((receiptAge) => {
    const candidateScenario = buildScenarioAtAge(receiptAge, true);
    const retirementEndScenario = buildScenarioAtAge(receiptAge, false);
    const candidateResult = runCompassCalculation(candidateScenario.scenarioInputs);
    const retirementEndResult = runCompassCalculation(retirementEndScenario.scenarioInputs);
    const yearsAfterCompanyRetirement = Math.max(0, Number(receiptDates(candidateScenario.scenarioInputs).dc.slice(0, 4)) - Number(receiptDates(inputs).company.slice(0, 4)));
    const timingRule: DcTimingComparisonResult['timingRule'] =
      candidateResult.lumpSumScenario.sameYearReceipt
        ? 'same-year'
        : yearsAfterCompanyRetirement <= 19
          ? 'within-19-years'
          : 'outside-19-years';
    const projectedDcIdecoTotal = candidateResult.dcIdecoTotal;
    const sameYear = candidateResult.lumpSumScenario.sameYearReceipt;
    const applicableDeduction = sameYear
      ? candidateResult.combinedAdjustedDeduction
      : candidateResult.dcIdecoAdjustedDeduction;
    const retirementEndApplicableDeduction = retirementEndResult.lumpSumScenario.sameYearReceipt
      ? retirementEndResult.combinedAdjustedDeduction
      : retirementEndResult.dcIdecoAdjustedDeduction;
    const configuredEndYearMonth = resolveDcJoinEndYearMonth(inputs);
    const candidateEndYearMonth = monthLabel(monthValue(inputs.birthYearMonth) + Math.round(candidateScenario.contributionEndAge * 12));
    const inputTotalMatches = Math.abs(currentDcTotal - projectedDcIdecoTotal) < 0.01;

    return {
      receiptAge,
      yearsAfterCompanyRetirement,
      contributionEndAge: candidateScenario.contributionEndAge,
      additionalContributionYears: candidateScenario.additionalContributionYears,
      additionalContributions: candidateScenario.additionalContributions,
      contributionNotes: candidateScenario.contributionNotes,
      servicePeriods: candidateScenario.scenarioInputs.dcServicePeriods,
      serviceYears: candidateScenario.serviceYears,
      serviceYearsIncrease: Math.max(
        0,
        candidateScenario.serviceYears - retirementEndServiceYears
      ),
      projectedDcIdecoTotal,
      timingRule,
      timingRuleLabel: timingRule === 'same-year'
        ? '同年分として合算'
        : timingRule === 'within-19-years'
          ? '19年ルールの確認対象'
          : '19年の確認期間外',
      deductionLabel: sameYear ? '同年分の合算控除額' : 'DC一時金の調整後控除額',
      applicableDeduction,
      deductionIncreaseFromRetirementEnd: Math.max(
        0,
        roundMoney(applicableDeduction - retirementEndApplicableDeduction)
      ),
      taxableRetirementIncome: candidateResult.lumpSumScenario.taxableIncome,
      estimatedTax: candidateResult.lumpSumScenario.estimatedTax,
      estimatedTaxWithoutContinuation: retirementEndResult.lumpSumScenario.estimatedTax,
      taxDifferenceFromRetirementEnd: roundMoney(
        candidateResult.lumpSumScenario.estimatedTax
          - retirementEndResult.lumpSumScenario.estimatedTax
      ),
      totalNetAmount: candidateResult.lumpSumScenario.netAmount,
      differenceFromRetirementEnd: roundMoney(
        candidateResult.lumpSumScenario.netAmount
          - retirementEndResult.lumpSumScenario.netAmount
      ),
      isSelected:
        receiptAge === selectedAge
        && configuredEndYearMonth === candidateEndYearMonth
        && inputTotalMatches,
    };
  });
}

/**
 * 会社退職時に掛金拠出を終える場合と、入力した加入終了年月まで続ける場合を比較する。
 * 受取を待って運用だけを続ける期間は、この比較の加入年数へ加えない。
 */
export function calculateDcContributionContinuationImpact(
  inputs: CompassInputs
): DcContributionContinuationImpact {
  const [birthY, birthM] = (inputs.birthYearMonth || '').split('-').map(Number);
  const fallbackYearMonth = resolveDcJoinEndYearMonth(inputs);
  const companyRetirementYearMonth =
    Number.isFinite(birthY) && Number.isFinite(birthM)
      ? `${birthY + inputs.companyRetirementAge}-${String(birthM).padStart(2, '0')}`
      : fallbackYearMonth;
  const contributionEndYearMonth = resolveDcJoinEndYearMonth(inputs);
  const joinStart = inputs.dcJoinedYearMonth || inputs.joinedYearMonth;

  const retirementEndInputs: CompassInputs = {
    ...inputs,
    dcServicePeriods: undefined,
    dcJoinedEndYearMonth: companyRetirementYearMonth,
    corporateDcJoinEnd: companyRetirementYearMonth,
  };
  const retirementEndResult = runCompassCalculation(retirementEndInputs);
  const currentResult = runCompassCalculation(inputs);
  const retirementEndServiceYears = calculateServiceYearsBetween(
    joinStart,
    companyRetirementYearMonth
  );
  const currentServiceYears = inputs.dcServicePeriods ? Math.ceil(periodMonths(inputs.dcServicePeriods).size / 12) : calculateServiceYearsBetween(
    joinStart,
    contributionEndYearMonth
  );

  return {
    companyRetirementYearMonth,
    contributionEndYearMonth,
    additionalServiceYears: Math.max(0, currentServiceYears - retirementEndServiceYears),
    retirementEndServiceYears,
    currentServiceYears,
    retirementEndOriginalDeduction: retirementEndResult.dcIdecoOriginalDeduction,
    currentOriginalDeduction: currentResult.dcIdecoOriginalDeduction,
    originalDeductionIncrease: Math.max(
      0,
      currentResult.dcIdecoOriginalDeduction - retirementEndResult.dcIdecoOriginalDeduction
    ),
    retirementEndAdjustedDeduction: retirementEndResult.dcIdecoAdjustedDeduction,
    currentAdjustedDeduction: currentResult.dcIdecoAdjustedDeduction,
    adjustedDeductionIncrease: Math.max(
      0,
      currentResult.dcIdecoAdjustedDeduction - retirementEndResult.dcIdecoAdjustedDeduction
    ),
  };
}
