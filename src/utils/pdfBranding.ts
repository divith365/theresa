import type { jsPDF } from 'jspdf';

export const COLLEGE_NAME = "St. Theresa's College of Nursing";
export const COLLEGE_ADDRESS = 'Dr. Rajkumar Road, Bangalore-10';

export async function loadPdfImage(path: string) {
  try {
    const response = await fetch(path);
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

export function loadTrustworkMark() {
  return loadPdfImage('/images/trustwork-mark.jpg');
}

export function addTrustworkFooters(doc: jsPDF, mark: Uint8Array | null, margin: number, details: string[] = []) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor('#cbd5e1');
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 18, pageWidth - margin, pageHeight - 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor('#475569');
    details.forEach((line, index) => doc.text(line, margin, pageHeight - 22 - (details.length - 1 - index) * 4.5,
      { maxWidth: pageWidth - margin * 2 }));
    let drawn = false;
    if (mark) {
      try {
        doc.addImage(mark, 'JPEG', margin, pageHeight - 14.5, 9.5, 10);
        drawn = true;
      } catch {
        // Keep the wordmark and contact information if the image cannot be embedded.
      }
    }
    const x = margin + (drawn ? 12 : 0);
    const y = pageHeight - 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor('#0f172a');
    doc.text('TrustWork', x, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor('#1e3a5f');
    const websiteX = x + 17;
    doc.textWithLink('trustwork.co.in', websiteX, y, { url: 'https://trustwork.co.in' });
    doc.textWithLink('9353010107', websiteX + 23, y, { url: 'tel:+919353010107' });
    doc.setTextColor('#475569');
    doc.text(`Page ${page} of ${pages}`, pageWidth - margin, y, { align: 'right' });
  }
}
