import type { LoanStatementRecord } from '@koperasi/application/kosipa/document-pdf-export';
import { PDFDocument, StandardFonts, popGraphicsState, pushGraphicsState, setWordSpacing, type PDFFont, type PDFImage } from 'pdf-lib';
import { readLoanPrintImage } from './loan-print-assets.ts';

const INTRO = 'Sehubungan dengan telah diberikan dan diterimanya fasilitas pembiayaan / pinjaman dari Koperasi Karyawan PT Indomobil Suzuki International Tambun 2, termasuk didalamnya pembiayaan / pinjaman reguler dari dana Koperasi atau pihak ketiga (Bank), dengan ini kami menyatakan :';
const CLAUSES = [
  'Menyetujui fasilitas pembiayaan / pinjaman dari KKISI Tambun 2 maupun pihak ketiga (Bank) dengan syarat-syarat dan ketentuan yang berlaku',
  'Sanggup dan mengikatkan diri untuk membayar seluruh kewajiban yang terutang sebagaimana dimaksud butir 1 dengan cara dibayar dengan cara mengangsur sesuai jadwal angsuran yang ditentukan atau dibayar sekaligus melalui pemotongan gaji, tunjangan dan/atau hak-hak lainnya pada PT Suzuki Indomobil Motor / PT Suzuki Indomobil Sales ',
  'Dengan ini memberi Kuasa dengan hak substitusi kepada Bagian Bendahara Gaji PT Suzuki Indomobil Motor / PT Suzuki Indomobil Sales untuk melakukan pemotongan gaji, tunjangan, uang kompensasi pemutusan hubungan kerja dan/atau hak-hak lain saya untuk pembayaran anggsuran / seluruh hutang saya kepada Koperasi Karyawan KKISI Tambun 2 dan menyetorkan hasil pemotongan tersebut kepada Koperasi Karyawan KKISI Tambun 2',
  'Apabila mengalami Pemutusan Hubungan Kerja oleh sebab apapun (pensiun, mengundurkan diri, dll) sebagaimana point 3 tidak mencukupi, maka bersedia untuk melunasi pinjaman dari hak-hak lainya seperti  BPJS Ketenagakerjaan (JHT), Dana Pensiun atau lembaga lainnya.',
];
const CLOSING = 'Demikian Surat Pernyataan ini saya buat, untuk dipergunakan sebagaimana mestinya.';
const mm = (value: number) => value * 72 / 25.4;
const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric' });
// FPDF's Helvetica cells use glyph widths without kerning, including spaces in the justified paragraphs.
export function textWidth(value: string, font: PDFFont, size: number): number {
  return Array.from(value).reduce((width, character) => width + font.widthOfTextAtSize(character, size), 0);
}

export function wrap(value: string, limit: number, font: PDFFont, size = 11): string[] {
  const lines: string[] = [];
  for (const paragraph of value.replace(/\n$/, '').split('\n')) {
    let start = 0;
    let space = -1;
    let width = 0;
    for (let index = 0; index < paragraph.length; index++) {
      const character = paragraph[index];
      if (character === ' ') space = index;
      width += font.widthOfTextAtSize(character, size);
      if (width <= limit) continue;
      const end = space >= start ? space : Math.max(start + 1, index);
      lines.push(paragraph.slice(start, end));
      start = space >= start ? space + 1 : end;
      index = start - 1;
      space = -1;
      width = 0;
    }
    lines.push(paragraph.slice(start));
  }
  return lines;
}

/** The final page of legacy pinjaman/prn_pinjaman_doc, as a standalone Legal portrait PDF. */
export async function renderLoanStatementPdf(record: LoanStatementRecord, date: Date, request: typeof fetch = fetch): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('SURAT PERNYATAAN');
  const signature = await embedLoanPrintSignature(pdf, record.signatureFile, request);
  await appendLoanStatementPage(pdf, record, date, signature);
  return pdf.save();
}

export async function embedLoanPrintSignature(pdf: PDFDocument, filename: string | null, request: typeof fetch): Promise<PDFImage | null> {
  return filename?.trim() ? pdf.embedPng(await readLoanPrintImage('signature', filename, request)) : null;
}

