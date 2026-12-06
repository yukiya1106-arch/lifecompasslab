import React from 'react';
import type { RetirementTaxPlan } from '../utils/retirementTax';
import { retirementRules } from '../utils/retirementRules';

const money = (n: number) => `${n.toLocaleString('ja-JP', { maximumFractionDigits: 4 })}万円`;
export function CalculationBreakdown({ plan, title }: { plan: RetirementTaxPlan; title: string }) {
  const explanation = [title, ...plan.years.flatMap(y => [
    `${y.year}年分`, `①受取額：今回 ${money(y.currentAmount)} ＋ 同年既受取 ${money(y.priorSameYearAmount)} ＝ ${money(y.totalAmount)}`,
    `②対象期間：${y.serviceMonths}か月 → ${y.serviceYears}年（年未満切上げ）。基本控除 ${money(y.analysis.originalDeduction)}`,
    ...y.analysis.details.map(d => `・${d.name}（${d.receiveYearMonth}）：${d.reason}。計算上の期間 ${d.effectivePeriod}、重複 ${d.overlapMonths}か月`),
    `③重複調整：${y.analysis.overlapMonths || 0}か月 → ${y.analysis.overlapYears}年（年未満切捨て）`,
    `④調整後控除：${money(y.analysis.originalDeduction)} − ${money(y.analysis.reductionAmount)} ＝ ${money(y.analysis.adjustedDeduction)}`,
    `⑤課税所得：max(0, ${money(y.totalAmount)} − ${money(y.analysis.adjustedDeduction)}) × 1/2 → ${money(y.taxableIncome)}（1,000円未満切捨て）`,
    `⑥所得税等：（${money(y.taxableIncome)} × ${y.incomeTaxRate * 100}% − 速算控除 ${money(y.incomeTaxDeduction)}）× 1.021 → ${money(y.incomeTax)}（1円未満切捨て）`,
    `住民税：課税所得 × 5% を100円未満切捨てした額 × 2 ＝ ${money(y.residentTax)}。年分の税額合計 ${money(y.annualTax)}`,
    `⑦今回の税額：max(0, ${money(y.annualTax)} − 既徴収税額${y.paidTaxEstimated ? 'の推計' : ''} ${money(y.paidTax)}) ＝ ${money(y.taxOnCurrent)}`,
    ...y.warnings,
  ]), `今回の手取り：${money(plan.netAmount)}`, '年月単位の概算（開始月を含み、終了月を除く）。一般退職手当等・申告書提出ありを前提。', retirementRules.source].join('\n');
  const [copyState, setCopyState] = React.useState('説明文をコピー');
  return <section className="rounded-xl border border-blue-200 bg-white p-4 space-y-4" aria-label="計算の過程">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-blue-900">計算の過程：{title}</h3>
      <button type="button" className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800" onClick={async () => {
        try { await navigator.clipboard.writeText(explanation); setCopyState('コピーしました'); }
        catch { setCopyState('下の説明文を選択してコピーしてください'); }
      }}>{copyState}</button>
    </div>
    <p className="text-xs leading-relaxed text-slate-600">受取年ごとに計算します。過去の受取額を今回の収入に足し直すことはありません。同じ年の既受取分は税額計算に含め、既徴収税額を差し引きます。</p>
    {plan.years.map(y => <article key={y.year} className="rounded-lg border border-slate-200 p-3 text-xs space-y-3">
      <h4 className="font-bold text-blue-900">{y.year}年分</h4>
      <ol className="list-decimal pl-5 space-y-3 leading-relaxed">
        <li><strong>受取額を整理</strong><p>今回 {money(y.currentAmount)} ＋ 同年既受取 {money(y.priorSameYearAmount)} ＝ {money(y.totalAmount)}</p></li>
        <li><strong>基本の控除を計算</strong><p>重複を除いた対象期間 {y.serviceMonths}か月 → {y.serviceYears}年（1年未満は切上げ）</p>
          <p>{y.serviceYears <= 20 ? `40万円 × ${y.serviceYears}年（最低80万円）` : `800万円 ＋ 70万円 ×（${y.serviceYears}年 − 20年）`} ＝ {money(y.analysis.originalDeduction)}</p>
          <details className="mt-1"><summary className="cursor-pointer text-blue-700">使った勤続・加入期間</summary><ul className="pl-3">{y.periods.filter((p, i, a) => a.findIndex(q => q.start === p.start && q.end === p.end) === i).map((p, i) => <li key={i}>{p.start}〜{p.end}（終了月を除く）</li>)}</ul></details>
        </li>
        <li><strong>履歴ごとに調整対象を判定</strong>
          {y.analysis.details.length === 0 ? <p>登録された対象履歴はありません。</p> : <div className="mt-2 space-y-2">{y.analysis.details.map((d, i) => <div key={`${d.id}-${i}`} className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <p className="font-bold">{d.name} · {d.receiveYearMonth} · {money(d.amount || 0)}</p><p>{d.reason}</p>
            {d.adjustmentRule !== 'none' && <><p>適用ルール：{d.ruleLabel}</p>
              {d.usedAmountBasedPeriod && <p>受取額が当時の基本控除未満のため、{(d.amount || 0) <= 800 ? `${money(d.amount || 0)} ÷ 40万円` : `（${money(d.amount || 0)} − 800万円）÷ 70万円 ＋ 20年`} → {d.effectivePastYears}年（切捨て）</p>}
              <p>計算上の期間：{d.effectivePeriod}</p><p>今回の対象期間との重複：{d.overlapMonths}か月</p></>}
          </div>)}</div>}
          <p className="mt-2">重複月をまとめて二重計上を除外：{y.analysis.overlapMonths || 0}か月 → {y.analysis.overlapYears}年（1年未満は切捨て）</p>
        </li>
        <li><strong>使える控除を確定</strong><p>{money(y.analysis.originalDeduction)} − 重複分 {money(y.analysis.reductionAmount)} ＝ <strong className="text-blue-800">{money(y.analysis.adjustedDeduction)}</strong></p><p className="text-slate-500">控除の未使用額の持越しではなく、期間の重複を調整しています。</p></li>
        <li><strong>課税退職所得を計算</strong><p>max(0, {money(y.totalAmount)} − {money(y.analysis.adjustedDeduction)}) × 1/2 ＝ {money(y.taxableIncome)}（1,000円未満切捨て後）</p></li>
        <li><strong>税額と手取りを計算</strong>
          <p>所得税等：（{money(y.taxableIncome)} × {y.incomeTaxRate * 100}% − 速算控除 {money(y.incomeTaxDeduction)}）× 1.021 → {money(y.incomeTax)}（1円未満切捨て）</p>
          <p>住民税：課税所得 × 5% を100円未満切捨てした額 × 2（市町村民税・道府県民税の標準税率）＝ {money(y.residentTax)}</p>
          <p>所得税等 {money(y.incomeTax)} ＋ 住民税 {money(y.residentTax)} ＝ 年分の税額 {money(y.annualTax)}</p>
          <p>年分の税額 − 既徴収税額{y.paidTaxEstimated ? '（推計）' : ''} {money(y.paidTax)} → 今回 {money(y.taxOnCurrent)}（マイナスは0）</p>
          <p>今回の受取額 {money(y.currentAmount)} − 今回の税額 {money(y.taxOnCurrent)} ＝ {money(Math.max(0, y.currentAmount - y.taxOnCurrent))}</p>
        </li>
      </ol>
      {y.warnings.map(w => <p key={w} className="rounded bg-amber-50 p-2 text-amber-900">{w}</p>)}
    </article>)}
    <p className="text-sm font-bold text-blue-900">このプランの一時金手取り合計：{money(plan.netAmount)}</p>
    <p className="text-xs leading-relaxed text-slate-500">年月入力は開始月から終了月の直前までの経過月数で概算します。一般退職手当等・申告書提出ありを前提とし、短期退職手当・特定役員退職手当・障害退職・過去勤務の通算特例は個別確認が必要です。同年の会社分とDC分の税額表示は今回の受取額比率による配賦です。</p>
    <p className="text-xs"><a className="text-blue-700 underline" href={retirementRules.source} target="_blank" rel="noreferrer">国税庁：控除・重複調整</a> ／ <a className="text-blue-700 underline" href={retirementRules.sameYearSource} target="_blank" rel="noreferrer">国税庁：同年受取</a></p>
    <details className="text-xs"><summary className="cursor-pointer text-blue-700">説明用テキストを開く</summary><pre className="whitespace-pre-wrap break-words rounded bg-slate-50 p-3 mt-2 select-text">{explanation}</pre></details>
  </section>;
}
