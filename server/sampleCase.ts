import crypto from 'crypto';
import type {
  DocCollection,
  DocumentChunk,
  DocumentPage,
  DocumentVersion,
  LegalCase,
  LegalDocument,
  PromptTemplate,
  WebSnapshot,
  WebSource,
} from '../src/shared/types';

function hash(str: string): string {
  return crypto.createHash('sha256').update(str).digest('hex');
}

function hasExceptionOrNegation(text: string): boolean {
  return /\b(provided that|unless|except|notwithstanding|subject to|shall not|not liable|without prejudice|never|no obligation|force majeure|however)\b/i.test(
    text
  );
}

function findUncertainTokens(text: string): string[] {
  const matches = text.match(/\[REVIEW:[^\]]+\]|\[PRICE NOT STATED\]|\[UNVERIFIED[^\]]*\]/gi);
  return matches ? Array.from(new Set(matches)) : [];
}

export interface SampleSeedBundle {
  legalCase: LegalCase;
  collections: DocCollection[];
  documents: LegalDocument[];
  pages: DocumentPage[];
  versions: DocumentVersion[];
  chunks: DocumentChunk[];
  webSources: WebSource[];
  webSnapshots: WebSnapshot[];
  templates: PromptTemplate[];
}

export function buildFictionalSampleCase(ownerId: string): SampleSeedBundle {
  const now = '2026-03-20T09:30:00.000Z';
  const caseId = `case-sample-${ownerId.slice(0, 8)}`;

  const legalCase: LegalCase = {
    id: caseId,
    ownerId,
    memberIds: [ownerId],
    title: 'Mehta Precision Components Pvt. Ltd. v. Deccan Logistics LLP',
    courtOrForum: 'Commercial Court, Mumbai (Fictional Sample)',
    jurisdiction: 'India — Maharashtra',
    matterType: 'Commercial Supply & Logistics Dispute',
    referenceNumber: 'COM.S. 142/2025 (SAMPLE)',
    summary:
      'Fictional sample dispute demonstrating contradictory payment timelines (30 days vs 60 days), an unsigned addendum with a blank price, a liability cap conflict (Rs. 18,50,000 vs claimed Rs. 24,60,000), noisy scan artifacts, Indian Contract Act provisions, a versioned web snapshot, and a timestamped call transcript.',
    isSample: true,
    createdAt: now,
    updatedAt: now,
  };

  const colContracts: DocCollection = {
    id: `${caseId}-col-contracts`,
    caseId,
    name: 'Agreements & Addenda',
    description: 'Master agreement, scanned annexure, and amendment correspondence.',
    createdAt: now,
  };
  const colPleadings: DocCollection = {
    id: `${caseId}-col-pleadings`,
    caseId,
    name: 'Notices & Pleadings',
    description: 'Legal notice, reply notice, and call transcript.',
    createdAt: now,
  };
  const colStatutes: DocCollection = {
    id: `${caseId}-col-statutes`,
    caseId,
    name: 'Statutes & Precedents',
    description: 'Indian Contract Act sections, illustrative authority, and gazette updates.',
    createdAt: now,
  };

  const docSpecs: Array<{
    key: string;
    title: string;
    fileName: string;
    mimeType: string;
    docType: LegalDocument['docType'];
    collectionId: string;
    documentDate: string;
    tags: string[];
    sourceUrl?: string;
    signatureVerified: boolean;
    pages: Array<{
      pageNumber: number;
      rawText: string;
      cleanedText: string;
      ocrUsed?: boolean;
      ocrConfidence?: number;
      suppressedNoiseNotes?: string[];
      reviewFlags?: string[];
      coordinates?: DocumentPage['coordinates'];
      clauses: Array<{
        clauseRef: string;
        sectionHeading: string;
        cleanedText: string;
        timestampStart?: string;
        timestampEnd?: string;
      }>;
    }>;
  }> = [
    {
      key: 'msa',
      title: 'Master Supply & Logistics Agreement (2024)',
      fileName: 'Master_Supply_Logistics_Agreement_2024.pdf',
      mimeType: 'application/pdf',
      docType: 'Agreement',
      collectionId: colContracts.id,
      documentDate: '2024-06-15',
      tags: ['contract', 'payment-terms', 'liability-cap', 'unsigned-addendum'],
      signatureVerified: false,
      pages: [
        {
          pageNumber: 1,
          rawText:
            'CONFIDENTIAL — PAGE 1 OF 3\nMASTER SUPPLY & LOGISTICS AGREEMENT\nDated: 15 June 2024\nBetween Mehta Precision Components Pvt. Ltd. ("Supplier", Pune) and Deccan Logistics LLP ("Carrier", Mumbai).\nClause 4.2 Payment Terms: All undisputed invoices shall be settled within thirty (30) calendar days from the date of delivery receipt. Delay beyond 30 days shall attract simple interest at 12% per annum, provided that disputed invoice line items are withheld only to the extent reasonably contested in writing within 7 days.',
          cleanedText:
            'MASTER SUPPLY & LOGISTICS AGREEMENT\nDated: 15 June 2024\nBetween Mehta Precision Components Pvt. Ltd. ("Supplier", Pune) and Deccan Logistics LLP ("Carrier", Mumbai).\nClause 4.2 Payment Terms: All undisputed invoices shall be settled within thirty (30) calendar days from the date of delivery receipt. Delay beyond 30 days shall attract simple interest at 12% per annum, provided that disputed invoice line items are withheld only to the extent reasonably contested in writing within 7 days.',
          suppressedNoiseNotes: ['Removed repeated header: CONFIDENTIAL — PAGE 1 OF 3'],
          coordinates: [
            {
              text: 'within thirty (30) calendar days from the date of delivery receipt',
              x: 0.08,
              y: 0.42,
              w: 0.82,
              h: 0.08,
            },
          ],
          clauses: [
            {
              clauseRef: 'Clause 4.2',
              sectionHeading: 'Payment Terms',
              cleanedText:
                'All undisputed invoices shall be settled within thirty (30) calendar days from the date of delivery receipt. Delay beyond 30 days shall attract simple interest at 12% per annum, provided that disputed invoice line items are withheld only to the extent reasonably contested in writing within 7 days.',
            },
          ],
        },
        {
          pageNumber: 2,
          rawText:
            'CONFIDENTIAL — PAGE 2 OF 3\nClause 7.1 Limitation of Liability: Notwithstanding anything contained in this Agreement, the aggregate liability of either Party arising out of or relating to this Agreement shall not exceed Rs. 18,50,000 (Rupees Eighteen Lakh Fifty Thousand only), except in cases of fraud or wilful misconduct.\nClause 9.3 Optional Cold-Chain Storage: Supplier may elect optional temperature-controlled warehousing as an optional service upon separate written purchase order; neither Party is obligated to procure cold-chain storage under this Agreement.\nClause 12.1 Force Majeure: Neither Party shall be liable for delay caused by floods, statutory lockdowns, or port closures, provided written notice is issued within 72 hours.',
          cleanedText:
            'Clause 7.1 Limitation of Liability: Notwithstanding anything contained in this Agreement, the aggregate liability of either Party arising out of or relating to this Agreement shall not exceed Rs. 18,50,000 (Rupees Eighteen Lakh Fifty Thousand only), except in cases of fraud or wilful misconduct.\nClause 9.3 Optional Cold-Chain Storage: Supplier may elect optional temperature-controlled warehousing as an optional service upon separate written purchase order; neither Party is obligated to procure cold-chain storage under this Agreement.\nClause 12.1 Force Majeure: Neither Party shall be liable for delay caused by floods, statutory lockdowns, or port closures, provided written notice is issued within 72 hours.',
          suppressedNoiseNotes: ['Removed repeated header: CONFIDENTIAL — PAGE 2 OF 3'],
          coordinates: [
            {
              text: 'shall not exceed Rs. 18,50,000 (Rupees Eighteen Lakh Fifty Thousand only)',
              x: 0.08,
              y: 0.18,
              w: 0.84,
              h: 0.08,
            },
          ],
          clauses: [
            {
              clauseRef: 'Clause 7.1',
              sectionHeading: 'Limitation of Liability',
              cleanedText:
                'Notwithstanding anything contained in this Agreement, the aggregate liability of either Party arising out of or relating to this Agreement shall not exceed Rs. 18,50,000 (Rupees Eighteen Lakh Fifty Thousand only), except in cases of fraud or wilful misconduct.',
            },
            {
              clauseRef: 'Clause 9.3',
              sectionHeading: 'Optional Cold-Chain Storage',
              cleanedText:
                'Supplier may elect optional temperature-controlled warehousing as an optional service upon separate written purchase order; neither Party is obligated to procure cold-chain storage under this Agreement.',
            },
            {
              clauseRef: 'Clause 12.1',
              sectionHeading: 'Force Majeure',
              cleanedText:
                'Neither Party shall be liable for delay caused by floods, statutory lockdowns, or port closures, provided written notice is issued within 72 hours.',
            },
          ],
        },
        {
          pageNumber: 3,
          rawText:
            'DRAFT WATERMARK // DRAFT WATERMARK // DO NOT DISTRIBUTE\nSCANNED ADDENDUM — ANNEXURE B (NOISY SCAN)\nClause 11.4 Express Air-Freight Surcharge: Proposed annual retainer fee is Rs. ________ [PRICE NOT STATED].\nTarget dispatch SLA (non-binding target): 96% on-time arrival.\nHandwritten margin note (blurred): "revised estimate [REVIEW: Rs. 4,20,000 or Rs. 4,80,000?] — confirm with accounts"\nSignature block for Supplier: ___________________ (unsigned)\nSignature block for Carrier: ___________________ (unsigned)\n/// broken stamp artifact: #49-ZX ///',
          cleanedText:
            'SCANNED ADDENDUM — ANNEXURE B\nClause 11.4 Express Air-Freight Surcharge: Proposed annual retainer fee is [PRICE NOT STATED].\nTarget dispatch SLA (non-binding target): 96% on-time arrival.\nMargin note flagged for review: revised estimate [REVIEW: Rs. 4,20,000 or Rs. 4,80,000?] — confirm with accounts.\nExecution status: Both signature blocks appear blank/unsigned; execution is not verified.',
          ocrUsed: true,
          ocrConfidence: 0.64,
          suppressedNoiseNotes: [
            'Suppressed watermark: DRAFT WATERMARK // DO NOT DISTRIBUTE',
            'Suppressed broken stamp fragment: /// broken stamp artifact: #49-ZX ///',
          ],
          reviewFlags: [
            'Blank pricing field in Clause 11.4 — do not guess or fill in a price.',
            'Uncertain handwritten amount: Rs. 4,20,000 or Rs. 4,80,000? Verify against original hard copy.',
            'Signature blocks on Annexure B are blank — do not infer signed execution.',
          ],
          coordinates: [
            {
              text: '[REVIEW: Rs. 4,20,000 or Rs. 4,80,000?]',
              x: 0.14,
              y: 0.56,
              w: 0.68,
              h: 0.09,
              uncertain: true,
            },
          ],
          clauses: [
            {
              clauseRef: 'Clause 11.4',
              sectionHeading: 'Scanned Addendum Annexure B (Unsigned Proposal)',
              cleanedText:
                'Proposed annual retainer fee is [PRICE NOT STATED]. Target dispatch SLA (non-binding target): 96% on-time arrival. Margin note flagged for review: [REVIEW: Rs. 4,20,000 or Rs. 4,80,000?] — confirm with accounts. Both signature blocks appear blank/unsigned; execution is not verified.',
            },
          ],
        },
      ],
    },
    {
      key: 'amendment',
      title: 'Amendment Letter — 14 Feb 2025',
      fileName: 'Amendment_Letter_14_Feb_2025.pdf',
      mimeType: 'application/pdf',
      docType: 'Correspondence',
      collectionId: colContracts.id,
      documentDate: '2025-02-14',
      tags: ['contradiction', 'payment-terms', '60-days', 'unsigned'],
      signatureVerified: false,
      pages: [
        {
          pageNumber: 1,
          rawText:
            'LETTERHEAD — DECCAN LOGISTICS LLP\nDate: 14 February 2025\nRe: Proposed Modification to Clause 4.2 Payment Terms\nDear Mehta Precision Team, Following our review call, we propose extending invoice settlement under Clause 4.2 from thirty (30) days to sixty (60) calendar days effective for Q1 2025 shipments, subject to mutual written countersignature.\nCold-chain storage remains optional and billed separately only if requested.\nCountersignature line (Mehta Precision): ____________________ [UNVERIFIED — NO SIGNATURE PRESENT]',
          cleanedText:
            'Date: 14 February 2025\nRe: Proposed Modification to Clause 4.2 Payment Terms\nFollowing our review call, we propose extending invoice settlement under Clause 4.2 from thirty (30) days to sixty (60) calendar days effective for Q1 2025 shipments, subject to mutual written countersignature.\nCold-chain storage remains optional and billed separately only if requested.\nCountersignature status: [UNVERIFIED — NO SIGNATURE PRESENT].',
          reviewFlags: ['Proposal only — countersignature line for Mehta Precision is blank.'],
          coordinates: [
            {
              text: 'from thirty (30) days to sixty (60) calendar days',
              x: 0.1,
              y: 0.34,
              w: 0.78,
              h: 0.08,
            },
          ],
          clauses: [
            {
              clauseRef: 'Para 1',
              sectionHeading: 'Proposed 60-Day Payment Term',
              cleanedText:
                'Deccan Logistics proposes extending invoice settlement under Clause 4.2 from thirty (30) days to sixty (60) calendar days effective for Q1 2025 shipments, subject to mutual written countersignature. Countersignature status: [UNVERIFIED — NO SIGNATURE PRESENT].',
            },
          ],
        },
      ],
    },
    {
      key: 'notice',
      title: 'Legal Notice by Mehta Precision (03 Mar 2025)',
      fileName: 'Legal_Notice_Mehta_03_Mar_2025.pdf',
      mimeType: 'application/pdf',
      docType: 'Case Record',
      collectionId: colPleadings.id,
      documentDate: '2025-03-03',
      tags: ['allegation', 'legal-notice', 'contradiction', 'claim-amount'],
      signatureVerified: true,
      pages: [
        {
          pageNumber: 1,
          rawText:
            'ADVOCATE LEGAL NOTICE\nDate: 03 March 2025\nOn behalf of Mehta Precision Components Pvt. Ltd., we allege that Deccan Logistics LLP has defaulted on unpaid invoices and ancillary charges totaling Rs. 24,60,000.\nWe further assert that Annexure B (Express Air-Freight Surcharge) was duly signed on 10 January 2025 and that payment remains strictly due within 30 days under Clause 4.2.\nDemand: Pay Rs. 24,60,000 within 15 days or face arbitration proceedings under the Arbitration and Conciliation Act, 1996.',
          cleanedText:
            'Date: 03 March 2025\nOn behalf of Mehta Precision Components Pvt. Ltd., we allege that Deccan Logistics LLP has defaulted on unpaid invoices and ancillary charges totaling Rs. 24,60,000.\nWe further assert that Annexure B (Express Air-Freight Surcharge) was duly signed on 10 January 2025 and that payment remains strictly due within 30 days under Clause 4.2.\nDemand: Pay Rs. 24,60,000 within 15 days or face arbitration proceedings under the Arbitration and Conciliation Act, 1996.',
          coordinates: [
            {
              text: 'unpaid invoices and ancillary charges totaling Rs. 24,60,000',
              x: 0.08,
              y: 0.28,
              w: 0.8,
              h: 0.08,
            },
          ],
          clauses: [
            {
              clauseRef: 'Demand Notice Para 2–3',
              sectionHeading: 'Allegations of Default and Signed Addendum',
              cleanedText:
                'Mehta Precision alleges Deccan Logistics LLP defaulted on unpaid invoices and ancillary charges totaling Rs. 24,60,000. It further asserts that Annexure B (Express Air-Freight Surcharge) was duly signed on 10 January 2025 and that payment remains strictly due within 30 days under Clause 4.2. (Note: Notice is an allegation, not an adjudicated finding.)',
            },
          ],
        },
      ],
    },
    {
      key: 'reply',
      title: 'Reply Notice by Deccan Logistics (19 Mar 2025)',
      fileName: 'Reply_Notice_Deccan_19_Mar_2025.pdf',
      mimeType: 'application/pdf',
      docType: 'Case Record',
      collectionId: colPleadings.id,
      documentDate: '2025-03-19',
      tags: ['reply', 'allegation', 'force-majeure', 'set-off'],
      signatureVerified: true,
      pages: [
        {
          pageNumber: 1,
          rawText:
            'REPLY TO LEGAL NOTICE\nDate: 19 March 2025\nDeccan Logistics LLP denies all liability for Rs. 24,60,000 and asserts Clause 7.1 caps any aggregate liability at Rs. 18,50,000.\nWe further allege that consignment #DL-884 suffered water damage worth Rs. 6,10,000 due to monsoon port flooding in August 2024, excusing delay under Clause 12.1 Force Majeure.\nWe deny executing Annexure B and state the price was never agreed.',
          cleanedText:
            'Date: 19 March 2025\nDeccan Logistics LLP denies all liability for Rs. 24,60,000 and asserts Clause 7.1 caps any aggregate liability at Rs. 18,50,000.\nWe further allege that consignment #DL-884 suffered water damage worth Rs. 6,10,000 due to monsoon port flooding in August 2024, excusing delay under Clause 12.1 Force Majeure.\nWe deny executing Annexure B and state the price was never agreed.',
          coordinates: [
            {
              text: 'asserts Clause 7.1 caps any aggregate liability at Rs. 18,50,000',
              x: 0.08,
              y: 0.25,
              w: 0.84,
              h: 0.08,
            },
          ],
          clauses: [
            {
              clauseRef: 'Reply Para 1–3',
              sectionHeading: 'Denial of Liability, Cap, and Force Majeure',
              cleanedText:
                'Deccan Logistics LLP denies all liability for Rs. 24,60,000 and asserts Clause 7.1 caps any aggregate liability at Rs. 18,50,000. It alleges consignment #DL-884 suffered water damage worth Rs. 6,10,000 due to monsoon port flooding in August 2024, excusing delay under Clause 12.1 Force Majeure. It denies executing Annexure B and states the price was never agreed.',
            },
          ],
        },
      ],
    },
    {
      key: 'ica',
      title: 'Indian Contract Act, 1872 — Sections 56, 73 & 74',
      fileName: 'Indian_Contract_Act_1872_Excerpts.txt',
      mimeType: 'text/plain',
      docType: 'Legislation',
      collectionId: colStatutes.id,
      documentDate: '1872-09-01',
      tags: ['statute', 'india', 'contract-act', 'damages', 'frustration'],
      signatureVerified: true,
      pages: [
        {
          pageNumber: 1,
          rawText:
            'Section 56 — Agreement to do impossible act: A contract to do an act which, after the contract is made, becomes impossible, or, by reason of some event which the promisor could not prevent, unlawful, becomes void when the act becomes impossible or unlawful.\nSection 73 — Compensation for loss or damage caused by breach of contract: When a contract has been broken, the party who suffers by such breach is entitled to receive compensation for any loss or damage caused to him thereby, which naturally arose in the usual course of things from such breach; provided that compensation is not to be given for any remote and indirect loss or damage sustained by reason of the breach.\nSection 74 — Compensation for breach of contract where penalty stipulated for: When a contract has been broken, if a sum is named in the contract as the amount to be paid in case of such breach, the party complaining of the breach is entitled to receive reasonable compensation not exceeding the amount so named.',
          cleanedText:
            'Section 56 — Agreement to do impossible act: A contract to do an act which, after the contract is made, becomes impossible, or, by reason of some event which the promisor could not prevent, unlawful, becomes void when the act becomes impossible or unlawful.\nSection 73 — Compensation for loss or damage caused by breach of contract: When a contract has been broken, the party who suffers by such breach is entitled to receive compensation for any loss or damage caused to him thereby, which naturally arose in the usual course of things from such breach; provided that compensation is not to be given for any remote and indirect loss or damage sustained by reason of the breach.\nSection 74 — Compensation for breach of contract where penalty stipulated for: When a contract has been broken, if a sum is named in the contract as the amount to be paid in case of such breach, the party complaining of the breach is entitled to receive reasonable compensation not exceeding the amount so named.',
          clauses: [
            {
              clauseRef: 'Section 56',
              sectionHeading: 'Supervening Impossibility / Frustration',
              cleanedText:
                'A contract to do an act which, after the contract is made, becomes impossible, or, by reason of some event which the promisor could not prevent, unlawful, becomes void when the act becomes impossible or unlawful.',
            },
            {
              clauseRef: 'Section 73',
              sectionHeading: 'Compensation for Breach (Direct Loss Only)',
              cleanedText:
                'The party who suffers by such breach is entitled to receive compensation for any loss or damage which naturally arose in the usual course of things from such breach; provided that compensation is not to be given for any remote and indirect loss or damage sustained by reason of the breach.',
            },
            {
              clauseRef: 'Section 74',
              sectionHeading: 'Liquidated Damages & Statutory Cap',
              cleanedText:
                'If a sum is named in the contract as the amount to be paid in case of such breach, the party complaining of the breach is entitled to receive reasonable compensation not exceeding the amount so named.',
            },
          ],
        },
      ],
    },
    {
      key: 'transcript',
      title: 'Client Intake Call Transcript (Audio)',
      fileName: 'Client_Call_Recording_28_Feb_2025.mp3',
      mimeType: 'audio/mpeg',
      docType: 'Transcript',
      collectionId: colPleadings.id,
      documentDate: '2025-02-28',
      tags: ['audio', 'transcript', 'timestamps', 'notice-gap'],
      signatureVerified: false,
      pages: [
        {
          pageNumber: 1,
          rawText:
            '[00:00:14] Accounts Manager (Mehta): We never received the 72-hour written Force Majeure notice for the August flooding until November.\n[00:01:42] Counsel: Did either director sign Annexure B for the air-freight surcharge?\n[00:01:55] Accounts Manager (Mehta): We circulated a PDF draft in January, but the final signed copy has not been located in our register.\n[00:03:08] Operations Lead (Mehta): Cold-chain warehousing was only optional — we never issued a separate purchase order for it.',
          cleanedText:
            '[00:00:14] Accounts Manager (Mehta): We never received the 72-hour written Force Majeure notice for the August flooding until November.\n[00:01:42] Counsel: Did either director sign Annexure B for the air-freight surcharge?\n[00:01:55] Accounts Manager (Mehta): We circulated a PDF draft in January, but the final signed copy has not been located in our register.\n[00:03:08] Operations Lead (Mehta): Cold-chain warehousing was only optional — we never issued a separate purchase order for it.',
          clauses: [
            {
              clauseRef: '00:00:14',
              sectionHeading: 'Force Majeure Notice Delay',
              timestampStart: '00:00:14',
              timestampEnd: '00:00:38',
              cleanedText:
                'Accounts Manager (Mehta): We never received the 72-hour written Force Majeure notice for the August flooding until November.',
            },
            {
              clauseRef: '00:01:42',
              sectionHeading: 'Missing Signed Copy of Annexure B',
              timestampStart: '00:01:42',
              timestampEnd: '00:02:18',
              cleanedText:
                'Counsel asked whether either director signed Annexure B. Accounts Manager (Mehta): We circulated a PDF draft in January, but the final signed copy has not been located in our register.',
            },
            {
              clauseRef: '00:03:08',
              sectionHeading: 'Optional Cold-Chain Service Confirmation',
              timestampStart: '00:03:08',
              timestampEnd: '00:03:30',
              cleanedText:
                'Operations Lead (Mehta): Cold-chain warehousing was only optional — we never issued a separate purchase order for it.',
            },
          ],
        },
      ],
    },
    {
      key: 'gazette',
      title: 'Web Snapshot — Commercial Courts Pre-Institution Mediation Note',
      fileName: 'Web_Snapshot_Mediation_Note.txt',
      mimeType: 'text/plain',
      docType: 'Web Snapshot',
      collectionId: colStatutes.id,
      documentDate: '2025-01-12',
      sourceUrl: 'https://example.org/sample-commercial-courts-mediation-note',
      tags: ['web-snapshot', 'mediation', 'section-12a'],
      signatureVerified: true,
      pages: [
        {
          pageNumber: 1,
          rawText:
            'FICTIONAL PUBLIC WEB SNAPSHOT (v2 Approved)\nSection 12A — Commercial Courts Act, 2015: A suit which does not contemplate any urgent interim relief shall not be instituted unless the plaintiff exhausts the remedy of pre-institution mediation in accordance with the prescribed rules.\nNote: Urgent interim relief applications are exempt from the pre-institution mediation prerequisite.',
          cleanedText:
            'Section 12A — Commercial Courts Act, 2015: A suit which does not contemplate any urgent interim relief shall not be instituted unless the plaintiff exhausts the remedy of pre-institution mediation in accordance with the prescribed rules.\nNote: Urgent interim relief applications are exempt from the pre-institution mediation prerequisite.',
          clauses: [
            {
              clauseRef: 'Section 12A',
              sectionHeading: 'Pre-Institution Mediation Requirement',
              cleanedText:
                'A suit which does not contemplate any urgent interim relief shall not be instituted unless the plaintiff exhausts the remedy of pre-institution mediation in accordance with the prescribed rules. Urgent interim relief applications are exempt.',
            },
          ],
        },
      ],
    },
    {
      key: 'ledger',
      title: 'Invoice Reconciliation Sheet (Sample CSV)',
      fileName: 'Invoice_Reconciliation_2024_2025.csv',
      mimeType: 'text/csv',
      docType: 'Spreadsheet',
      collectionId: colPleadings.id,
      documentDate: '2025-03-01',
      tags: ['invoices', 'ledger', 'amounts'],
      signatureVerified: false,
      pages: [
        {
          pageNumber: 1,
          rawText:
            'Invoice,Date,Amount_INR,Status,Notes\nINV-101,2024-09-10,720000,Unpaid,30-day term\nINV-102,2024-10-15,690000,Unpaid,30-day term\nINV-103,2024-11-20,440000,Unpaid,Disputed moisture damage\nANNEX-B,2025-01-10,610000,Unverified,Marked as Annexure B air-freight surcharge — no signed PO attached',
          cleanedText:
            'Invoice Reconciliation Summary:\n• INV-101 (2024-09-10): Rs. 7,20,000 — Unpaid (30-day term)\n• INV-102 (2024-10-15): Rs. 6,90,000 — Unpaid (30-day term)\n• INV-103 (2024-11-20): Rs. 4,40,000 — Unpaid (Disputed moisture damage)\n• ANNEX-B (2025-01-10): Rs. 6,10,000 — Unverified (No signed PO attached; conflicts with blank price in Annexure B scan)',
          clauses: [
            {
              clauseRef: 'Rows 1–4',
              sectionHeading: 'Invoice Totals & Unverified Annexure B Line',
              cleanedText:
                'Base invoices INV-101 (Rs. 7,20,000), INV-102 (Rs. 6,90,000), and INV-103 (Rs. 4,40,000) total Rs. 18,50,000. Separate line ANNEX-B (Rs. 6,10,000) is marked Unverified with no signed PO attached, bringing the disputed total to Rs. 24,60,000.',
            },
          ],
        },
      ],
    },
  ];

  const documents: LegalDocument[] = [];
  const pages: DocumentPage[] = [];
  const versions: DocumentVersion[] = [];
  const chunks: DocumentChunk[] = [];

  for (const spec of docSpecs) {
    const docId = `${caseId}-doc-${spec.key}`;
    const combinedRaw = spec.pages.map((p) => p.rawText).join('\n\n');
    const docHash = hash(combinedRaw);
    const hasUncertain = spec.pages.some(
      (p) => (p.reviewFlags && p.reviewFlags.length > 0) || findUncertainTokens(p.cleanedText).length > 0
    );

    documents.push({
      id: docId,
      caseId,
      collectionId: spec.collectionId,
      uploadedBy: ownerId,
      title: spec.title,
      fileName: spec.fileName,
      mimeType: spec.mimeType,
      sizeBytes: Buffer.byteLength(combinedRaw, 'utf8'),
      hasBinaryFile: false,
      docType: spec.docType,
      jurisdiction: 'India — Maharashtra',
      documentDate: spec.documentDate,
      sourceUrl: spec.sourceUrl,
      tags: spec.tags,
      sha256Hash: docHash,
      versionNumber: 1,
      status: 'ready',
      progressPct: 100,
      pageCount: spec.pages.length,
      hasUncertainFields: hasUncertain,
      signatureVerified: spec.signatureVerified,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    versions.push({
      id: `${docId}-v1`,
      documentId: docId,
      versionNumber: 1,
      changeNote: 'Initial sample case ingestion',
      rawTextSnapshot: combinedRaw,
      createdAt: now,
    });

    for (const p of spec.pages) {
      pages.push({
        id: `${docId}-p${p.pageNumber}`,
        documentId: docId,
        caseId,
        versionNumber: 1,
        pageNumber: p.pageNumber,
        rawText: p.rawText,
        cleanedText: p.cleanedText,
        ocrUsed: Boolean(p.ocrUsed),
        ocrConfidence: p.ocrConfidence,
        suppressedNoiseNotes: p.suppressedNoiseNotes || [],
        reviewFlags: p.reviewFlags || [],
        coordinates: p.coordinates || [],
      });

      p.clauses.forEach((cl, idx) => {
        const evidenceId = `EV-${spec.key.toUpperCase()}-P${p.pageNumber}-C${idx + 1}`;
        const charStart = p.cleanedText.indexOf(cl.cleanedText.slice(0, 40));
        chunks.push({
          id: `${docId}-ch-${p.pageNumber}-${idx + 1}`,
          evidenceId,
          documentId: docId,
          caseId,
          versionNumber: 1,
          pageNumber: p.pageNumber,
          clauseRef: cl.clauseRef,
          sectionHeading: cl.sectionHeading,
          timestampStart: cl.timestampStart,
          timestampEnd: cl.timestampEnd,
          charStart: charStart >= 0 ? charStart : 0,
          charEnd: charStart >= 0 ? charStart + cl.cleanedText.length : cl.cleanedText.length,
          rawExcerpt: cl.cleanedText,
          cleanedText: cl.cleanedText,
          documentDate: spec.documentDate,
          jurisdiction: 'India — Maharashtra',
          docType: spec.docType,
          hasExceptionOrNegation: hasExceptionOrNegation(cl.cleanedText),
          uncertainTokens: findUncertainTokens(cl.cleanedText),
        });
      });
    }
  }

  const webSourceId = `${caseId}-ws-mediation`;
  const webSources: WebSource[] = [
    {
      id: webSourceId,
      caseId,
      url: 'https://example.org/sample-commercial-courts-mediation-note',
      title: 'Commercial Courts Pre-Institution Mediation Note (Sample)',
      isSitemap: false,
      refreshIntervalHours: 168,
      lastCheckedAt: now,
      approvalStatus: 'approved',
      activeVersion: 2,
      documentId: `${caseId}-doc-gazette`,
      createdAt: now,
    },
  ];

  const v1Text =
    'Section 12A — Commercial Courts Act, 2015: Parties should attempt mediation before filing a commercial suit.';
  const v2Text =
    'Section 12A — Commercial Courts Act, 2015: A suit which does not contemplate any urgent interim relief shall not be instituted unless the plaintiff exhausts the remedy of pre-institution mediation in accordance with the prescribed rules.\nNote: Urgent interim relief applications are exempt from the pre-institution mediation prerequisite.';

  const webSnapshots: WebSnapshot[] = [
    {
      id: `${webSourceId}-snap-1`,
      webSourceId,
      versionNumber: 1,
      contentHash: hash(v1Text),
      extractedText: v1Text,
      diffSummary: 'Initial snapshot captured.',
      fetchedAt: '2025-01-05T10:00:00.000Z',
    },
    {
      id: `${webSourceId}-snap-2`,
      webSourceId,
      versionNumber: 2,
      contentHash: hash(v2Text),
      extractedText: v2Text,
      diffSummary: '+2 line(s) added, -1 line(s) removed — clarified mandatory bar & urgent interim relief exemption.',
      fetchedAt: '2025-01-12T10:00:00.000Z',
    },
  ];

  const templates: PromptTemplate[] = [
    {
      id: `${caseId}-tpl-1`,
      caseId,
      userId: ownerId,
      name: 'Indian Contract Breach Checklist',
      category: 'Agreement Review',
      promptInstructions:
        'Audit formation, payment timelines, liability caps, force majeure notice deadlines, optional services, and unsigned addenda. Distinguish obligations from proposals and flag missing prices.',
      createdAt: now,
    },
    {
      id: `${caseId}-tpl-2`,
      caseId,
      userId: ownerId,
      name: 'Law Student Case Brief (IRAC)',
      category: 'Student Study',
      promptInstructions:
        'Explain the dispute in plain language using Issue, Rule (cite Indian Contract Act sections from sources), Application (separate allegations from undisputed facts), and Conclusion without predicting a win.',
      createdAt: now,
    },
  ];

  return {
    legalCase,
    collections: [colContracts, colPleadings, colStatutes],
    documents,
    pages,
    versions,
    chunks,
    webSources,
    webSnapshots,
    templates,
  };
}
