import type { LoanFormData, LoanFormHeader } from '@koperasi/application/kosipa/document-pdf-export';
import { classifyLegacyDate } from '@koperasi/domain/kosipa';
import { formatLegacyLoanPrintAmount } from '@koperasi/domain/money/rupiah';
import { PDFDocument, StandardFonts, degrees, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { readLoanPrintImage } from './loan-print-assets.ts';
import { appendLoanStatementPage, embedLoanPrintSignature, textWidth, wrap } from './loan-statement-pdf.ts';

const mm = (value: number) => value * 72 / 25.4;
const PAGE: [number, number] = [612, 1008];
const MARGIN = 28.35 / mm(1);
const PADDING = 2.835;
const dateInJakarta = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', dateStyle: 'short' });
type Style = '' | 'B' | 'I' | 'BI' | 'BU' | 'BIU';
type Align = 'L' | 'C' | 'R';
type Cell = [width: number, text?: string | number | null, border?: string, align?: Align, style?: Style, size?: number];
type Fonts = Record<'' | 'B' | 'I' | 'BI', PDFFont>;

function cents(amount: string): bigint {
  const [integer, decimal = ''] = amount.split('.');
  const fraction = BigInt(decimal.padEnd(2, '0').slice(0, 2));
  return BigInt(integer) * BigInt(100) + (integer.startsWith('-') ? -fraction : fraction);
}
function money(amount: string | bigint, digits: 0 | 1 | 2 = 2, label: 'none' | 'rupiah' | 'limit' = 'none'): string {
  const value = typeof amount === 'bigint' ? amount : cents(amount);
  return formatLegacyLoanPrintAmount(value, digits, label);
}

/** Millimetre-based cells to match the Legal forms drawn with FPDF. */
class Sheet {
  y = MARGIN;
  readonly page: PDFPage;
  private readonly fonts: Fonts;
  private readonly supported: Set<number>;

  constructor(page: PDFPage, fonts: Fonts) {
    this.page = page;
    this.fonts = fonts;
    this.supported = new Set(fonts[''].getCharacterSet());
  }

  private text(value: string | number | null) {
    return Array.from(String(value ?? '').normalize('NFC').replace(/\r/g, '').replace(/[^\S\n ]/g, ' '))
      .map(character => character === '\n' || this.supported.has(character.codePointAt(0)!) ? character : '?').join('');
  }

  cell(left: number, height: number, [width, value = '', border = '', align = 'L', style = '', size = 11]: Cell) {
    const w = width || PAGE[0] / mm(1) - MARGIN - left;
    if (border.includes('L')) this.line(left, this.y, left, this.y + height);
    if (border.includes('T')) this.line(left, this.y, left + w, this.y);
    if (border.includes('R')) this.line(left + w, this.y, left + w, this.y + height);
    if (border.includes('B')) this.line(left, this.y + height, left + w, this.y + height);
    const text = this.text(value).replaceAll('\n', ' ');
    if (!text) return w;
    const font = this.fonts[style.replace('U', '') as keyof Fonts];
    const length = textWidth(text, font, size);
    const x = mm(left) + (align === 'C' ? (mm(w) - length) / 2 : align === 'R' ? mm(w) - PADDING - length : PADDING);
    const baseline = PAGE[1] - mm(this.y + height / 2) - size * 0.3;
    this.page.drawText(text, { x, y: baseline, font, size });
    if (style.includes('U')) this.page.drawRectangle({ x, y: baseline - size * 0.15, width: length, height: size * 0.05 });
    return w;
  }

  row(height: number, ...cells: Cell[]) {
    let left = MARGIN;
    for (const cell of cells) left += this.cell(left, height, cell);
    this.y += height;
  }

  closeBox(left: number, width: number, height: number, value: string | null) {
    const text = this.text(value);
    const size = 9;
    const lines = wrap(text, mm(width) - 2 * PADDING, this.fonts[''], size);
    if (lines.length === 1) {
      this.cell(left, height, [width, lines[0], 'LTRB', 'L', '', size]);
      return;
    }
    this.cell(left, height, [width, '', 'LTRB']);
    const top = this.y;
    const lineHeight = Math.min(height / lines.length, 4.5);
    const fittedSize = Math.min(size, mm(lineHeight) * 0.8);
    for (const line of lines) {
      this.cell(left, lineHeight, [width, line, '', 'L', '', fittedSize]);
      this.y += lineHeight;
    }
    this.y = top;
  }

  paragraph(left: number, value: string, size: number) {
    const width = PAGE[0] - mm(MARGIN + left) - 2 * PADDING;
    for (const line of wrap(value, width, this.fonts[''], size)) {
      this.cell(left, 5, [0, line, '', 'L', '', size]);
      this.y += 5;
    }
  }

  line(x1: number, y1: number, x2: number, y2: number, thickness = 0, dashed = false) {
    this.page.drawLine({ start: { x: mm(x1), y: PAGE[1] - mm(y1) }, end: { x: mm(x2), y: PAGE[1] - mm(y2) },
      thickness: mm(thickness), ...(dashed ? { dashArray: [mm(1), mm(1)] } : {}) });
  }

  vertical(x: number, y: number, text: string, size: number) {
    this.page.drawText(text, { x: mm(x), y: PAGE[1] - mm(y), size, font: this.fonts.B, rotate: degrees(90) });
  }
}

function title(doc: LoanFormHeader) {
  return doc.type === 'PINJAMAN REGULAR'
    ? 'PERMOHONAN PEMINJAMAN UANG REGULAR SYARIAH' : `PERMOHONAN PEMINJAMAN UANG ${doc.financier ?? ''}`;
}

function letterhead(sheet: Sheet, doc: LoanFormHeader) {
  sheet.row(10, [10], [0, title(doc), '', 'C', 'B', 16]);
  sheet.row(5, [0, 'KOPERASI KARYAWAN PT ISI TAMBUN II', '', 'C', 'B', 12]);
  sheet.line(10, 27, 205, 27, 1);
  sheet.y += 10;
}

function applicantAge(birth: string | null, today: string) {
  if (!birth || !/^\d{4}-\d{2}-\d{2}$/.test(birth) || birth.startsWith('0000-') || birth > today) return '';
  const years = Number(today.slice(0, 4)) - Number(birth.slice(0, 4)) - (today.slice(5) < birth.slice(5) ? 1 : 0);
  return `${years} TH`;
}

function deductionCells(label: string, value: string, boldSize = 9, currencyPrefix = false): Cell[] {
  return [[35, label, 'LTRB', 'L', 'B', boldSize], [10, 'Rp', 'LTRB', 'L', 'B', 9], [0, money(value, 2, currencyPrefix ? 'rupiah' : 'none'), 'LTRB', 'R', '', 9]];
}

function applicant(sheet: Sheet, form: LoanFormData, printedOn: Date, signature: PDFImage | null) {
  const { header, deductions, limits } = form;
  const docDate = classifyLegacyDate(header.docDate);
  const [year, month, day] = docDate.kind === 'date' ? docDate.iso.split('-') : ['', '', ''];
  const receivedDate = day ? `${day}-${month}-${year}` : '';
  sheet.row(7, [10], [20, 'Tanggal'], [10, day, 'LTRB', 'C'], [15, month, 'LTRB', 'C'], [20, year, 'LTRB', 'C'], [45], [0, `Form diterima tanggal : ${receivedDate}`, 'LTR']);
  sheet.row(5, [30], [10, 'Hari', '', 'C', '', 10], [15, 'Bulan', '', 'C', '', 10], [20, 'Tahun', '', 'C', '', 10], [45], [0, `NOMOR URUT : ${header.docNo}`, 'LRB', 'L', '', 10]);
  sheet.y += 5;

  sheet.row(5, [10], [92, 'Nama Pemohon', '', 'L', 'B'], [15], [0, 'CATATAN POTONGAN PERBULAN', 'LTRB', 'C', 'B']);
  sheet.row(10, [10], [92, header.name, 'LTRB'], [15], ...deductionCells('1. Sim. Wajib & SS', deductions.savings, 9, true));
  sheet.row(5, [10], [50, 'Bagian / section', '', 'L', 'B'], [2], [20, 'Nik', '', 'L', 'B'], [2], [18, 'Usia', '', 'L', 'B']);
  sheet.closeBox(MARGIN + 10, 50, 10, header.section ? `${header.section.slice(0, 20)}...` : '');
  sheet.cell(72, 10, [20, header.nik, 'LTRB', 'C', '', 9]);
  sheet.cell(94, 10, [18, applicantAge(header.birthDate, dateInJakarta.format(printedOn)), 'LTRB', 'C', '', 9]);
  sheet.row(10, [117], ...deductionCells('2. Pinjaman Regular', deductions.regular));

  sheet.row(5, [10], [50, 'Gaji Pokok', '', 'L', 'B'], [5], [50, 'No Rekening', '', 'L', 'B']);
  sheet.row(10, [10], [50, money(header.salary), 'LTRB', 'R'], [5], [37, header.account, 'LTRB'], [15], ...deductionCells('3. Pinjaman Bank', deductions.bank));
  sheet.row(5, [10], [62, 'Besar Pinjaman', '', 'L', 'B'], [5], [15, 'Angsuran', '', 'L', 'B']);
  sheet.row(10, [10], [62, money(header.principal), 'LTRB', 'L', 'B'], [5], [15, header.months, 'LTRB', 'C', 'B', 9], [10, 'X', 'LTRB', 'C', 'B', 9], [15], ...deductionCells('4. Gaji Minus', deductions.salaryShortfall));
  sheet.row(5, [10], [62, `(max ${money(limits.principal, 0, 'limit')})`, '', 'L', 'I', 9], [5], [15, `(max ${limits.months ?? ''} kali)`, '', 'L', 'I', 9]);
  sheet.row(5, [10], [80, 'Keperluan Pinjaman', '', 'L', 'B']);
  sheet.closeBox(MARGIN + 10, 92, 15, header.purpose);
  sheet.cell(127, 10, deductionCells('5. Kasbon & Pembiayaan', deductions.other, 8, true)[0]);
  sheet.cell(162, 10, [10, 'Rp', 'LTRB', 'L', 'B', 9]);
  sheet.cell(172, 10, [0, money(deductions.other, 2, 'rupiah'), 'LTRB', 'R', '', 9]);
  sheet.y += 10;
  if (header.mobile && signature) sheet.page.drawImage(signature, { x: mm(20), y: PAGE[1] - mm(157), width: mm(30), height: mm(15) });
  const total = Object.values(deductions).reduce((sum, value) => sum + cents(value), BigInt(0));
  sheet.row(10, [117], [35, 'TOTAL POTONGAN', 'LTRB', 'L', 'B', 9], [10, 'Rp', 'LTRB', 'L', 'B', 9], [0, money(total, 2, 'rupiah'), 'LTRB', 'R', '', 9]);
  sheet.y += 10;
  sheet.row(15, [10], [105, 'Pemohon', '', 'L', 'B'], [35, 'Admin', '', 'L', 'B']);
  sheet.line(10, 165, 205, 165, 0, true);
}

function approval(sheet: Sheet, form: LoanFormData, flatRegular: boolean) {
  sheet.y += 5;
  sheet.row(7, [10], [60, 'Pinjaman yg disetujui', '', 'L', 'B'], [5], [15, 'Angsuran', '', 'L', 'B']);
  sheet.row(10, [10], [60, '', 'LTRB'], [5], [15, '', 'LTRB'], [10, 'X', 'LTRB', 'C', 'B'], [15], [30, 'Tanda terima uang', '', 'L', '', 9], [0, 'Tanggal Kas / Bank Keluar', 'LTRB', 'C', '', 9]);
  if (flatRegular) {
    sheet.cell(MARGIN + 10, 5, [60, `(max ${money(form.limits.principal, 0, 'limit')})`, '', 'L', 'I', 9]);
    sheet.cell(MARGIN + 75, 5, [15, `(max ${form.limits.months ?? ''} kali)`, '', 'L', 'I', 9]);
  } else {
    sheet.cell(MARGIN + 75, 5, [15, 'Jasa Pinjaman', '', 'L', 'I', 9]);
  }
  sheet.row(10, [145], [0, '', 'LTRB']);
  if (!flatRegular) sheet.row(10, [75], [10, '', 'LTRB'], [15, '', 'LTRB']);
  sheet.y += flatRegular ? 20 : 10;
  sheet.row(5, [10], [40, 'Ketua / sekretaris I', 'T'], [65], [40, 'Pemohon', 'T'], [5], [0, 'Kasir', 'T']);
  sheet.y += 5;
  sheet.row(7, [0, 'UNTUK ANGGOTA YANG MASIH PUNYA PINJAMAN LAMA, PINJAMANNYA AKAN DIGABUNGKAN', '', 'C', 'B']);
}

function combinedLoan(sheet: Sheet, h: LoanFormHeader, regular: boolean) {
  const height = regular ? 7 : 5;
  const size = regular ? 11 : 9;
  const cell = (width: number, text = '', border = '', align: Align = 'L', style: Style = ''): Cell => [width, text, border, align, style, size];
  const item = (index: number, label: string, value: string, ...aside: Cell[]) =>
    sheet.row(height, [10], cell(10, String(index), 'LT', 'C'), cell(60, label, 'LT'), cell(35, value, 'LTR', 'R'), ...aside);
  const aside = (label: string, value = '', style: Style = ''): Cell[] => [[5], cell(25, label, '', 'L', style), cell(0, value)];
  const caption = (label: string, note: string, style: Style = '', noteStyle: Style = '') =>
    sheet.row(height, [10], cell(70, label, '', 'L', style), [35], [5], cell(0, note, '', 'L', noteStyle));

  sheet.y += regular ? 5 : 0;
  sheet.row(5, [10], cell(0, 'PERHITUNGAN GABUNGAN PINJAMAN', '', 'L', 'B'));
  item(1, 'PINJAMAN BARU', money(h.principal), ...aside('Catatan lainnya :', '', 'BU'));
  item(2, 'SISA PINJAMAN (S/P) LAMA', money(h.rollover));
  if (regular) {
    item(3, 'KASBON POT PINJAMAN', money(h.kasbon));
    item(4, 'JASA KASBON POT PINJAMAN', money(h.kasbonFee));
    item(5, 'BIAYA ADMIN', money(h.admin), ...aside('No. Telp :', h.phone ?? ''));
    item(6, 'BIAYA ASURANSI', money(h.insurance), ...aside('Masa Kerja :'));
  } else {
    item(3, 'JASA PINJAMAN (S/P) LAMA', money(h.penalty));
    item(4, 'PINJAMAN (KASBON)', money(h.kasbon), ...aside('No. Telp :', h.phone ?? ''));
    item(5, 'JASA PINJAMAN (KASBON)', money(h.kasbonFee), ...aside('Masa Kerja :'));
    item(8, 'Adm & Asuransi', money(h.admin), ...aside('LAMPIRAN', '', 'BIU'));
    sheet.row(height, [10], cell(10, '9', 'LT', 'C'), cell(60, '', 'LT'), cell(35, 'RP. ', 'LTR'), ...aside('1. Foto Copy KTP (Suami/Istri)', '', 'I'));
  }
  sheet.row(height, [10], cell(70, 'JUMLAH TERIMA UANG PINJAMAN', 'LTB', 'L', 'B'), cell(35, money(h.received), 'LTRB', 'R', 'B'), [5],
    cell(0, regular ? 'Lampiran' : '2. Foto Copy NPWP', '', 'L', regular ? 'BU' : 'I'));
  caption('', regular ? '1. FC KTP' : '3. Slip Gaji');
  caption('Perhitungan pinjaman baru', regular ? '2. Slip Gaji' : '4. Foto Copy KK', 'BU');
  item(1, 'Pinjaman baru', money(h.principal), ...(regular ? [] : [[5], cell(0, '5. Foto Copy BPJS Ketenagakerjaan', '', 'L', 'I')] as Cell[]));
  if (regular) {
    item(2, 'Jangka Waktu', `${h.months ?? ''} X`);
    sheet.row(height, [10], cell(10, '3', 'LTB', 'C'), cell(60, 'Angsuran per bulan', 'LTB'), cell(35, money(h.installment), 'LTRB', 'R'));
  } else {
    // Legacy prints a fee of principal × tenor / 100 alongside the stored rate label.
    const feeNumerator = cents(h.principal) * BigInt(h.months ?? 0);
    const fee = (feeNumerator + (feeNumerator < BigInt(0) ? -BigInt(50) : BigInt(50))) / BigInt(100);
    item(2, `Jasa ${money(h.rate, 1)} %`, money(fee));
    sheet.row(height, [10], cell(70, 'Total Pinjaman Baru', 'LT', 'L', 'B'), cell(35, money(cents(h.principal) + fee), 'LTR', 'R', 'B'));
    sheet.row(height, [10], cell(70, 'Angsuran Perbulan', 'LTB', 'L', 'B'), cell(35, money(h.installment), 'LTRB', 'R', 'B'));
  }

  sheet.y += regular ? 5 : 22;
  sheet.cell(MARGIN, 7, cell(25, 'CATATAN :', '', 'L', 'B'));
  const notes = regular ? [
    '1. UNTUK ANGGOTA YANG PINJAMAN SUDAH DI ROLL OVER TDK AKAN DIBERIKAN PIJAMAN LAGI SEBELUM PINJAMANNYA BEJALAN SETENGAH JANGKA WAKTU',
    '2. HARAP LAMPIRKAN BUKTI PENGGUNAAN PINJAMAN',
  ] : [
    '1. PENCAIRAN PINJAMAN MAKSIMAL TANGGAL 10 SETIAP BULANNYA',
    '2. HARAP LAMPIRKAN BUKTI PENGGUNAAN PINJAMAN',
    '3. KARTU PINJAMAN LAMA BISA DI ROLL OVER JIKA SUDA BERJALAN SETENGAH DARI JANGKA WAKTU',
  ];
  for (const [index, note] of notes.entries()) sheet.paragraph(index === 0 ? MARGIN + 25 : 35, note, size);
}

function cover(document: PDFDocument, fonts: Fonts, form: LoanFormData, printedOn: Date, signature: PDFImage | null) {
  const sheet = new Sheet(document.addPage(PAGE), fonts);
  const regular = form.header.type === 'PINJAMAN REGULAR';
  letterhead(sheet, form.header);
  applicant(sheet, form, printedOn, signature);
  approval(sheet, form, regular);
  combinedLoan(sheet, form.header, regular);
  for (const y of [225, 227, 332]) sheet.line(10, y, 205, y, 0.5);
  sheet.vertical(15, 130, 'DI ISI OLEH PEMOHON', 16);
  sheet.vertical(122, 154, 'DI ISI OLEH ADM SIMPAN PINJAM', 16);
  sheet.vertical(15, 203, 'PERSETUJUAN', 12);
  sheet.vertical(122, 207, 'DI ISI OLEH KASIR', 12);
}

function activeCards(document: PDFDocument, fonts: Fonts, form: LoanFormData) {
  if (!form.cards.length) return;
  const startPage = () => {
    const sheet = new Sheet(document.addPage(PAGE), fonts);
    letterhead(sheet, form.header);
    sheet.row(5, [0, 'DAFTAR KARTU PINJAMAN AKTIF', '', 'C', 'B', 12]);
    sheet.y += 5;
    sheet.row(10, ...[[10, 'NO'], [55, 'PINJAMAN'], [40, 'JML PINJAMAN'], [40, 'SISA PINJAMAN'], [35, 'ANG/BULAN'], [0, 'JW']]
      .map(([width, label]): Cell => [Number(width), String(label), 'LTRB', 'C', 'B']));
    return sheet;
  };
  let sheet = startPage();
  let total = BigInt(0);
  const entry = (width: number, text: string | number, align: Align): Cell => [width, text, 'LTRB', align, 'B', 9];
  for (const [index, card] of form.cards.entries()) {
    if (sheet.y + 20 > 355.6 - MARGIN) sheet = startPage();
    sheet.row(10, entry(10, index + 1, 'C'), entry(55, card.type, 'L'), entry(40, money(card.principal), 'R'),
      entry(40, money(card.remaining), 'R'), entry(35, money(card.installment), 'R'),
      entry(0, `${card.installmentNumber}/${card.months ?? ''} (${card.method === 'Flat' ? 'F' : 'A'})`, 'L'));
    total += cents(card.installment);
  }
  sheet.row(10, entry(145, 'TOTAL POTONGAN', 'C'), entry(35, money(total), 'R'), entry(0, '', 'C'));
}

/** Full package in the same order as pinjaman/prn_pinjaman_doc.php. */
export async function renderLoanFormPdf(form: LoanFormData, printedOn: Date, request: typeof fetch = fetch): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('FORM PENGAJUAN PINJAMAN');
  const fonts: Fonts = {
    '': await pdf.embedFont(StandardFonts.Helvetica), B: await pdf.embedFont(StandardFonts.HelveticaBold),
    I: await pdf.embedFont(StandardFonts.HelveticaOblique), BI: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const signature = await embedLoanPrintSignature(pdf, form.header.signatureFile, request);
  cover(pdf, fonts, form, printedOn, signature);
  activeCards(pdf, fonts, form);
  for (const attachment of form.documents) {
    const image = await pdf.embedJpg(await readLoanPrintImage(attachment.source, attachment.file, request));
    const page = pdf.addPage(PAGE);
    const width = mm(170);
    const height = attachment.source === 'mobile-ktp' ? mm(100) : Math.min(width * image.height / image.width, PAGE[1] - mm(40));
    page.drawImage(image, { x: mm(20), y: PAGE[1] - mm(20) - height, width: attachment.source === 'mobile-ktp' ? width : height * image.width / image.height, height });
  }
  await appendLoanStatementPage(pdf, form.header, printedOn, signature);
  return pdf.save();
}
