import { Fragment, useEffect, useState } from 'react';
import { api, useApp } from '../lib.js';
import { Calc, cashParts } from './calc.jsx';

const PAGE = 50;
const fmtDay = (d) =>
  new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** When the money moved. A record entered on another day says when it was entered. */
function When({ row, showDay }) {
  const enteredLater = !row.time && row.at;
  return (
    <>
      {showDay || !row.time ? fmtDay(row.day) : row.time}
      {showDay && row.time && <small>{row.time}</small>}
      {enteredLater && (
        <small>
          Entered {fmtDay(row.at.slice(0, 10))}, {row.at.slice(11, 16)}
        </small>
      )}
      {!row.time && !row.at && <small>Time not recorded</small>}
    </>
  );
}

/** Why this payment method's balance is below zero, in plain words, and what to check. */
function WhyNegative({ label, n, money, personal }) {
  const c = n.crossed;
  return (
    <div className="account-neg" role="note">
      <h3>Why is {label} negative?</h3>
      <p>
        The records show <b>{money(-n.balance)}</b> more paid out of {label} than it had. A real account
        can’t pay out money it doesn’t have, so something is probably missing or saved under the wrong
        payment method.
      </p>
      <Calc
        money={money}
        parts={[
          { label: 'Starting money', value: n.start },
          { label: 'received', value: n.in },
          { label: 'sent', value: n.out, sign: '−' },
        ]}
        total={n.balance}
      />
      {n.out > 0 && (
        <Calc money={money} parts={cashParts(n.by_kind, 'out')} total={n.out}>
          Sent:{' '}
        </Calc>
      )}
      <p>
        {c ? (
          <>
            It went below zero on{' '}
            <b>
              {fmtDay(c.day)}
              {c.time && `, ${c.time}`}
            </b>
            : “{c.label}” sent <b>{money(c.out)}</b> when the balance was {money(c.held)}
            {c.user_name ? ` (done by ${c.user_name})` : ''}.
          </>
        ) : (
          'It was already below zero at the start: the starting money is negative.'
        )}
      </p>
      <p>What to check:</p>
      <ul>
        <li>Money received through {label} that was not recorded, or was saved under another payment method.</li>
        <li>
          Money moved to {label} from another payment method that was not recorded.{' '}
          {personal ? 'Record it' : 'The admin can record it'} with the Move money button.
        </li>
        <li>Payments saved as {label} that were really paid another way.</li>
        <li>
          The starting money for {label}{' '}
          {personal ? '(Starting balances button)' : 'in Settings › Starting cash'}.
        </li>
      </ul>
    </div>
  );
}

/*
 * Dashboard › Balances by payment method: every transaction received or sent through the picked
 * payment method, with the time and who recorded it. Each day starts with its
 * opening balance. `version` changes when the dashboard reloads. The personal dashboard passes its own
 * `path`, and `onRemove` to delete money in and transfers typed there.
 */
export default function AccountTransactions({
  account,
  date,
  dayLabel,
  version,
  path = '/cashbook/account',
  onRemove,
}) {
  const personal = path !== '/cashbook/account';
  const { money } = useApp();
  const [range, setRange] = useState('day'); // day | month | all
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    setShown(PAGE);
    api(`${path}?account=${account.id}&date=${date}&range=${range}`)
      .then((r) => active && setData(r))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [path, account.id, date, range, version, retry]);

  const ranges = [
    ['day', dayLabel],
    ['month', 'This month'],
    ['all', 'All time'],
  ];
  if (dayLabel !== 'Today') {
    const month = new Date(date + 'T12:00:00').toLocaleDateString('en-GB', { month: 'long' });
    ranges[1][1] = `${month} to this day`;
    ranges[2][1] = 'All to this day';
  }

  // the first `shown` transactions, still grouped by day
  let left = shown;
  const days = (data?.days || []).flatMap((d, i) => {
    if (i > 0 && left <= 0) return [];
    const rows = d.rows.slice(0, left);
    left -= rows.length;
    return [{ ...d, rows, empty: d.rows.length === 0 }];
  });

  return (
    <div className="account-tx">
      {data?.negative && (
        <WhyNegative label={account.label} n={data.negative} money={money} personal={personal} />
      )}
      <div className="account-tx-head">
        <h3>
          {account.label} transactions{data ? ` (${data.count})` : ''}
        </h3>
        <div className="segmented" role="group" aria-label="Transactions period">
          {ranges.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={range === id}
              className={range === id ? 'on' : ''}
              onClick={() => setRange(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <div role="alert">
          {error}{' '}
          <button type="button" className="link-btn" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div role="status">Loading transactions…</div>
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{range === 'day' ? 'Time' : 'Date and time'}</th>
                  <th>Transaction</th>
                  <th>Done by</th>
                  <th className="num">Received</th>
                  <th className="num">Sent</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <Fragment key={d.day}>
                    <tr className="account-tx-opening">
                      <td className="nowrap">{fmtDay(d.day)}</td>
                      <td colSpan={4}>Opening balance</td>
                      <td className={`num ${d.opening < 0 ? 'neg' : ''}`}>{money(d.opening)}</td>
                    </tr>
                    {d.empty && (
                      <tr>
                        <td colSpan={6}>No money received or sent through {account.label} on this day.</td>
                      </tr>
                    )}
                    {d.rows.map((r, i) => (
                      <tr key={i}>
                        <td className="nowrap">
                          <When row={r} showDay={range !== 'day'} />
                        </td>
                        <td>
                          {r.label}
                          {onRemove && r.move_id && (
                            <button
                              type="button"
                              className="link-btn account-tx-remove"
                              onClick={() => onRemove(r)}
                            >
                              Delete
                            </button>
                          )}
                        </td>
                        <td>{r.user_name || 'Not recorded'}</td>
                        <td className="num cash-in">{r.in ? money(r.in) : ''}</td>
                        <td className="num cash-out">{r.out ? money(r.out) : ''}</td>
                        <td className={`num ${r.balance < 0 ? 'neg' : ''}`}>{money(r.balance)}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
              {data.count > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={3}>
                      <b>Total, including transfers</b>
                    </td>
                    <td className="num cash-in">
                      <b>{money(data.in)}</b>
                    </td>
                    <td className="num cash-out">
                      <b>{money(data.out)}</b>
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {data.count > shown && (
            <button type="button" className="small account-tx-more" onClick={() => setShown((n) => n + PAGE)}>
              Show more ({data.count - shown} left)
            </button>
          )}
        </>
      )}
    </div>
  );
}
