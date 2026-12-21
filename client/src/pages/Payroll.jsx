import { useCallback, useEffect, useState } from 'react';
import {
  ArchiveRestore,
  Check,
  FileText,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { api, canDelete, canEdit, isAdmin, todayStr, useApp } from '../lib.js';
import { Empty, FormModal, Modal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';
import PayrollImportModal from './PayrollImportModal.jsx';
import './payroll.css';
import { POWERED_BY } from '../poweredBy.js';

const fieldsFor = (period, methods = []) => [
  { name: 'employee_name', label: 'Employee name', required: true, full: true },
  { name: 'phone', label: 'Telephone', type: 'tel' },
  { name: 'position', label: 'Position' },
  { name: 'period', label: 'Pay period', type: 'month', required: true, default: period },
  {
    name: 'payment_timing',
    label: 'Payment date / timing',
    placeholder: 'e.g. 5th of each month or after 3 months',
    full: true,
  },
  { name: 'amount', label: 'Salary amount', type: 'number', min: 0.01, step: 'any', required: true },
  {
    name: 'payment_method',
    label: 'Payment method (how they are paid)',
    type: 'select',
    options: methods.map((m) => [m, m]),
  },
];

export default function Payroll({ intent }) {
  const { me, money, toast, shop } = useApp();
  const edit = canEdit(me, 'expenses');
  const [period, setPeriod] = useState(todayStr().slice(0, 7));
  const [rows, setRows] = useState([]);
  const [mExpenses, setMExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [binOpen, setBinOpen] = useState(false);
  const [report, setReport] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  const methods = (shop.payment_methods || 'Cash')
    .split(',')
    .map((method) => method.trim())
    .filter(Boolean);
  if (!methods.length) methods.push('Cash');

  const mExpenseFields = [
    { name: 'date_timing', label: 'Date / timing', required: true, default: todayStr() },
    { name: 'description', label: 'Expense description', required: true, full: true },
    { name: 'payee', label: 'Payee' },
    { name: 'contact', label: 'Contact', type: 'tel' },
    { name: 'amount', label: 'Amount', type: 'number', min: 0.01, step: 'any', required: true },
    { name: 'reference', label: 'Reference' },
    {
      name: 'payment_method',
      label: 'Paid with (payment method)',
      type: 'select',
      options: methods.map((method) => [method, method]),
    },
  ];

  const load = useCallback(() => {
    setLoading(true);
    return api(`/payroll?period=${period}`)
      .then(async (entries) => {
        if (!edit) {
          setRows(entries);
          setMExpenses(await api(`/payroll/m-expenses?period=${period}`));
          return;
        }
        const [payrollDefaults, expenseDefaults] = await Promise.all([
          api('/payroll/defaults', { method: 'POST', body: { period } }),
          api('/payroll/m-expenses/defaults', { method: 'POST', body: { period } }),
        ]);
        const messages = [];
        if (payrollDefaults.created)
          messages.push(`Added ${payrollDefaults.created} missing pending payroll defaults`);
        if (expenseDefaults.created)
          messages.push(`Added ${expenseDefaults.created} monthly M-expense defaults`);
        if (messages.length) toast(messages.join(' · '));
        const [updatedEntries, updatedExpenses] = await Promise.all([
          api(`/payroll?period=${period}`),
          api(`/payroll/m-expenses?period=${period}`),
        ]);
        setRows(updatedEntries);
        setMExpenses(updatedExpenses);
      })
      .catch((e) => toast(e.message))
      .finally(() => setLoading(false));
  }, [period, edit, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const openAdd = useCallback(
    () =>
      setModal({
        title: 'Add payroll entry',
        fields: fieldsFor(period, methods),
        onSave: async (data) => {
          await api('/payroll', { method: 'POST', body: data });
          toast('Payroll entry added');
          load();
        },
      }),
    [period, load, toast],
  );

  const finishImport = useCallback(
    async (result) => {
      const importedPeriod = result.periods?.[0];
      if (importedPeriod && importedPeriod !== period) {
        setPeriod(importedPeriod);
        return;
      }
      await load();
    },
    [period, load],
  );

  useEffect(() => {
    if (intent?.action === 'add' && edit) openAdd();
  }, [intent, edit, openAdd]);

  const openPayment = (row) =>
    setModal({
      title: `Pay ${row.employee_name}`,
      intro: 'Pay all of it, or only part: the rest stays as a new pending entry to pay later.',
      fields: [
        { name: 'paid_on', label: 'Payment date', type: 'date', default: todayStr(), required: true },
        {
          name: 'amount',
          label: `Amount paid now (of ${money(row.amount)})`,
          type: 'number',
          min: 0.01,
          step: 'any',
          default: row.amount,
          required: true,
        },
        {
          name: 'payment_method',
          label: 'Paid with',
          type: 'select',
          options: methods.map((method) => [method, method]),
          default: row.payment_method || methods[0],
        },
        { name: 'reference', label: 'Receipt / approval reference', full: true },
      ],
      onSave: async (data) => {
        const r = await api(`/payroll/${row.id}/pay`, { method: 'POST', body: data });
        toast(
          r.rest
            ? `Part paid and added to expenses · ${money(r.rest)} left to pay`
            : 'Payroll paid and added to expenses',
        );
        load();
      },
    });

  const openMExpenseForm = (row = null) =>
    setModal({
      title: row ? 'Edit M-expense' : 'Add M-expense',
      fields: mExpenseFields,
      initial: row || {},
      onSave: async (data) => {
        await api(row ? `/payroll/m-expenses/${row.id}` : '/payroll/m-expenses', {
          method: row ? 'PUT' : 'POST',
          body: { ...data, period },
        });
        toast(row ? 'M-expense saved' : 'M-expense added as pending');
        await load();
      },
    });

  const openMExpensePayment = (row) =>
    setModal({
      title: `Pay M-expense: ${row.description}`,
      intro: 'Pay all of it, or only part: the rest stays as a new pending entry to pay later.',
      fields: [
        { name: 'paid_on', label: 'Payment date', type: 'date', default: todayStr(), required: true },
        {
          name: 'amount',
          label: `Amount paid now (of ${money(row.amount)})`,
          type: 'number',
          min: 0.01,
          step: 'any',
          default: row.amount,
          required: true,
        },
        {
          name: 'payment_method',
          label: 'Paid with (payment method)',
          type: 'select',
          options: methods.map((method) => [method, method]),
          default: row.payment_method || methods[0],
        },
      ],
      onSave: async (data) => {
        const r = await api(`/payroll/m-expenses/${row.id}/pay`, { method: 'POST', body: data });
        toast(
          r.rest
            ? `Part paid and added to expenses · ${money(r.rest)} left to pay`
            : 'M-expense paid and added to expenses',
        );
        await load();
      },
    });

  const openReport = async () => {
    setReportLoading(true);
    try {
      const [year, month] = period.split('-').map(Number);
      const from = `${period}-01`;
      const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
      const [payroll, expenses, mExpenses] = await Promise.all([
        api(`/payroll?period=${period}`),
        api(`/expenses?from=${from}&to=${to}`),
        api(`/payroll/m-expenses?period=${period}`),
      ]);
      setReport({ payroll, expenses, mExpenses });
    } catch (e) {
      toast(e.message);
    } finally {
      setReportLoading(false);
    }
  };

  const printReport = () => {
    const oldTitle = document.title;
    document.title = `Payroll and Expense Report ${period}`;
    window.print();
    window.setTimeout(() => {
      document.title = oldTitle;
    }, 500);
  };

  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const paid = rows.reduce(
    (sum, row) => sum + (row.status === 'paid' ? Number(row.amount) : 0),
    0,
  );
  const pending = total - paid;

  if (report || reportLoading) {
    const payroll = report?.payroll || [];
    const expenses = report?.expenses || [];
    const mExpenses = report?.mExpenses || [];
    const payrollTotal = payroll.reduce((sum, row) => sum + Number(row.amount), 0);
    const pendingPayroll = payroll.reduce(
      (sum, row) => sum + (row.status === 'pending' ? Number(row.amount) : 0),
      0,
    );
    const pendingMExpenses = mExpenses.reduce(
      (sum, row) => sum + (row.status === 'pending' ? Number(row.amount) : 0),
      0,
    );
    const expenseTotal = expenses.reduce((sum, row) => sum + Number(row.amount), 0);
    const periodLabel = new Intl.DateTimeFormat('en', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${period}-01T00:00:00Z`));

    return (
      <section className="payroll-report">
        <div className="payroll-report-actions no-print">
          <button onClick={() => setReport(null)}>Back to payroll</button>
          <span className="spacer" />
          <button className="primary" onClick={printReport} disabled={!report}>
            <Printer />
            Print / Save as PDF
          </button>
        </div>
        {reportLoading ? (
          <p className="hint">Preparing report…</p>
        ) : (
          <>
            <header className="payroll-report-header">
              {shop.shop_logo && <img src={shop.shop_logo} alt="" />}
              <div>
                <h1>{shop.shop_name || 'MAX COMPUTER LTD'}</h1>
                {(shop.shop_address || shop.shop_phone || shop.shop_email) && (
                  <p className="payroll-report-contact">
                    {[shop.shop_address, shop.shop_phone, shop.shop_email].filter(Boolean).join(' · ')}
                  </p>
                )}
                <p>Payroll and Expense Report</p>
              </div>
            </header>
            <div className="payroll-report-period">
              <span>Reporting period: {periodLabel}</span>
              <span>Currency: {shop.currency || 'Rwandan francs (RWF)'}</span>
            </div>

            <h2>Payroll</h2>
            <div className="payroll-report-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Employee name</th>
                    <th>Telephone</th>
                    <th>Position</th>
                    <th>Payment date / timing</th>
                    <th className="num">Salary</th>
                    <th>Status / reference</th>
                    <th>Signature</th>
                  </tr>
                </thead>
                <tbody>
                  {payroll.map((row, index) => (
                    <tr key={row.id}>
                      <td>{index + 1}</td>
                      <td>{row.employee_name}</td>
                      <td>{row.phone || '—'}</td>
                      <td>{row.position || '—'}</td>
                      <td>
                        {row.status === 'paid' ? row.paid_on : row.payment_timing || 'Not provided'}
                      </td>
                      <td className="num">{money(row.amount)}</td>
                      <td>
                        {row.status === 'paid'
                          ? ['Paid', row.payment_method, row.reference].filter(Boolean).join(' · ')
                          : ['Pending', row.payment_method].filter(Boolean).join(' · ')}
                      </td>
                      <td></td>
                    </tr>
                  ))}
                  {!payroll.length && (
                    <tr>
                      <td colSpan={8}>No payroll entries for this month.</td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}>Payroll total</td>
                    <td className="num">{money(payrollTotal)}</td>
                    <td></td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <h2>M-expenses</h2>
            <div className="payroll-report-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Date / timing</th>
                    <th>Exp Description</th>
                    <th>Payee</th>
                    <th>Contact</th>
                    <th className="num">Amount</th>
                    <th>Reference</th>
                    <th>Status</th>
                    <th>Paid with (payment method)</th>
                  </tr>
                </thead>
                <tbody>
                  {mExpenses.map((row, index) => (
                    <tr key={row.id}>
                      <td>{index + 1}</td>
                      <td>{row.date_timing}</td>
                      <td>{row.description}</td>
                      <td>{row.payee || '—'}</td>
                      <td>{row.contact || '—'}</td>
                      <td className="num">{money(row.amount)}</td>
                      <td>{row.reference || '—'}</td>
                      <td>{row.status === 'paid' ? 'Paid' : 'Pending'}</td>
                      <td>{row.status === 'paid' ? row.payment_method : '—'}</td>
                    </tr>
                  ))}
                  {!mExpenses.length && (
                    <tr>
                      <td colSpan={9}>No M-expenses for this month.</td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}>Pending M-expenses · not yet in the expense ledger</td>
                    <td className="num">{money(pendingMExpenses)}</td>
                    <td colSpan={3}></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <h2>Expenses</h2>
            <div className="payroll-report-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Description</th>
                    <th>Payment method</th>
                    <th className="num">Amount</th>
                    <th>Receipt / approval reference</th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((row, index) => (
                    <tr key={row.id}>
                      <td>{index + 1}</td>
                      <td>{row.spent_on}</td>
                      <td>{row.category || '—'}</td>
                      <td>
                        {row.description || '—'}
                        {row.payroll_id ? ' · Payroll' : ''}
                      </td>
                      <td>{row.payment_method || '—'}</td>
                      <td className="num">{money(row.amount)}</td>
                      <td></td>
                    </tr>
                  ))}
                  {!expenses.length && (
                    <tr>
                      <td colSpan={7}>No expenses recorded for this month.</td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}>Expenses total · includes paid payroll</td>
                    <td className="num">{money(expenseTotal)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="payroll-report-total">
              <span>Total including pending payroll and M-expenses</span>
              <b>{money(expenseTotal + pendingPayroll + pendingMExpenses)}</b>
            </div>
            <p className="payroll-report-note">
              Paid payroll and M-expenses are recorded in business expenses on their payment date.
              Pending payroll and M-expenses are included above but are not in the expense ledger
              until paid.
            </p>
            <footer className="payroll-report-signoff">
              <span>Prepared by: ____________________</span>
              <span>Reviewed / approved by: ____________________</span>
            </footer>
            <div className="powered-by">{POWERED_BY}</div>
          </>
        )}
      </section>
    );
  }

  return (
    <section>
      <div className="toolbar">
        <input
          type="month"
          aria-label="Pay period"
          value={period}
          onChange={(e) => e.target.value && setPeriod(e.target.value)}
          style={{ width: 'auto' }}
        />
        <span className="spacer" style={{ flex: 1 }} />
        {edit && (
          <button onClick={() => setBinOpen(true)}>
            <ArchiveRestore />
            Recently deleted
          </button>
        )}
        {edit && (
          <button onClick={() => setImportOpen(true)}>
            <Upload />
            Import
          </button>
        )}
        {isAdmin(me) && (
          <button onClick={openReport} disabled={loading}>
            <FileText />
            Report
          </button>
        )}
        {edit && (
          <button onClick={() => openMExpenseForm()}>
            <Plus />
            Add M-expense
          </button>
        )}
        {edit && (
          <button className="primary" onClick={openAdd}>
            <Plus />
            Add payroll
          </button>
        )}
      </div>

      <div className="grid kpis">
        <div className="card kpi-plain">
          <div className="label">Payroll total</div>
          <div className="value">{money(total)}</div>
          <div className="note">{rows.length} employee payment(s)</div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Paid · recorded as expense</div>
          <div className="value">{money(paid)}</div>
          <div className="note">For this pay period</div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Awaiting payment</div>
          <div className="value">{money(pending)}</div>
          <div className="note">Not included in expenses</div>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Telephone</th>
              <th>Position</th>
              <th>Payment date / timing</th>
              <th className="num">Salary</th>
              <th>Status</th>
              <th>Paid with / reference</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <Empty cols={8}>Loading payroll…</Empty>
            ) : rows.length === 0 ? (
              <Empty cols={8}>No payroll entries for this period.</Empty>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.employee_name}</td>
                  <td>{row.phone || '—'}</td>
                  <td>{row.position || '—'}</td>
                  <td>{row.status === 'paid' ? row.paid_on : row.payment_timing || '—'}</td>
                  <td className="num">
                    <b>{money(row.amount)}</b>
                  </td>
                  <td>
                    <span className={`badge ${row.status}`}>
                      {row.status === 'paid' ? 'Paid' : 'Pending'}
                    </span>
                  </td>
                  <td>
                    {row.status === 'paid'
                      ? [row.payment_method, row.reference].filter(Boolean).join(' · ') || '—'
                      : row.payment_method
                        ? `${row.payment_method} (to pay)`
                        : '—'}
                  </td>
                  <td className="actions">
                    {edit && (
                      <>
                        <button
                          className="small"
                          title="Edit payroll entry"
                          aria-label={`Edit payroll entry for ${row.employee_name}`}
                          onClick={() =>
                            setModal({
                              title: 'Edit payroll entry',
                              fields: fieldsFor(period, methods),
                              initial: row,
                              onSave: async (data) => {
                                await api(`/payroll/${row.id}`, { method: 'PUT', body: data });
                                toast('Payroll entry saved');
                                load();
                              },
                            })
                          }
                        >
                          <Pencil />
                        </button>
                        {row.status === 'pending' ? (
                          <>
                            <button
                              className="small"
                              title="Mark paid"
                              aria-label={`Mark ${row.employee_name} paid`}
                              onClick={() => openPayment(row)}
                            >
                              <Check />
                            </button>
                            {canDelete(me) && (
                              <button
                                className="small danger"
                                title="Delete payroll entry"
                                aria-label={`Delete payroll entry for ${row.employee_name}`}
                                onClick={async () => {
                                  if (!await askConfirm('Delete this payroll entry?')) return;
                                  try {
                                    await api(`/payroll/${row.id}`, { method: 'DELETE' });
                                    load();
                                  } catch (e) {
                                    toast(e.message);
                                  }
                                }}
                              >
                                <Trash2 />
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            className="small"
                            title="Mark unpaid and remove linked expense"
                            aria-label={`Mark ${row.employee_name} unpaid`}
                            onClick={async () => {
                              if (
                                !await askConfirm(
                                  'Mark this payroll unpaid? Its linked expense will be removed.',
                                )
                              )
                                return;
                              try {
                                await api(`/payroll/${row.id}/unpay`, { method: 'POST' });
                                load();
                              } catch (e) {
                                toast(e.message);
                              }
                            }}
                          >
                            <Undo2 />
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
          {!loading && rows.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={4}>Total</td>
                <td className="num">{money(total)}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <section className="payroll-m-expenses">
        <h2>M-expenses</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>No.</th>
                <th>Date / timing</th>
                <th>Exp Description</th>
                <th>Payee</th>
                <th>Contact</th>
                <th className="num">Amount</th>
                <th>Reference</th>
                <th>Status</th>
                <th>Paid with (payment method)</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <Empty cols={10}>Loading M-expenses…</Empty>
              ) : mExpenses.length === 0 ? (
                <Empty cols={10}>No M-expenses for this period.</Empty>
              ) : (
                mExpenses.map((row, index) => (
                  <tr key={row.id}>
                    <td>{index + 1}</td>
                    <td>{row.date_timing}</td>
                    <td>{row.description}</td>
                    <td>{row.payee || '—'}</td>
                    <td>{row.contact || '—'}</td>
                    <td className="num">
                      <b>{money(row.amount)}</b>
                    </td>
                    <td>{row.reference || '—'}</td>
                    <td>
                      <span className={`badge ${row.status}`}>
                        {row.status === 'paid' ? 'Paid' : 'Pending'}
                      </span>
                    </td>
                    <td>{row.status === 'paid' ? row.payment_method : '—'}</td>
                    <td className="actions">
                      {edit && (
                        <>
                          <button
                            className="small"
                            title="Edit M-expense"
                            aria-label={`Edit M-expense: ${row.description}`}
                            onClick={() => openMExpenseForm(row)}
                          >
                            <Pencil />
                          </button>
                          {row.status === 'pending' && (
                            <button
                              className="small"
                              title="Mark paid"
                              aria-label={`Mark M-expense paid: ${row.description}`}
                              onClick={() => openMExpensePayment(row)}
                            >
                              <Check />
                            </button>
                          )}
                          {canDelete(me) && (
                            <button
                              className="small danger"
                              title="Delete M-expense"
                              aria-label={`Delete M-expense: ${row.description}`}
                              onClick={async () => {
                                const message =
                                  row.status === 'paid'
                                    ? 'Delete this M-expense and its linked business expense?'
                                    : 'Delete this M-expense?';
                                if (!await askConfirm(message)) return;
                                try {
                                  await api(`/payroll/m-expenses/${row.id}`, { method: 'DELETE' });
                                  await load();
                                } catch (e) {
                                  toast(e.message);
                                }
                              }}
                            >
                              <Trash2 />
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {!loading && mExpenses.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={5}>M-expenses total</td>
                  <td className="num">
                    {money(mExpenses.reduce((sum, row) => sum + Number(row.amount), 0))}
                  </td>
                  <td colSpan={4}></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      {binOpen && (
        <DeletedBin
          onClose={() => setBinOpen(false)}
          onRestored={(p) => (p && p !== period ? setPeriod(p) : load())}
        />
      )}
      {importOpen && (
        <PayrollImportModal
          onClose={() => setImportOpen(false)}
          onDone={finishImport}
        />
      )}
    </section>
  );
}

/** Deleted salaries and M-expenses: nothing is lost, each can be put back in its month. */
function DeletedBin({ onClose, onRestored }) {
  const { money, toast } = useApp();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = useCallback(
    () =>
      api('/payroll/deleted')
        .then(setData)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function restore(path, label, force = false) {
    setBusy(path);
    try {
      const r = await api(`/payroll/${path}/restore`, { method: 'POST', body: { force } });
      toast(`${label} restored to ${r.period}`);
      await load();
      onRestored(r.period);
    } catch (e) {
      if (
        /already has/.test(e.message) &&
        (await askConfirm(`${e.message} Restore it anyway (it will be there twice)?`))
      )
        return restore(path, label, true);
      if (!/already has/.test(e.message)) toast(e.message);
    } finally {
      setBusy(null);
    }
  }

  const salaries = data?.payroll || [];
  const bills = data?.m_expenses || [];
  return (
    <Modal title="Recently deleted · Payroll" onClose={onClose} wide>
      <p className="hint" style={{ marginTop: 0 }}>
        Deleted salaries and M-expenses stay here. Restore puts one back in its month as pending.
      </p>
      {!data ? (
        <p className="hint">Loading…</p>
      ) : (
        <>
          <h3 className="form-section">Salaries</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Month</th>
                  <th className="num">Amount</th>
                  <th>Deleted</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {salaries.length === 0 && <Empty cols={5}>No deleted salaries.</Empty>}
                {salaries.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.employee_name}</b>
                      <span className="sub">
                        {[r.position, r.phone, r.payment_timing].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td>{r.period}</td>
                    <td className="num">{money(r.amount)}</td>
                    <td>
                      {r.deleted_at || '—'}
                      {r.deleted_by && <span className="sub">by {r.deleted_by}</span>}
                    </td>
                    <td className="num">
                      <button
                        className="small primary"
                        disabled={busy === String(r.id)}
                        onClick={() => restore(String(r.id), r.employee_name)}
                      >
                        <Undo2 />
                        Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="form-section">M-expenses</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Expense</th>
                  <th>Month</th>
                  <th className="num">Amount</th>
                  <th>Deleted</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {bills.length === 0 && <Empty cols={5}>No deleted M-expenses.</Empty>}
                {bills.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.description}</b>
                      <span className="sub">
                        {[r.payee, r.contact, r.date_timing].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td>{r.period}</td>
                    <td className="num">{money(r.amount)}</td>
                    <td>
                      {r.deleted_at || r.updated_at || '—'}
                      {r.deleted_by && <span className="sub">by {r.deleted_by}</span>}
                    </td>
                    <td className="num">
                      <button
                        className="small primary"
                        disabled={busy === `m-expenses/${r.id}`}
                        onClick={() => restore(`m-expenses/${r.id}`, r.description)}
                      >
                        <Undo2 />
                        Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="row end" style={{ marginTop: 12 }}>
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
