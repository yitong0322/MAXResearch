// Builds tiny valid PDFs in memory for parser tests (Helvetica, ASCII text only).
// Each page is a list of lines; an empty list makes a page with no text layer (like a blank scan).

function escapePdfText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function makePdf(pages: string[][]): Buffer {
  const objects: string[] = [];
  // 1: catalog, 2: pages, 3: font, then per page: page object + content stream
  const pageObjNums: number[] = [];
  let next = 4;
  const pageObjs: { pageNum: number; contentNum: number; lines: string[] }[] = [];
  for (const lines of pages) {
    const pageNum = next++;
    const contentNum = next++;
    pageObjNums.push(pageNum);
    pageObjs.push({ pageNum, contentNum, lines });
  }
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  for (const p of pageObjs) {
    let stream = '';
    if (p.lines.length) {
      stream = 'BT /F1 12 Tf 14 TL 72 720 Td\n';
      for (const line of p.lines) stream += line === '' ? 'T*\n' : `(${escapePdfText(line)}) Tj T*\n`;
      stream += 'ET';
    }
    objects[p.pageNum] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${p.contentNum} 0 R >>`;
    objects[p.contentNum] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  }

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

export interface PositionedText {
  x: number;
  y: number; // baseline, PDF space (origin bottom-left)
  text: string;
  size?: number; // default 10
  bold?: boolean;
}

/** A black rectangle drawn on a page (a stand-in for a figure), PDF space: `x`, `y` is its lower left corner. */
export interface DrawnBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Builds a PDF whose text runs sit at absolute positions (e.g. two-column layouts). Page size 612x792.
 * `boxes[i]` are drawn on page i + 1.
 */
export function makePositionedPdf(pages: PositionedText[][], info: { title?: string } = {}, boxes: DrawnBox[][] = []): Buffer {
  const objects: string[] = [];
  const pageObjNums: number[] = [];
  let next = 5;
  const pageObjs: { pageNum: number; contentNum: number; runs: PositionedText[]; boxes: DrawnBox[] }[] = [];
  pages.forEach((runs, i) => {
    const pageNum = next++;
    const contentNum = next++;
    pageObjNums.push(pageNum);
    pageObjs.push({ pageNum, contentNum, runs, boxes: boxes[i] ?? [] });
  });
  const infoNum = info.title ? next++ : 0;
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>';
  for (const p of pageObjs) {
    let stream = '';
    for (const r of p.runs) {
      stream += `BT /${r.bold ? 'F2' : 'F1'} ${r.size ?? 10} Tf ${r.x} ${r.y} Td (${escapePdfText(r.text)}) Tj ET\n`;
    }
    for (const b of p.boxes) stream += `${b.x} ${b.y} ${b.w} ${b.h} re f\n`;
    objects[p.pageNum] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${p.contentNum} 0 R >>`;
    objects[p.contentNum] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  }
  if (infoNum) objects[infoNum] = `<< /Title (${escapePdfText(info.title!)}) >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R${infoNum ? ` /Info ${infoNum} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
