/**
 * The printable "Santa is coming!" poster as a real A4 PDF, generated on the
 * server. The browser's print of the web poster page captured whatever was on
 * screen; this builds the same sheet directly, so the printout is identical on
 * every device. Pure builder: the route handler supplies the data.
 */
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const MARGIN = 56;
const PAGE_BOTTOM = 800;
const INK = '#000000';
const MUTED = '#333333';
const RED = '#B01620';

export interface PosterStop {
  name: string;
  plannedTime?: string;
}

export interface PosterInput {
  brigadeName: string;
  brigadeLocation?: string;
  routeName: string;
  dayLabel: string;
  timeLabel: string;
  stops: PosterStop[];
  shareUrl: string;
  zoneLabel: string;
}

/** Renders the QR code as a PNG so PDFKit can embed it without a canvas. */
export async function buildQrPng(value: string): Promise<Buffer> {
  return QRCode.toBuffer(value, { type: 'png', errorCorrectionLevel: 'M', margin: 1, width: 600 });
}

export async function buildPosterPdf(input: PosterInput, qrPng: Buffer): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Title: `Poster: ${input.routeName}` } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;
  const centre = { width, align: 'center' as const };

  // Brigade identity
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(22).text(input.brigadeName, { width, align: 'left' });
  if (input.brigadeLocation) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(13).text(input.brigadeLocation, { width, align: 'left' });
  }

  // Headline and run
  doc.moveDown(1.2);
  doc.fillColor(RED).font('Helvetica-Bold').fontSize(44).text('Santa is coming!', centre);
  doc.moveDown(0.3);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(22).text(input.routeName, centre);
  doc.moveDown(0.6);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(16).text(`${input.dayLabel}  ·  from ${input.timeLabel}`, centre);

  // Planned stops, two columns
  if (input.stops.some(stop => stop.plannedTime)) {
    doc.moveDown(1.2);
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(10)
      .text(`PLANNED STOPS (${input.zoneLabel} time)`, MARGIN, doc.y, { width });
    doc.moveDown(0.4);
    const colGap = 24;
    const colWidth = (width - colGap) / 2;
    for (let index = 0; index < input.stops.length; index += 2) {
      if (doc.y + 18 > PAGE_BOTTOM) doc.addPage();
      const rowTop = doc.y;
      let rowBottom = rowTop;
      for (const col of [0, 1]) {
        const stop = input.stops[index + col];
        if (!stop) continue;
        const x = MARGIN + col * (colWidth + colGap);
        doc.fillColor(INK).font('Helvetica').fontSize(11)
          .text(`${index + col + 1}. ${stop.name}`, x, rowTop, { width: colWidth - 60 });
        const left = doc.y;
        doc.font('Helvetica-Bold').text(stop.plannedTime ?? '', x + colWidth - 56, rowTop, { width: 56, align: 'right' });
        rowBottom = Math.max(rowBottom, left, doc.y);
      }
      doc.x = MARGIN;
      doc.y = rowBottom + 6;
    }
  }

  // QR code and call to action: start a new page if they do not fit below the stops
  // Shrink the QR to the space left under the stops, but never below 140pt,
  // so a short route stays on one page and a long one still scans.
  const fixedBelowQr = 28 + 90;
  if (doc.y + 14 + 140 + fixedBelowQr > PAGE_BOTTOM) doc.addPage();
  const qrSize = Math.min(230, PAGE_BOTTOM - doc.y - 14 - fixedBelowQr);
  const qrX = (doc.page.width - qrSize) / 2;
  const qrY = doc.y + 14;
  doc.lineWidth(3).strokeColor(RED).rect(qrX - 14, qrY - 14, qrSize + 28, qrSize + 28).stroke();
  doc.image(qrPng, qrX, qrY, { width: qrSize, height: qrSize });

  doc.y = qrY + qrSize + 28;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(18).text('Scan to track Santa LIVE', MARGIN, doc.y, centre);
  doc.moveDown(0.3);
  doc.fillColor(MUTED).font('Helvetica').fontSize(12)
    .text(input.shareUrl.replace(/^https?:\/\//, ''), MARGIN, doc.y, centre);
  doc.moveDown(0.3);
  doc.fillColor(MUTED).font('Helvetica').fontSize(11)
    .text('Free on any phone. No app, no sign-up. Watch the truck move street by street.', MARGIN, doc.y, centre);

  doc.fillColor(MUTED).font('Helvetica').fontSize(9)
    .text('Powered by Fire Santa Run', MARGIN, doc.page.height - MARGIN - 12, { width, align: 'center', lineBreak: false });

  doc.end();
  return done;
}