export async function appendLoanStatementPage(pdf: PDFDocument, record: LoanStatementRecord, date: Date, signature: PDFImage | null): Promise<void> {
  const page = pdf.addPage([612, 1008]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const characters = new Set(font.getCharacterSet());
  const clean = (value: string | null) => Array.from((value ?? '').normalize('NFC').replace(/\r/g, '').replace(/[^\S\n ]/g, ' '))
    .map(character => character === '\n' || characters.has(character.codePointAt(0)!) ? character : '?').join('');
  const padding = 2.835; // FPDF's internal cell margin in points.
  let y = 20;

  function cell(value: string, left: number, width: number, height: number, options: { centered?: boolean; justified?: boolean; title?: boolean; underlined?: boolean } = {}) {
    if (!value) return;
    const face = options.title ? bold : font;
    const size = options.title ? 14 : 11;
    const length = textWidth(value, face, size);
    const x = mm(left) + (options.centered ? (mm(width) - length) / 2 : padding);
    const baseline = page.getHeight() - mm(y + height / 2) - 0.3 * size;
    const spaces = options.justified ? (value.match(/ /g)?.length ?? 0) : 0;
    if (spaces) page.pushOperators(pushGraphicsState(), setWordSpacing((mm(width) - 2 * padding - length) / spaces));
    page.drawText(value, { x, y: baseline, size, font: face });
    if (spaces) page.pushOperators(popGraphicsState());
    if (options.underlined) page.drawRectangle({ x, y: baseline - size * 0.15, width: length, height: size * 0.05 });
  }

  function paragraph(value: string, left: number, width: number, justified = false) {
    for (const line of wrap(value, mm(width) - 2 * padding, font)) {
      cell(line, left, width, 5, { justified });
      y += 5;
    }
  }

  cell('SURAT PERNYATAAN', 5, 612 / mm(1) - 10, 5, { centered: true, title: true, underlined: true });
  y += 15;
  cell('Yang bertanda tangan dibawah ini :', 25, 0, 5);
  y += 10;

  const name = clean(record.name);
  const identity = [
    ['Nama', name], ['NIK', clean(record.nik)], ['Bagian', clean(record.section)], ['Plant', clean(record.plant)],
    ['Tempat/Tgl Lahir', `${clean(record.birthPlace)}/${clean(record.birthDate)}`], ['Nomor KTP', clean(record.ktp)],
    ['Alamat Rumah', clean(record.address)], ['No Telp / HP', clean(record.phone)],
  ];
  for (const [label, value] of identity) {
    cell(label, 35, 35, 7);
    cell(':', 70, 5, 7);
    const width = label === 'Alamat Rumah' ? 100 : 612 / mm(1) - 80;
    for (const line of wrap(value, mm(width) - 2 * padding, font)) {
      cell(line, 75, width, 7);
      y += 7;
    }
  }
  y += 7;
  paragraph(INTRO, 25, 165, true);
  y += 5;
  for (const [index, clause] of CLAUSES.entries()) {
    cell(`${index + 1}.`, 35, 5, 5);
    paragraph(clause, 40, 140, true);
  }
  y += 5;
  paragraph(CLOSING, 25, 180);
  y += 5;

  cell(`Bekasi, ${dateFormat.format(date).replaceAll('/', '-')}`, 25, 0, 7);
  y += 7;
  cell('Hormat Saya,', 25, 90, 7);
  cell('Mengetahui / Menyetujui,', 115, 90, 7);
  y += 37;

  if (signature) {
    page.drawImage(signature, { x: mm(40), y: page.getHeight() - mm(265 + 15), width: mm(30), height: mm(15) });
  }
  const slot = '(.......................................)';
  cell(slot, 80, 60, 5, { centered: true });
  cell(slot, 140, 60, 7, { centered: true });
  const signatory = wrap(`(${name.replaceAll('\n', ' ')})`, mm(60) - 2 * padding, font);
  for (const line of signatory) {
    cell(line, 20, 60, 5, { centered: true, underlined: true });
    y += 5;
  }
  y += 2;
  cell('Anggota,', 20, 60, 5, { centered: true });
  cell('Pengurus KKISI TB 2', 80, 60, 5, { centered: true });
  cell('Bendahara Gaji / HRD PT SIM', 140, 60, 5, { centered: true });

}
