import React from 'react';
import { defaultDcProfile, getDcContributionPolicy, type DcContributionProfile } from '../utils/dcPolicy';

export function DcPolicyFields({ value, onChange, birthYearMonth }: { value?: DcContributionProfile; onChange: (p: DcContributionProfile) => void; birthYearMonth: string }) {
  const p = value || defaultDcProfile;
  const policy = getDcContributionPolicy('2026-12', birthYearMonth, p);
  const field = 'mt-1 block w-full rounded border border-slate-300 bg-white p-2 text-xs';
  return <details className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 text-xs" open={p.category === 'unknown'}>
    <summary className="cursor-pointer font-bold text-blue-900">退職後のiDeCo掛金の条件（2026年12月改正対応）</summary>
    <div className="mt-3 space-y-3">
      <p>比較表では月ごとの制度・加入条件・上限に合わせて掛金を計算します。受取時点の残高を直接入力する欄は変更しません。</p>
      <label className="block">退職後の加入区分<select className={field} value={p.category} onChange={e => onChange({ ...p, category: e.target.value as DcContributionProfile['category'] })}>
        <option value="unknown">未選択（掛金はまだ反映しない）</option><option value="employee">第2号：厚生年金加入・再雇用等</option><option value="self">第1号：自営業等</option><option value="dependent">第3号：扶養配偶者</option><option value="voluntary">第4号：国民年金任意加入</option><option value="nonInsured">国民年金被保険者以外（第5号の条件を確認）</option>
      </select></label>
      <div className="grid grid-cols-2 gap-3">
        {([
          ['basicPensionStartAge', '老齢基礎年金の受給開始年齢', 60, 75, 1],
          ['employmentEndAge', '厚生年金加入を終える年齢', 20, 70, 1],
          ['employerContribution', '企業型DC事業主掛金（万円/月）', 0, 100, .1],
          ['dbEquivalent', 'DB等掛金相当額（万円/月）', 0, 100, .1],
          ['nationalPensionFund', '国民年金基金等（万円/月）', 0, 100, .1],
        ] as const).map(([key, label, min, max, step]) => <label key={key}>{label}<input className={field} type="number" min={min} max={max} step={step} value={p[key]} onChange={e => onChange({ ...p, [key]: Math.max(min, Math.min(max, Number(e.target.value) || min)) })} /></label>)}
      </div>
      {([
        ['hasCompanyPension', '企業年金に加入している'], ['matchingContribution', 'マッチング拠出をしている'],
        ['hasContinuationHistory', 'iDeCo加入・運用指図の経験、または企業年金からの移換がある'],
        ['alreadyReceivedBasicPension', '老齢基礎年金を既に受給している'], ['alreadyReceivedIdeco', 'iDeCo老齢給付金を既に受給している'],
      ] as const).map(([key, label]) => <label key={key} className="flex items-start gap-2"><input type="checkbox" checked={p[key]} onChange={e => onChange({ ...p, [key]: e.target.checked })} />{label}</label>)}
      <p className="rounded bg-white p-2">2026年12月の判定：{policy.reason}。上限 {policy.limit}万円/月。最低5,000円・1,000円単位で反映します。</p>
      <p className="text-slate-600">入力した勤務・企業年金・受給条件が続く前提です。厚生年金加入終了後、または第1・3号の60歳／第4号の65歳以後は、被保険者以外の加入条件で再判定します。企業年金の掛金は勤務終了後0として扱います。国民年金保険料免除など、入力欄のない加入制限は別途確認してください。</p>
      <a className="text-blue-700 underline" href={policy.source} target="_blank" rel="noreferrer">厚生労働省：制度改正の内容</a>
    </div>
  </details>;
}
