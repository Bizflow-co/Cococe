import { db, getDebt, today, logActivity, getSetting, setSetting, transaction } from './db.js';
import { perm } from './auth.js';
import { wrap, num, required, opt, round2 } from './util.js';


export const DEFAULT_INSTALLMENT_TERMS = [
  'Retention of Title: The Buyer takes possession of the equipment upon execution of this agreement. However, full legal ownership remains with the Seller until the entire agreed purchase price is paid in full.',
  'Restriction on Transfer: The Buyer shall not sell, pledge, pawn, or transfer possession of this equipment to any third party before full settlement of the total price.',
  'Warranty Coverage: The equipment includes the technical warranty stated above. Warranty excludes user-induced physical damage, liquid spills, cracked screens, or electrical power surge defects.',
  'Default & Repossession: Failure to make any installment by its due date entitles the Seller to immediately repossess the equipment and take appropriate legal steps to collect outstanding balances and default penalties.',
].join('\n');

const ID_TYPES = ['national_id', 'passport'];
const MAX_IMAGE = 1_200_000; // characters of a data: URL (~900 KB picture)

function image(v, label) {
  if (!v) return null;
  const s = String(v);
  if (!s.startsWith('data:image/') || s.length > MAX_IMAGE)
    throw new Error(`The ${label} is too large or not an image`);
  return s;
}

function cleanEquipment(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .slice(0, 20)
    .map((r) => ({
      description: opt(r.description)?.slice(0, 80) ?? '',
      make_model: opt(r.make_model)?.slice(0, 120) ?? '',
      generation: opt(r.generation)?.slice(0, 80) ?? '',
      serial: opt(r.serial)?.slice(0, 120) ?? '',
      condition: opt(r.condition)?.slice(0, 80) ?? '',
    }))
    .filter((r) => r.description || r.make_model);
}

/** Installments after the deposit: [{ label, due_date, amount, remark }], checked and in date order. */
function cleanSchedule(rows) {
  if (!Array.isArray(rows) || !rows.length)
    throw new Error('Add at least one installment to the payment schedule');
  const out = rows.map((r, i) => ({
    label: opt(r.label)?.slice(0, 60) || null,
    due_date: required(r.due_date, `Due date of installment ${i + 1}`),
    amount: round2(num(r.amount, `Amount of installment ${i + 1}`, { min: 0.01 })),
    remark: opt(r.remark)?.slice(0, 120) ?? null,
  }));
  if (out.some((r) => !/^\d{4}-\d{2}-\d{2}$/.test(r.due_date)))
    throw new Error('Installment due dates must be valid dates');
  out.sort((a, b) => a.due_date.localeCompare(b.due_date));
  // Unnamed rows: "First Installment", "Second Installment", … and the last one is the final.
  const ORD = [
    'First',
    'Second',
    'Third',
    'Fourth',
    'Fifth',
    'Sixth',
    'Seventh',
    'Eighth',
    'Ninth',
    'Tenth',
    'Eleventh',
    'Twelfth',
  ];
  out.forEach((r, i) => {
    if (r.label) return;
    const name = `${ORD[i] || `#${i + 1}`} Installment`;
    r.label =
      i === out.length - 1 && out.length > 1
        ? `${ORD[i] || `#${i + 1}`} / Final Installment`
        : name;
  });
  return out;
}

/** Contract fields from the form (everything except products, money and schedule). */
function contractFields(b) {
  const idType = ID_TYPES.includes(b.id_type) ? b.id_type : 'national_id';
  return {
    buyer_name: required(b.buyer_name, 'Buyer full names').slice(0, 120),
    buyer_phone: opt(b.buyer_phone)?.slice(0, 40) ?? null,
    buyer_email: opt(b.buyer_email)?.slice(0, 120) ?? null,
    buyer_address: opt(b.buyer_address)?.slice(0, 200) ?? null,
    id_type: idType,
    id_number: required(
      b.id_number,
      idType === 'passport' ? 'Passport number' : 'National ID number',
    ).slice(0, 60),
    date_of_birth: opt(b.date_of_birth),
    sex: ['F', 'M'].includes(b.sex) ? b.sex : null,
    nationality: opt(b.nationality)?.slice(0, 60) ?? null,
    place_of_issue: opt(b.place_of_issue)?.slice(0, 120) ?? null,
    id_image: image(b.id_image, 'ID / passport picture'),
    id_image_back: image(b.id_image_back, 'back of the ID picture'),
    seller_rep: opt(b.seller_rep)?.slice(0, 120) ?? null,
    seller_title: opt(b.seller_title)?.slice(0, 80) ?? null,
    equipment: JSON.stringify(cleanEquipment(b.equipment)),
    warranty: opt(b.warranty)?.slice(0, 200) ?? null,
    terms: opt(b.terms)?.slice(0, 6000) ?? null,
    witness_name: opt(b.witness_name)?.slice(0, 120) ?? null,
    witness_contact: opt(b.witness_contact)?.slice(0, 120) ?? null,
    notes: opt(b.notes)?.slice(0, 1000) ?? null,
  };
}
const CONTRACT_COLS = [
  'buyer_name',
  'buyer_phone',
  'buyer_email',
  'buyer_address',
  'id_type',
  'id_number',
  'date_of_birth',
  'sex',
  'nationality',
  'place_of_issue',
  'id_image',
  'id_image_back',
  'seller_rep',
  'seller_title',
  'equipment',
  'warranty',
  'terms',
  'witness_name',
  'witness_contact',
  'notes',
];

