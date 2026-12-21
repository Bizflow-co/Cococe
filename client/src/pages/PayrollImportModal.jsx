import { useState } from 'react';
import { Check, FileSpreadsheet, FileText, Upload } from 'lucide-react';
import { api, useApp } from '../lib.js';
import { Modal } from '../components/ui.jsx';
import { readPayrollImportFile } from '../payrollImport.js';

export default function PayrollImportModal({ onClose, onDone }) {
  const { shop } = useApp();
  const methods = (shop?.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  // a method written in the file ("momo", "BANK") becomes the shop's own spelling
  const matchMethod = (value) => {
    const v = String(value || '').trim();
    if (!v) return '';
    const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
    return methods.find((m) => norm(m) === norm(v)) || v;
  };
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]);
  const [plan, setPlan] = useState(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const checkDuplicates = async (input = rows) => {
    setBusy(true);
    setError('');
    try {
      const response = await api('/payroll/import', {
        method: 'POST',
        body: { rows: input, preview: true },
      });
      setPlan(response.rows);
      setProgress('');
    } catch (e) {
      setPlan(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (file) => {
    if (!file) return;
    setFileName(file.name);
    setRows([]);
    setPlan(null);
    setResult(null);
    setError('');
    setProgress('Reading file…');
    setBusy(true);
    try {
      const parsed = (await readPayrollImportFile(file, setProgress)).map((row) => ({
        ...row,
        payment_method: matchMethod(row.payment_method),
      }));
      setRows(parsed);
      const response = await api('/payroll/import', {
        method: 'POST',
        body: { rows: parsed, preview: true },
      });
      setPlan(response.rows);
      setProgress('');
    } catch (e) {
      setError(e.message || 'Could not read this file.');
      setProgress('');
    } finally {
      setBusy(false);
    }
  };

  const updateRow = (index, key, value) => {
    setRows((current) =>
      current.map((row, i) => (i === index ? { ...row, [key]: value } : row)),
    );
    setPlan(null);
  };

  const runImport = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await api('/payroll/import', {
        method: 'POST',
        body: { rows },
      });
      setResult(response);
      await onDone(response);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Modal title="Payroll import complete" onClose={onClose}>
        <p>
          <b>{result.added}</b> pending payroll entr{result.added === 1 ? 'y' : 'ies'} added.
        </p>
        {result.skipped.length > 0 && (
          <p className="hint">
            {result.skipped.length} duplicate entr{result.skipped.length === 1 ? 'y was' : 'ies were'}{' '}
            skipped.
          </p>
        )}
        {result.periods.length > 0 && (
          <p className="hint">Imported pay period(s): {result.periods.join(', ')}</p>
        )}
        <div className="row end">
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Modal>
    );
  }

  const canImport =
    plan?.some((row) => !row.skip) &&
    rows.every(
      (row) =>
        String(row.employee_name || '').trim() &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(String(row.period)) &&
        Number(row.amount) > 0,
    );

  return (
    <Modal wide title="Import payroll" onClose={onClose}>
      <p className="hint payroll-import-intro">
        Import employee, salary, and pay-period details from a PDF, CSV, or Excel (.xlsx) file.
        Scanned PDFs are read on this device; the first scan needs an internet connection to
        download the text-recognition data. Review and correct the rows before importing.
      </p>
      <label className="payroll-import-file">
        <span>
          <Upload size={16} /> Choose PDF, CSV, or Excel file
        </span>
        <input
          type="file"
          accept=".pdf,.csv,.xlsx,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            pickFile(file);
          }}
        />
      </label>
      {fileName && (
        <div className="payroll-import-file-name">
          {fileName.toLowerCase().endsWith('.pdf') ? (
            <FileText size={15} />
          ) : (
            <FileSpreadsheet size={15} />
          )}
          <span>{fileName}</span>
          {rows.length > 0 && <b>{rows.length} row(s)</b>}
        </div>
      )}
      {progress && <p className="hint" role="status">{progress}</p>}
      {rows.length > 0 && (
        <>
          <p className="hint payroll-import-pending">
            <Check size={14} />
            Imported entries start as Pending. Mark them paid in Payroll to create expense records.
          </p>
          <div className="row" style={{ gap: 8, alignItems: 'center', margin: '6px 0' }}>
            <span className="hint" style={{ margin: 0 }}>
              Payment method for all rows:
            </span>
            <select
              aria-label="Payment method for all rows"
              value=""
              style={{ width: 'auto' }}
              onChange={(event) =>
                event.target.value &&
                setRows((current) =>
                  current.map((row) => ({ ...row, payment_method: event.target.value })),
                )
              }
            >
              <option value="">Choose…</option>
              {methods.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <span className="hint" style={{ margin: 0 }}>
              Left empty: the method the employee had last time.
            </span>
          </div>
          <div className="table-wrap payroll-import-table">
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Telephone</th>
                  <th>Position</th>
                  <th>Pay period</th>
                  <th className="num">Salary</th>
                  <th>Payment method</th>
                  <th>Import status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const status = plan?.[index];
                  return (
                    <tr
                      key={`${row.employee_name}-${index}`}
                      className={status?.skip ? 'is-duplicate' : ''}
                    >
                      <td>
                        <input
                          aria-label={`Employee name, row ${index + 1}`}
                          value={row.employee_name}
                          onChange={(event) => updateRow(index, 'employee_name', event.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Telephone, row ${index + 1}`}
                          value={row.phone || ''}
                          onChange={(event) => updateRow(index, 'phone', event.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Position, row ${index + 1}`}
                          value={row.position || ''}
                          onChange={(event) => updateRow(index, 'position', event.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          type="month"
                          aria-label={`Pay period, row ${index + 1}`}
                          value={row.period}
                          onChange={(event) => updateRow(index, 'period', event.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          aria-label={`Salary, row ${index + 1}`}
                          value={row.amount}
                          onChange={(event) => updateRow(index, 'amount', event.target.value)}
                        />
                      </td>
                      <td>
                        <select
                          aria-label={`Payment method, row ${index + 1}`}
                          value={row.payment_method || ''}
                          onChange={(event) =>
                            setRows((current) =>
                              current.map((r, i) =>
                                i === index ? { ...r, payment_method: event.target.value } : r,
                              ),
                            )
                          }
                        >
                          <option value="">—</option>
                          {row.payment_method && !methods.includes(row.payment_method) && (
                            <option value={row.payment_method}>{row.payment_method}</option>
                          )}
                          {methods.map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {status ? (
                          status.skip ? (
                            <span className="badge disabled">{status.reason}</span>
                          ) : (
                            <span className="badge ok">Pending</span>
                          )
                        ) : (
                          <span className="hint">Check needed</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!plan && !busy && (
            <button type="button" onClick={() => checkDuplicates()}>
              Check duplicates
            </button>
          )}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row end payroll-import-actions">
        <button type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !canImport}
          onClick={runImport}
        >
          {busy ? 'Please wait…' : `Import ${plan?.filter((row) => !row.skip).length || 0} rows`}
        </button>
      </div>
      {plan?.every((row) => row.skip) && (
        <p className="hint payroll-import-empty">All these payroll entries already exist.</p>
      )}
    </Modal>
  );
}
