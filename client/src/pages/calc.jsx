/*
 * "How it's calculated" line for the dashboard cards: Calc shows a sum such as
 *   Opening 500,000 + In 100,000 − Out 20,000 = 580,000
 * parts: [{ label, value, sign: '+' | '−' | '×' }] (the first part has no sign).
 */
export function Calc({ parts, total, money, children }) {
  const shown = (parts || []).filter(Boolean);
  return (
    <div className="calc" title="How it is calculated">
      {children}
      {shown.map((p, i) => (
        <span key={i}>
          {i > 0 || p.sign === '−' ? ` ${p.sign || '+'} ` : ''}
          {p.label} <b>{typeof p.value === 'number' ? money(p.value) : p.value}</b>
        </span>
      ))}
      {total !== undefined && (
        <>
          {' = '}
          <b className="eq">{typeof total === 'number' ? money(total) : total}</b>
        </>
      )}
    </div>
  );
}

const IN = [
  ['sale', 'Sales'],
  ['credit_payment', 'Credit payments'],
  ['deposit', 'Order deposits'],
  ['loan_received', 'Money borrowed'],
  ['owner_in', 'Owner adds'],
  ['transfer', 'Moved from other accounts'],
  ['income', 'Income'], // personal workspace
];
const OUT = [
  ['expense', 'Expenses'],
  ['purchase', 'Stock bought'],
  ['loan_payment', 'Loans repaid'],
  ['credit_given', 'Money lent'],
  ['deposit_refund', 'Order refunds'],
  ['owner_out', 'Owner takes'],
  ['transfer', 'Moved to other accounts'],
];

/** The parts of the day's money in (side 'in') or out ('out'), from the cash book's by_kind. */
export function cashParts(byKind, side) {
  const list = side === 'in' ? IN : OUT;
  const parts = list
    .map(([k, label]) => ({ label, value: byKind?.[k]?.[side] || 0 }))
    .filter((p) => p.value);
  return parts.length ? parts : [{ label: side === 'in' ? 'Nothing came in' : 'Nothing went out', value: '' }];
}
