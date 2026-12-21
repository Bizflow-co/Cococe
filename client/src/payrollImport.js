import { readXlsx } from './xlsx.js';

const HEADER_ALIASES = {
  employee_name: ['employee name', 'employee', 'name', 'staff name', 'full name'],
  phone: ['telephone', 'telephone number', 'phone', 'phone number', 'contact', 'mobile'],
  position: ['position', 'job title', 'role'],
  period: ['pay period', 'period', 'month', 'reporting period'],
  payment_timing: ['payment date timing', 'payment timing', 'payment date', 'timing'],
  amount: ['salary', 'salary amount', 'amount', 'gross salary'],
  payment_method: [
    'payment method',
    'pay method',
    'paid with',
    'paid via',
    'paid through',
    'payment mode',
    'mode of payment',
    'method',
  ],
};

const normalizeHeader = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const headerLookup = Object.fromEntries(
  Object.entries(HEADER_ALIASES).flatMap(([field, aliases]) =>
    aliases.map((alias) => [normalizeHeader(alias), field]),
  ),
);
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

export function parsePayrollPeriod(value) {
  const text = String(value || '').trim();
  const iso = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])(?:[-/]\d{1,2})?\b/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}`;

  const monthFirst = text.match(
    new RegExp(`\\b(${MONTHS.join('|')})\\w*[,\\s/-]+(20\\d{2})\\b`, 'i'),
  );
  const yearFirst = text.match(
    new RegExp(`\\b(20\\d{2})[,\\s/-]+(${MONTHS.join('|')})\\w*\\b`, 'i'),
  );
  const numeric = text.match(/\b(0?[1-9]|1[0-2])[-/](20\d{2})\b/);
  const month = monthFirst?.[1] || yearFirst?.[2];
  const year = monthFirst?.[2] || yearFirst?.[1];
  if (month && year) {
    const index = MONTHS.findIndex((name) => name.startsWith(month.toLowerCase().slice(0, 3)));
    if (index >= 0) return `${year}-${String(index + 1).padStart(2, '0')}`;
  }
  if (numeric) return `${numeric[2]}-${numeric[1].padStart(2, '0')}`;
  return '';
}

function parseAmount(value) {
  let cleaned = String(value ?? '').replace(/[^\d.,-]/g, '');
  // "1.500.000" or "1.500.000,50" use dots as thousands separators.
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }
  const amount = Number(cleaned);
  return Number.isFinite(amount) && amount > 0 ? amount : NaN;
}

export function parsePayrollCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text).replace(/^\uFEFF/, '');

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      if (quoted && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      row.push(cell.trim());
      cell = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  if (quoted) throw new Error('The CSV file has an unfinished quoted field.');
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function payrollRowsFromGrid(grid) {
  let headerIndex = -1;
  let fields = [];
  for (let i = 0; i < Math.min(20, grid.length); i++) {
    const mapped = grid[i].map((cell) => headerLookup[normalizeHeader(cell)] || null);
    if (mapped.includes('employee_name') && mapped.includes('amount')) {
      headerIndex = i;
      fields = mapped;
      break;
    }
  }
  if (headerIndex < 0)
    throw new Error('Could not find payroll columns. Include Employee name and Salary/Amount headers.');

  const seen = new Set();
  fields = fields.map((field) => {
    if (!field || seen.has(field)) return null;
    seen.add(field);
    return field;
  });
  const documentPeriod = parsePayrollPeriod(grid.flat().join(' '));
  const imported = [];
  for (let i = headerIndex + 1; i < grid.length; i++) {
    const cells = grid[i];
    if (!cells?.some((value) => String(value || '').trim())) continue;
    const values = {};
    fields.forEach((field, index) => {
      if (field) values[field] = cells[index] ?? '';
    });
    if (!String(values.employee_name || '').trim()) continue;
    const period = parsePayrollPeriod(values.period) || documentPeriod;
    const amount = parseAmount(values.amount);
    if (!period) throw new Error(`Row ${i + 1}: no pay period was found in the row or file heading.`);
    if (!Number.isFinite(amount)) throw new Error(`Row ${i + 1}: salary must be a positive number.`);
    imported.push({
      employee_name: String(values.employee_name).trim(),
      phone: String(values.phone || '').trim(),
      position: String(values.position || '').trim(),
      period,
      payment_timing: String(values.payment_timing || '').trim(),
      amount,
      payment_method: String(values.payment_method || '').trim(),
    });
  }
  if (!imported.length) throw new Error('The file has payroll headers but no employee rows.');
  if (imported.length > 500) throw new Error('A single import can contain at most 500 payroll rows.');
  return imported;
}

function pdfRowFromLine(line, period) {
  const start = String(line).match(/^\s*\d{1,3}[.)]?\s+(.+)$/);
  if (!start) return null;
  let content = start[1].trim();
  content = content.replace(/\s+(?:pending|paid)\s*$/i, '').trim();

  // Find the phone first so its digits can never be read as part of the salary.
  const phoneMatch = content.match(/(?:\+?250|0)(?:[\s().-]*\d){8,9}/);
  if (!phoneMatch) return null;
  const employeeName = content.slice(0, phoneMatch.index).trim().replace(/[|:;]+$/, '');
  if (!employeeName) return null;
  const phone = phoneMatch[0].replace(/[^\d+]/g, '');
  let details = content.slice(phoneMatch.index + phoneMatch[0].length).trim();

  // The salary is the last number on the line: digits grouped in threes
  // ("200,000", "200 000", "1.500.000") or one plain run of digits. It must not
  // follow a digit, "/" or "-", so a date such as "25/11" stays in the timing.
  const amountMatch = details.match(
    /(?<![\d/.,-])(?:RWF\s*)?(\d{1,3}(?:[,.\s]\d{3})+(?:[.,]\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:RWF)?\s*$/i,
  );
  if (!amountMatch) return null;
  const amount = parseAmount(amountMatch[1]);
  if (!Number.isFinite(amount)) return null;
  details = details.slice(0, amountMatch.index).replace(/\s*RWF\s*$/i, '').trim();
  let paymentTiming = '';
  const timing = details.match(
    /(?:not provided|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\b\d{1,2}(?:st|nd|rd|th)?\s+of\s+(?:each\s+)?month|after\s+\d+\s+months?)\s*$/i,
  );
  if (timing) {
    paymentTiming = timing[0].trim();
    details = details.slice(0, timing.index).trim();
    if (/^not provided$/i.test(details) && /^not provided$/i.test(paymentTiming)) {
      details = 'Not provided';
    }
  }
  return {
    employee_name: employeeName,
    phone,
    position: details,
    period,
    payment_timing: paymentTiming,
    amount,
  };
}

export function payrollRowsFromPdfLines(lines) {
  const period = parsePayrollPeriod(lines.join(' '));
  if (!period)
    throw new Error('Could not read a month and year from this PDF. Use a file with a reporting period.');
  const rows = lines.map((line) => pdfRowFromLine(line, period)).filter(Boolean);
  if (!rows.length)
    throw new Error('No payroll rows could be read from this PDF. Try a clearer scan or use CSV/Excel.');
  if (rows.length > 500) throw new Error('A single import can contain at most 500 payroll rows.');
  return rows;
}

function pdfTextLines(items) {
  const positioned = items
    .filter((item) => typeof item.str === 'string' && item.str.trim())
    .map((item) => ({ text: item.str.trim(), x: item.transform?.[4] || 0, y: item.transform?.[5] || 0 }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of positioned) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) < 2.5);
    if (!line) {
      line = { y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => line.items.sort((a, b) => a.x - b.x).map((item) => item.text).join(' '));
}

function rotateCanvas(source, degrees) {
  if (!degrees) return source;
  const sideways = degrees % 180 !== 0;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? source.height : source.width;
  canvas.height = sideways ? source.width : source.height;
  const context = canvas.getContext('2d');
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((degrees * Math.PI) / 180);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

async function readPdf(file, onProgress) {
  onProgress('Opening PDF…');
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl.default;
  const pdfDocument = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const nativePages = [];
  const nativeLines = [];
  for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber++) {
    const page = await pdfDocument.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines = pdfTextLines(content.items);
    nativePages.push(page);
    nativeLines.push(...lines);
  }
  try {
    return payrollRowsFromPdfLines(nativeLines);
  } catch {
    // Scanned pages have no selectable text and are handled with OCR below.
  }

  const { createWorker } = await import('tesseract.js');
  const ocrWorker = await import('tesseract.js/dist/worker.min.js?url');
  onProgress('Loading on-device text recognition…');
  const worker = await createWorker('eng', 1, {
    workerPath: ocrWorker.default,
    workerBlobURL: false,
    logger: ({ status, progress }) => {
      if (status === 'recognizing text')
        onProgress(`Reading scanned PDF… ${Math.round((progress || 0) * 100)}%`);
    },
  });
  const recognizedLines = [];
  try {
    for (let index = 0; index < nativePages.length; index++) {
      const page = nativePages[index];
      onProgress(`Reading PDF page ${index + 1} of ${nativePages.length}…`);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Your browser could not prepare the PDF page for reading.');
      await page.render({ canvas, canvasContext: context, viewport }).promise;

      let best = { score: -1, lines: [] };
      for (const rotation of [0, 90, 270, 180]) {
        const result = await worker.recognize(rotateCanvas(canvas, rotation));
        const lines = String(result.data.text || '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        const records = lines.filter((line) => pdfRowFromLine(line, '2000-01'));
        const headerScore = lines.join(' ').match(/payroll|employee|salary|telephone/gi)?.length || 0;
        const score = records.length * 100 + headerScore;
        if (score > best.score) best = { score, lines };
        if (records.length) break;
      }
      recognizedLines.push(...best.lines);
    }
  } finally {
    await worker.terminate();
  }
  return payrollRowsFromPdfLines(recognizedLines);
}

export async function readPayrollImportFile(file, onProgress = () => {}) {
  if (file.size > 25 * 1024 * 1024) throw new Error('Choose a file smaller than 25 MB.');
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv')) {
    onProgress('Reading CSV…');
    return payrollRowsFromGrid(parsePayrollCsv(await file.text()));
  }
  if (name.endsWith('.xlsx')) {
    onProgress('Reading Excel workbook…');
    return payrollRowsFromGrid(await readXlsx(file));
  }
  if (name.endsWith('.pdf')) return readPdf(file, onProgress);
  throw new Error('Choose a PDF, CSV, or Excel (.xlsx) file.');
}
