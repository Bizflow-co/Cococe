import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { api, canDelete, canEdit, PERSONAL_METHODS, todayStr, useApp } from '../lib.js';
import { Empty, FormModal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';

const PERSONAL_CATEGORIES = [
  'Food',
  'Transport',
  'Rent',
  'Family',
  'Health',
  'Education',
  'Bills',
  'Shopping',
  'Savings',
  'Other',
];

/** Business expenses (shop running costs) or, with `personal`, the admin's own expenses (Personal workspace). */
export default function Expenses({ intent, personal = false }) {
  const { me, money, toast, shop } = useApp();
  const edit = personal || canEdit(me, 'expenses');
  const base = personal ? '/personal/expenses' : '/expenses';
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const [rows, setRows] = useState([]);
  const [modal, setModal] = useState(null);

  const categories = personal
    ? PERSONAL_CATEGORIES
    : (shop.expense_categories || 'Other')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
  const methods = personal
    ? PERSONAL_METHODS
    : (shop.payment_methods || 'Cash')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
  const fields = [
    { name: 'spent_on', label: 'Date', type: 'date', required: true, default: todayStr() },
    { name: 'category', label: 'Category', type: 'select', options: categories.map((c) => [c, c]) },
    { name: 'amount', label: 'Amount', type: 'number', min: 0.01, step: 'any', required: true },
    {
      name: 'payment_method',
      label: 'Paid with',
      type: 'select',
      options: methods.map((m) => [m, m]),
    },
    { name: 'description', label: 'Description', full: true },
  ];

  /** An older personal expense keeps the method it was saved with until another one is picked. */
  const fieldsOf = (r) =>
    personal && !methods.includes(r.payment_method)
      ? fields.map((f) =>
          f.name === 'payment_method'
            ? { ...f, options: [[r.payment_method || '', r.payment_method || 'Not set'], ...f.options] }
            : f,
        )
      : fields;

  const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const load = useCallback(
    () =>
      api(`${base}?from=${month}-01&to=${month}-${lastDay}`)
        .then(setRows)
        .catch((e) => toast(e.message)),
    [base, month, lastDay, toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  const openAdd = useCallback(
    () =>
      setModal({
        title: personal ? 'Add personal expense' : 'Add expense',
        fields,
        onSave: async (d) => {
          await api(base, { method: 'POST', body: d });
          toast('Expense added');
          load();
        },
      }),
    [load, toast],
  ); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (intent?.action === 'add' && edit) openAdd();
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = rows.reduce((t, r) => t + r.amount, 0);
  const byCat = Object.entries(
    rows.reduce((m, r) => ({ ...m, [r.category]: (m[r.category] || 0) + r.amount }), {}),
  ).sort((a, b) => b[1] - a[1]);

  return (
    <section>
      <div className="toolbar">
        <input
          type="month"
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
          style={{ width: 'auto' }}
        />
        <span className="spacer" style={{ flex: 1 }} />
        {edit && (
          <button className="primary" onClick={openAdd}>
            <Plus />
            {personal ? 'Add personal expense' : 'Add expense'}
          </button>
        )}
      </div>

      <div className="grid kpis">
        <div className="card kpi-plain">
          <div className="label">Total this month</div>
          <div className="value">{money(total)}</div>
          <div className="note">{rows.length} expense(s)</div>
        </div>
        {byCat.slice(0, 3).map(([c, v]) => (
          <div key={c} className="card kpi-plain">
            <div className="label">{c}</div>
            <div className="value">{money(v)}</div>
            <div className="note">{total ? Math.round((v / total) * 100) : 0}% of spending</div>
          </div>
        ))}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Category</th>
              <th>Description</th>
              <th>Paid with</th>
              <th className="num">Amount</th>
              <th>By</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <Empty cols={7}>No expenses this month.</Empty>}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.spent_on}</td>
                <td>{r.category}</td>
                <td style={{ whiteSpace: 'normal' }}>{r.description}</td>
                <td>{r.payment_method}</td>
                <td className="num">
                  <b>{money(r.amount)}</b>
                </td>
                <td>{r.user_name}</td>
                <td className="actions">
                  {r.payroll_id ? (
                    <span className="badge paid">Payroll</span>
                  ) : edit ? (
                    <>
                      <button
                        className="small"
                        title="Edit"
                        onClick={() =>
                          setModal({
                            title: 'Edit expense',
                            fields: fieldsOf(r),
                            initial: personal ? { ...r, payment_method: r.payment_method || '' } : r,
                            onSave: async (d) => {
                              await api(`${base}/${r.id}`, { method: 'PUT', body: d });
                              toast('Saved');
                              load();
                            },
                          })
                        }
                      >
                        <Pencil />
                      </button>
                      {canDelete(me) && (
                        <button
                          className="small danger"
                          title="Delete"
                          onClick={async () => {
                            if (!await askConfirm('Delete this expense?')) return;
                            await api(`${base}/${r.id}`, { method: 'DELETE' });
                            load();
                          }}
                        >
                          <Trash2 />
                        </button>
                      )}
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={4}>Total</td>
                <td className="num">{money(total)}</td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </section>
  );
}
