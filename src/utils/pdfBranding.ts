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
  return loadPdfImage('/images/trustwork-logo.png');
}

function drawMailIcon(doc: jsPDF, x: number, y: number) {
  doc.setDrawColor('#1e3a5f');
  doc.setLineWidth(0.25);
  doc.rect(x, y - 2, 2.7, 1.8);
  doc.line(x, y - 2, x + 1.35, y - 1);
  doc.line(x + 2.7, y - 2, x + 1.35, y - 1);
}

function drawPhoneIcon(doc: jsPDF, x: number, y: number) {
  doc.setDrawColor('#1e3a5f');
  doc.setLineWidth(0.55);
  doc.line(x + 0.3, y - 1.9, x + 0.9, y - 1.3);
  doc.line(x + 0.9, y - 1.3, x + 1.5, y - 0.7);
  doc.line(x + 1.5, y - 0.7, x + 2.1, y - 0.1);
  doc.line(x + 0.3, y - 1.9, x + 0.8, y - 2.2);
  doc.line(x + 2.1, y - 0.1, x + 2.4, y - 0.6);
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
        doc.addImage(mark, 'PNG', margin, pageHeight - 14, 23, 6.95);
        drawn = true;
      } catch {
        // Keep the wordmark and contact information if the image cannot be embedded.
      }
    }
    const y = pageHeight - 8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor('#1e3a5f');
    let websiteX = margin;
    if (drawn) websiteX += 26;
    else {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor('#0f172a');
      doc.text('TrustWork', websiteX, y);
      websiteX += 17;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor('#1e3a5f');
    }
    doc.textWithLink('trustwork.co.in', websiteX, y, { url: 'https://trustwork.co.in' });
    const emailIconX = websiteX + doc.getTextWidth('trustwork.co.in') + 3;
    drawMailIcon(doc, emailIconX, y - 0.1);
    const emailX = emailIconX + 3.5;
    doc.textWithLink('support@trustwork.co.in', emailX, y, { url: 'mailto:support@trustwork.co.in' });
    const phoneIconX = emailX + doc.getTextWidth('support@trustwork.co.in') + 3;
    drawPhoneIcon(doc, phoneIconX, y - 0.1);
    const phoneX = phoneIconX + 3.3;
    doc.textWithLink('9353010107', phoneX, y, { url: 'tel:+919353010107' });
    const pageLabel = `Page ${page} of ${pages}`;
    const privacyX = phoneX + doc.getTextWidth('9353010107') + 3;
    const pageStart = pageWidth - margin - doc.getTextWidth(pageLabel);
    const privacyText = 'Confidential | Authorized use only';
    const availableWidth = pageStart - privacyX - 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor('#7e22ce');
    if (doc.getTextWidth(privacyText) <= availableWidth) doc.text(privacyText, privacyX, y);
    doc.setTextColor('#475569');
    doc.text(pageLabel, pageWidth - margin, y, { align: 'right' });
  }
}