/** Schedule rows with how much of each is paid. The deposit (seq 0) is paid at signing; payments on the credit fill the rest in order. */
function scheduleStatus(rows, paidOnCredit, voided) {
  let left = paidOnCredit;
  const now = today();
  return rows.map((r) => {
    if (r.seq === 0) return { ...r, paid: r.amount, status: r.amount > 0 ? 'paid' : 'none' };
    const paid = round2(Math.min(r.amount, Math.max(0, left)));
    left = round2(left - paid);
    let status =
      paid >= r.amount ? 'paid' : r.due_date < now ? 'overdue' : paid > 0 ? 'partial' : 'upcoming';
    if (voided && status !== 'paid') status = 'cancelled';
    return { ...r, paid, status };
  });
}

function summary(plan) {
  const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(plan.sale_id) || {};
  const debt = plan.debt_id ? getDebt(plan.debt_id) : null;
  const rows = db
    .prepare('SELECT * FROM installment_schedule WHERE plan_id = ? ORDER BY seq')
    .all(plan.id);
  const voided = Boolean(sale.voided);
  const schedule = scheduleStatus(rows, debt?.paid || 0, voided);
  const deposit = round2(sale.paid || 0);
  const paid = round2(deposit + (debt?.paid || 0));
  const total = round2(sale.total || 0);
  const balance = voided ? 0 : round2(Math.max(0, total - paid));
  const next = schedule.find((r) => r.seq > 0 && r.status !== 'paid' && r.status !== 'cancelled');
  const status = voided
    ? 'voided'
    : balance <= 0
      ? 'paid'
      : next?.status === 'overdue'
        ? 'overdue'
        : 'active';
  return {
    ...plan,
    equipment: JSON.parse(plan.equipment || '[]'),
    receipt_no: sale.receipt_no,
    voided,
    total,
    deposit,
    paid,
    balance,
    status,
    schedule,
    next_due: next
      ? { date: next.due_date, amount: round2(next.amount - next.paid), label: next.label }
      : null,
    verification: debt?.verification || null,
  };
}

const getPlan = (id) => db.prepare('SELECT * FROM installments WHERE id = ?').get(id);

/** Keeps the credit's due date on the next unpaid installment, so reminders and "overdue" follow the schedule. */
export function syncInstallmentDue(debtId) {
  const plan = db.prepare('SELECT * FROM installments WHERE debt_id = ?').get(debtId);
  if (!plan) return;
  const s = summary(plan);
  const next = s.schedule.find((r) => r.seq > 0 && r.status !== 'paid');
  const last = s.schedule[s.schedule.length - 1];
  const due = next?.due_date || last?.due_date;
  if (due) db.prepare('UPDATE debts SET due_date = ? WHERE id = ?').run(due, debtId);
}

