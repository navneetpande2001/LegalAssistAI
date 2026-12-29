import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { ChatMessage, LegalCase, VerifiedClaim } from '../src/shared/types';

function safeWinAnsi(text: string): string {
  // pdf-lib standard fonts only support WinAnsi; keep clean ASCII/common symbols without crashing on Devanagari or ₹
  return text
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/•/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
}

function wrapText(text: string, maxChars: number): string[] {
  const result: string[] = [];
  for (const para of safeWinAnsi(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      result.push('');
      continue;
    }
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxChars) {
        if (line) result.push(line);
        line = w;
      } else {
        line = (line + ' ' + w).trim();
      }
    }
    if (line) result.push(line);
  }
  return result;
}

export async function generatePdfReport(params: {
  title: string;
  legalCase: LegalCase;
  messages: ChatMessage[];
  citations: VerifiedClaim[];
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const forest = rgb(0.11, 0.24, 0.17);
  const gold = rgb(0.78, 0.61, 0.14);
  const ink = rgb(0.08, 0.14, 0.11);
  const muted = rgb(0.34, 0.4, 0.36);

  let page = pdf.addPage([595, 842]);
  let y = 795;

  const ensureSpace = (needed: number) => {
    if (y - needed < 54) {
      page = pdf.addPage([595, 842]);
      y = 795;
    }
  };

  // Header accent bar
  page.drawRectangle({ x: 42, y: y + 10, width: 511, height: 3, color: gold });
  page.drawText('LEGALASSIST AI  |  VERIFIED RESEARCH REPORT', {
    x: 42,
    y: y - 4,
    size: 8.5,
    font: bold,
    color: forest,
  });
  y -= 26;

  for (const line of wrapText(params.title, 62)) {
    page.drawText(line, { x: 42, y, size: 16, font: bold, color: ink });
    y -= 21;
  }

  page.drawText(safeWinAnsi(`Matter: ${params.legalCase.title}`), {
    x: 42,
    y,
    size: 9.5,
    font,
    color: muted,
  });
  y -= 14;
  page.drawText(
    safeWinAnsi(
      `Jurisdiction: ${params.legalCase.jurisdiction}  |  Generated: ${new Date().toISOString().slice(0, 10)}`
    ),
    { x: 42, y, size: 9, font, color: muted }
  );
  y -= 24;

  for (const msg of params.messages) {
    ensureSpace(40);
    const speaker = msg.role === 'user' ? 'RESEARCH QUESTION' : 'ANALYSIS';
    page.drawText(speaker, { x: 42, y, size: 9, font: bold, color: forest });
    y -= 14;

    const bodyText = msg.structuredPayload?.directAnswer || msg.content;
    for (const line of wrapText(bodyText, 88)) {
      ensureSpace(14);
      page.drawText(line, { x: 42, y, size: 9.5, font, color: ink });
      y -= 13;
    }

    if (msg.structuredPayload?.contraryEvidenceNotes?.length) {
      y -= 6;
      ensureSpace(24);
      page.drawText('Contrary Evidence Notes:', { x: 42, y, size: 9, font: bold, color: ink });
      y -= 13;
      for (const note of msg.structuredPayload.contraryEvidenceNotes) {
        for (const line of wrapText(`- ${note}`, 84)) {
          ensureSpace(13);
          page.drawText(line, { x: 50, y, size: 9, font, color: muted });
          y -= 12;
        }
      }
    }

    if (msg.gapsAndUncertainties?.length) {
      y -= 6;
      ensureSpace(24);
      page.drawText('Gaps & Uncertainties:', { x: 42, y, size: 9, font: bold, color: ink });
      y -= 13;
      for (const g of msg.gapsAndUncertainties) {
        for (const line of wrapText(`- ${g}`, 84)) {
          ensureSpace(13);
          page.drawText(line, { x: 50, y, size: 9, font, color: muted });
          y -= 12;
        }
      }
    }
    y -= 12;
  }

  // Verified References Section
  ensureSpace(60);
  page.drawRectangle({ x: 42, y: y + 4, width: 511, height: 1, color: rgb(0.84, 0.87, 0.85) });
  y -= 14;
  page.drawText(`VERIFIED REFERENCES (${params.citations.length})`, {
    x: 42,
    y,
    size: 10.5,
    font: bold,
    color: forest,
  });
  y -= 18;

  for (const c of params.citations) {
    ensureSpace(46);
    const header = `${c.evidenceId}  |  ${c.documentTitle}  |  Page ${c.pageNumber}${c.clauseRef ? ` (${c.clauseRef})` : ''}`;
    for (const line of wrapText(header, 88)) {
      page.drawText(line, { x: 42, y, size: 8.8, font: bold, color: ink });
      y -= 12;
    }
    for (const line of wrapText(`"${c.quote}"`, 86)) {
      ensureSpace(12);
      page.drawText(line, { x: 50, y, size: 8.4, font, color: muted });
      y -= 11;
    }
    y -= 8;
  }

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export async function generateDocxReport(params: {
  title: string;
  legalCase: LegalCase;
  messages: ChatMessage[];
  citations: VerifiedClaim[];
}): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: 'LEGALASSIST AI — VERIFIED RESEARCH REPORT',
      heading: HeadingLevel.HEADING_4,
    }),
    new Paragraph({
      text: params.title,
      heading: HeadingLevel.HEADING_1,
    }),
    new Paragraph({
      children: [
        new TextRun({ text: `Matter: ${params.legalCase.title}`, bold: true }),
        new TextRun({ text: `  |  Jurisdiction: ${params.legalCase.jurisdiction}` }),
        new TextRun({ text: `  |  Generated: ${new Date().toISOString().slice(0, 10)}` }),
      ],
    }),
    new Paragraph({ text: '' }),
  ];

  for (const msg of params.messages) {
    children.push(
      new Paragraph({
        text: msg.role === 'user' ? 'Research Question' : 'Verified Analysis',
        heading: HeadingLevel.HEADING_2,
      })
    );
    children.push(
      new Paragraph({
        text: msg.structuredPayload?.directAnswer || msg.content,
      })
    );

    if (msg.structuredPayload?.sections?.length) {
      for (const sec of msg.structuredPayload.sections) {
        children.push(new Paragraph({ text: sec.heading, heading: HeadingLevel.HEADING_3 }));
        if (sec.body) children.push(new Paragraph({ text: sec.body }));
        if (sec.items?.length) {
          for (const item of sec.items) {
            children.push(new Paragraph({ text: `• ${item}` }));
          }
        }
      }
    }

    if (msg.structuredPayload?.contraryEvidenceNotes?.length) {
      children.push(new Paragraph({ text: 'Contrary Evidence Notes', heading: HeadingLevel.HEADING_3 }));
      for (const note of msg.structuredPayload.contraryEvidenceNotes) {
        children.push(new Paragraph({ text: `• ${note}` }));
      }
    }

    if (msg.gapsAndUncertainties?.length) {
      children.push(new Paragraph({ text: 'Gaps & Uncertainties', heading: HeadingLevel.HEADING_3 }));
      for (const g of msg.gapsAndUncertainties) {
        children.push(new Paragraph({ text: `• ${g}` }));
      }
    }
    children.push(new Paragraph({ text: '' }));
  }

  children.push(
    new Paragraph({
      text: `Verified References (${params.citations.length})`,
      heading: HeadingLevel.HEADING_2,
    })
  );

  if (params.citations.length > 0) {
    const rows = [
      new TableRow({
        children: ['Evidence ID', 'Document / Location', 'Verified Quote'].map(
          (h) =>
            new TableCell({
              width: { size: h === 'Verified Quote' ? 50 : 25, type: WidthType.PERCENTAGE },
              children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })],
            })
        ),
      }),
      ...params.citations.map(
        (c) =>
          new TableRow({
            children: [
              new TableCell({ children: [new Paragraph({ text: c.evidenceId })] }),
              new TableCell({
                children: [
                  new Paragraph({
                    text: `${c.documentTitle} (p.${c.pageNumber}${c.clauseRef ? `, ${c.clauseRef}` : ''})`,
                  }),
                ],
              }),
              new TableCell({ children: [new Paragraph({ text: c.quote })] }),
            ],
          })
      ),
    ];
    children.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
  } else {
    children.push(new Paragraph({ text: 'No verified citations were attached to this report.' }));
  }

  const doc = new Document({
    sections: [{ properties: {}, children }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
