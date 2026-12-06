import { dcRuleSource, dcRuleVersions } from './retirementRules';
import { monthValue } from './retirementTax';

export interface DcContributionProfile {
  category: 'unknown' | 'employee' | 'self' | 'dependent' | 'voluntary' | 'nonInsured';
  employerContribution: number;
  dbEquivalent: number;
  nationalPensionFund: number;
  hasCompanyPension: boolean;
  matchingContribution: boolean;
  hasContinuationHistory: boolean;
  alreadyReceivedBasicPension: boolean;
  alreadyReceivedIdeco: boolean;
  basicPensionStartAge: number;
  employmentEndAge: number;
}
export const defaultDcProfile: DcContributionProfile = {
  category: 'unknown', employerContribution: 0, dbEquivalent: 0, nationalPensionFund: 0,
  hasCompanyPension: false, matchingContribution: false, hasContinuationHistory: true,
  alreadyReceivedBasicPension: false, alreadyReceivedIdeco: false,
  basicPensionStartAge: 65, employmentEndAge: 65,
};
export function getDcContributionPolicy(ym: string, birthYm: string, p: DcContributionProfile) {
  const version = [...dcRuleVersions].reverse().find(r => ym >= r.effectiveFrom);
  const age = (monthValue(ym) - monthValue(birthYm)) / 12;
  const result = (limit: number, reason: string) => ({ limit: Math.floor(Math.max(0, limit) * 10 + 1e-8) / 10,
    reason, effectiveFrom: version?.effectiveFrom || '', source: dcRuleSource });
  if (!version || !Number.isFinite(age)) return result(0, '2024年12月以降の年月・生年月を指定してください');
  if (p.category === 'unknown') return result(0, '退職後の加入区分を選ぶと掛金を反映します');
  if (p.alreadyReceivedBasicPension || age >= p.basicPensionStartAge) return result(0, '老齢基礎年金の受給開始後はiDeCo掛金を反映しません');
  if (p.alreadyReceivedIdeco) return result(0, 'iDeCo老齢給付金を受給済みのため拠出対象外です');
  if (p.matchingContribution) return result(0, 'マッチング拠出とiDeCoの同時拠出はできません');
  let category = p.category;
  if ((category === 'employee' && age >= p.employmentEndAge) ||
      ((category === 'self' || category === 'dependent') && age >= 60) ||
      (category === 'voluntary' && age >= 65)) category = 'nonInsured';
  if (category === 'nonInsured') {
    if (!version.expandedAge || age < 60 || age >= 70) return result(0, '国民年金被保険者以外の加入拡大は2026年12月から60歳以上70歳未満です');
    if (!p.hasContinuationHistory && ym >= '2029-12') return result(0, '経過措置終了後はiDeCo加入・運用指図・資産移換の条件確認が必要です');
    return result(version.combinedLimit, !p.hasContinuationHistory ? '第5号・2029年11月までの経過措置' : '第5号・70歳未満、老齢基礎年金等未受給');
  }
  if (age < 20 || age >= 70 || (!version.expandedAge && age >= 65)) return result(0, 'この加入区分・年月の加入年齢の範囲外です');
  if (category === 'self' || category === 'voluntary') return result(version.selfEmployedLimit - p.nationalPensionFund, '第1号・第4号：国民年金基金等と合算した枠から計算');
  if (category === 'dependent') return result(2.3, '第3号：月2.3万円（改正後も変更なし）');
  const companyPension = p.hasCompanyPension || p.employerContribution > 0 || p.dbEquivalent > 0;
  return result(companyPension ? Math.min(version.employeeWithPensionLimit, version.combinedLimit - p.employerContribution - p.dbEquivalent) : version.employeeLimit,
    companyPension ? '第2号：合算枠 − 企業型DC事業主掛金 − DB等掛金相当額' : '第2号：企業年金なし');
}

export function allowedMonthlyContribution(requested: number, policy: ReturnType<typeof getDcContributionPolicy>): number {
  const amount = Math.floor(Math.min(Math.max(0, requested), policy.limit) * 10 + 1e-8) / 10;
  return amount >= .5 ? amount : 0;
}