export function registerInstallmentRoutes(app, createSale) {
  app.get('/api/installments', perm('installments', 'view'), (req, res) => {
    const rows = db.prepare('SELECT * FROM installments ORDER BY id DESC LIMIT 500').all();
    // the list doesn't need the ID pictures
    res.json(
      rows.map((p) => {
        const s = summary(p);
        delete s.id_image;
        delete s.id_image_back;
        s.has_id_image = Boolean(p.id_image);
        return s;
      }),
    );
  });

  app.get('/api/installments/defaults', perm('installments', 'view'), (req, res) => {
    res.json({
      terms: getSetting('installment_terms') || DEFAULT_INSTALLMENT_TERMS,
      warranty: getSetting('installment_warranty') || '1-year technical warranty',
    });
  });

  app.get('/api/installments/:id', perm('installments', 'view'), (req, res) => {
    const plan = getPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: 'Installment sale not found' });
    const s = summary(plan);
    s.items = db
      .prepare(
        'SELECT name, serial, qty, unit_price, warranty_until FROM sale_items WHERE sale_id = ? ORDER BY id',
      )
      .all(plan.sale_id);
    s.payments = plan.debt_id
      ? db
          .prepare(
            'SELECT id, amount, paid_on, note, user_name FROM payments WHERE debt_id = ? ORDER BY paid_on, id',
          )
          .all(plan.debt_id)
      : [];
    s.sale = db
      .prepare(
        'SELECT receipt_no, created_at, payment_method, payment_ref, user_name, subtotal, discount FROM sales WHERE id = ?',
      )
      .get(plan.sale_id);
    res.json(s);
  });

  // Create: sale (stock out + receipt) + credit for the balance + the contract, all in one transaction.
  app.post(
    '/api/installments',
    perm('installments', 'edit'),
    wrap(async (req, res) => {
      const b = req.body || {};
      const contract = contractFields(b);
      const schedule = cleanSchedule(b.schedule);
      const deposit = round2(num(b.deposit || 0, 'Upfront deposit'));
      if (!b.deposit_method && deposit > 0) throw new Error('Choose how the deposit was paid');
      const scheduled = round2(schedule.reduce((t, r) => t + r.amount, 0));
      let planId = null;

      // The sale itself: the buyer is the customer; the deposit is what is paid now; the first installment is the due date.
      await createSale(
        {
          ...req,
          body: {
            items: b.items,
            discount: b.discount || 0,
            tradeins: [],
            customer_name: contract.buyer_name,
            customer_phone: contract.buyer_phone,
            customer_id: b.customer_id || null,
            payment_method: deposit > 0 ? b.deposit_method : 'Pending',
            paid: deposit,
            payment_ref: opt(b.deposit_ref),
            due_date: schedule[0].due_date,
            note: `Installment sale${opt(b.notes) ? ' · ' + opt(b.notes) : ''}`,
          },
        },
        { status: () => ({ json: () => {} }) },
        (sale) => {
          if (Math.abs(round2(deposit + scheduled) - sale.total) > 0.009) {
            throw new Error(
              `Deposit + installments (${round2(deposit + scheduled)}) must equal the sale total (${sale.total})`,
            );
          }
          if (sale.balance <= 0)
            throw new Error('Nothing is left to pay in installments. Use a normal sale instead.');
          const r = db
            .prepare(
              `
        INSERT INTO installments (sale_id, debt_id, deposit_method, user_id, user_name, ${CONTRACT_COLS.join(', ')})
        VALUES (?, ?, ?, ?, ?, ${CONTRACT_COLS.map(() => '?').join(', ')})
      `,
            )
            .run(
              sale.id,
              sale.debtId,
              deposit > 0 ? b.deposit_method : null,
              req.user.id,
              req.user.name,
              ...CONTRACT_COLS.map((c) => contract[c]),
            );
          planId = Number(r.lastInsertRowid);
          db.prepare('UPDATE installments SET contract_no = ? WHERE id = ?').run(
            `INS-${String(planId).padStart(5, '0')}`,
            planId,
          );
          const ins = db.prepare(
            'INSERT INTO installment_schedule (plan_id, seq, label, due_date, amount, remark) VALUES (?, ?, ?, ?, ?, ?)',
          );
          ins.run(
            planId,
            0,
            'Upfront / Advance Deposit',
            sale.date,
            deposit,
            deposit > 0 ? `Paid at signing (${b.deposit_method})` : 'No upfront payment made',
          );
          schedule.forEach((s, i) =>
            ins.run(planId, i + 1, s.label, s.due_date, s.amount, s.remark),
          );
          if (sale.debtId) {
            db.prepare('UPDATE debts SET notes = ? WHERE id = ?').run(
              `Installment sale INS-${String(planId).padStart(5, '0')} · ${sale.receipt}`,
              sale.debtId,
            );
          }
        },
      );

      // Remember the wording for the next contract.
      if (contract.terms) setSetting('installment_terms', contract.terms);
      if (contract.warranty) setSetting('installment_warranty', contract.warranty);
      const plan = getPlan(planId);
      logActivity(
        req.user,
        'Installment sale',
        `${plan.contract_no}: ${contract.buyer_name}, ${scheduled} in ${schedule.length} installment(s)`,
      );
      res.status(201).json(summary(plan));
    }),
  );

  // Delete the installment contract and its schedule. The sale and its credit stay (void or delete
  // the sale in Sales to undo it completely).
  app.delete(
    '/api/installments/:id',
    perm('installments', 'edit'),
    wrap((req, res) => {
      const plan = getPlan(req.params.id);
      if (!plan) return res.json({ ok: true });
      transaction(() => {
        db.prepare('DELETE FROM installment_schedule WHERE plan_id = ?').run(plan.id);
        db.prepare('DELETE FROM installments WHERE id = ?').run(plan.id);
      });
      logActivity(req.user, 'Deleted installment contract', `${plan.contract_no}: ${plan.buyer_name}`);
      res.json({ ok: true });
    }),
  );

  // Edit the contract details and the schedule (the total stays the one of the sale).
  app.put(
    '/api/installments/:id',
    perm('installments', 'edit'),
    wrap((req, res) => {
      const plan = getPlan(req.params.id);
      if (!plan) return res.status(404).json({ error: 'Installment sale not found' });
      const before = summary(plan);
      if (before.voided) throw new Error('This installment sale was voided');
      const contract = contractFields({
        ...plan,
        equipment: JSON.parse(plan.equipment || '[]'),
        ...req.body,
      });
      transaction(() => {
        db.prepare(
          `UPDATE installments SET ${CONTRACT_COLS.map((c) => c + ' = ?').join(', ')} WHERE id = ?`,
        ).run(...CONTRACT_COLS.map((c) => contract[c]), plan.id);
        if (req.body.schedule) {
          const schedule = cleanSchedule(req.body.schedule);
          const scheduled = round2(schedule.reduce((t, r) => t + r.amount, 0));
          const owed = round2(before.total - before.deposit);
          if (Math.abs(scheduled - owed) > 0.009)
            throw new Error(`The installments must add up to ${owed} (total minus deposit)`);
          db.prepare('DELETE FROM installment_schedule WHERE plan_id = ? AND seq > 0').run(plan.id);
          const ins = db.prepare(
            'INSERT INTO installment_schedule (plan_id, seq, label, due_date, amount, remark) VALUES (?, ?, ?, ?, ?, ?)',
          );
          schedule.forEach((s, i) =>
            ins.run(plan.id, i + 1, s.label, s.due_date, s.amount, s.remark),
          );
        }
        // Keep the sale and credit under the buyer's current name/phone.
        db.prepare('UPDATE sales SET customer_name = ?, customer_phone = ? WHERE id = ?').run(
          contract.buyer_name,
          contract.buyer_phone,
          plan.sale_id,
        );
        if (plan.debt_id) {
          db.prepare('UPDATE debts SET person = ?, phone = ? WHERE id = ?').run(
            contract.buyer_name,
            contract.buyer_phone,
            plan.debt_id,
          );
          syncInstallmentDue(plan.debt_id);
        }
      });
      logActivity(
        req.user,
        'Updated installment sale',
        `${plan.contract_no}: ${contract.buyer_name}`,
      );
      res.json(summary(getPlan(plan.id)));
    }),
  );

  // Record a payment from the buyer. It is a payment on the credit, so it also shows in Credits.
  app.post(
    '/api/installments/:id/payments',
    perm('installments', 'edit'),
    wrap((req, res) => {
      const plan = getPlan(req.params.id);
      if (!plan) return res.status(404).json({ error: 'Installment sale not found' });
      const d = plan.debt_id ? getDebt(plan.debt_id) : null;
      if (!d) throw new Error('This installment sale has nothing left to pay (or was voided)');
      const amount = round2(num(req.body.amount, 'Amount', { min: 0.01 }));
      if (amount > d.balance + 0.001)
        throw new Error(`Payment is more than the remaining balance (${d.balance})`);
      const method = opt(req.body.method);
      const note = [method, opt(req.body.note)].filter(Boolean).join(' · ') || null; // shown on the contract
      db.prepare(
        "INSERT INTO payments (debt_id, amount, paid_on, note, user_name, method, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now','localtime'))",
      ).run(d.id, amount, req.body.paid_on || today(), note, req.user.name, method?.slice(0, 60) ?? null);
      syncInstallmentDue(d.id);
      const after = summary(getPlan(plan.id));
      logActivity(
        req.user,
        'Installment payment',
        `${plan.contract_no} ${plan.buyer_name}: ${amount}${after.balance <= 0 ? ' (fully paid, waiting verification)' : ''}`,
      );
      res.status(201).json(after);
    }),
  );
}
