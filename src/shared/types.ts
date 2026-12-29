export type SupportedLanguage = 'en' | 'hi' | 'hinglish';

export type DocType =
  | 'Agreement'
  | 'Legislation'
  | 'Judgment'
  | 'Case Record'
  | 'Correspondence'
  | 'Web Snapshot'
  | 'Transcript'
  | 'Spreadsheet';

export type DocStatus =
  | 'uploaded'
  | 'extracting'
  | 'ocr_review'
  | 'chunking'
  | 'embedding'
  | 'ready'
  | 'failed'
  | 'disabled';

export type ClaimCategory =
  | 'allegation'
  | 'finding'
  | 'obligation'
  | 'optional_service'
  | 'target'
  | 'proposal'
  | 'statute'
  | 'fact';

export type ResearchMode =
  | 'research'
  | 'agreement_review'
  | 'risk_audit'
  | 'student_explain'
  | 'timeline'
  | 'opposing_arguments';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'lawyer' | 'student' | 'researcher' | 'admin';
  preferredLanguage: SupportedLanguage;
  selectedModel: string;
  emailConfirmed: boolean;
  createdAt: string;
}

export interface LegalCase {
  id: string;
  ownerId: string;
  memberIds: string[];
  title: string;
  courtOrForum: string;
  jurisdiction: string;
  matterType: string;
  referenceNumber: string;
  summary: string;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
  documentCount?: number;
}

export interface DocCollection {
  id: string;
  caseId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface BoundingRegion {
  text: string;
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
  uncertain?: boolean;
}

export interface DocumentPage {
  id: string;
  documentId: string;
  caseId: string;
  versionNumber: number;
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  ocrUsed: boolean;
  ocrConfidence?: number;
  suppressedNoiseNotes: string[];
  reviewFlags: string[];
  coordinates: BoundingRegion[];
}

export interface DocumentVersion {
  id: string;
  documentId: string;
  versionNumber: number;
  changeNote: string;
  rawTextSnapshot: string;
  createdAt: string;
}

export interface DocumentChunk {
  id: string;
  evidenceId: string;
  documentId: string;
  caseId: string;
  versionNumber: number;
  pageNumber: number;
  clauseRef?: string;
  sectionHeading?: string;
  timestampStart?: string;
  timestampEnd?: string;
  charStart?: number;
  charEnd?: number;
  rawExcerpt: string;
  cleanedText: string;
  documentDate?: string;
  jurisdiction: string;
  docType: DocType;
  hasExceptionOrNegation: boolean;
  uncertainTokens: string[];
  embedding?: number[];
}

export interface LegalDocument {
  id: string;
  caseId: string;
  collectionId?: string;
  uploadedBy: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  hasBinaryFile: boolean;
  docType: DocType;
  jurisdiction: string;
  documentDate?: string;
  sourceUrl?: string;
  tags: string[];
  sha256Hash: string;
  duplicateOf?: string;
  versionNumber: number;
  status: DocStatus;
  progressPct: number;
  errorMessage?: string;
  pageCount: number;
  hasUncertainFields: boolean;
  signatureVerified: boolean;
  isDeleted: boolean;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IngestionJob {
  id: string;
  documentId: string;
  caseId: string;
  stage: 'queued' | 'extracting' | 'ocr_review' | 'chunking' | 'embedding' | 'completed' | 'failed';
  attempts: number;
  maxAttempts: number;
  batchCursor: number;
  batchTotal: number;
  progressPct: number;
  lastError?: string;
  nextRunAt: string;
  updatedAt: string;
}

export interface VerifiedClaim {
  id: string;
  text: string;
  category: ClaimCategory;
  evidenceId: string;
  documentId: string;
  documentTitle: string;
  docType: DocType;
  documentVersion: number;
  pageNumber: number;
  clauseRef?: string;
  quote: string;
  charStart?: number;
  charEnd?: number;
  timestampStart?: string;
  sourceUrl?: string;
  uncertainty?: string;
  precisionAvailable: boolean;
  coordinates?: BoundingRegion[];
  verificationStatus: 'verified' | 'partial_quote';
}

export interface OmittedClaim {
  text: string;
  evidenceId?: string;
  reason: string;
}

export interface StructuredSection {
  heading: string;
  type: 'prose' | 'list' | 'table';
  body?: string;
  items?: string[];
  tableHeaders?: string[];
  tableRows?: string[][];
}

export interface StructuredLegalResponse {
  greeting: string;
  directAnswer: string;
  sections: StructuredSection[];
  contraryEvidenceNotes: string[];
  gapsAndUncertainties: string[];
  suggestedFollowUps: string[];
}

export interface ChatMessage {
  id: string;
  threadId: string;
  caseId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  structuredPayload?: StructuredLegalResponse;
  verifiedClaims: VerifiedClaim[];
  omittedClaims: OmittedClaim[];
  gapsAndUncertainties: string[];
  modelUsed?: string;
  sourceMode: 'gemini' | 'local_search';
  retriedVerification?: boolean;
  createdAt: string;
}

export interface ResearchThread {
  id: string;
  caseId: string;
  userId: string;
  title: string;
  selectedSourceIds: string[];
  mode: ResearchMode;
  language: SupportedLanguage;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface SavedAnswer {
  id: string;
  caseId: string;
  threadId?: string;
  messageId?: string;
  userId: string;
  title: string;
  content: string;
  citations: VerifiedClaim[];
  tags: string[];
  createdAt: string;
}

export interface WebSnapshot {
  id: string;
  webSourceId: string;
  versionNumber: number;
  contentHash: string;
  extractedText: string;
  diffSummary: string;
  fetchedAt: string;
}

export interface WebSource {
  id: string;
  caseId: string;
  url: string;
  title: string;
  isSitemap: boolean;
  refreshIntervalHours: number;
  lastCheckedAt?: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  activeVersion: number;
  documentId?: string;
  createdAt: string;
  snapshots?: WebSnapshot[];
}

export interface PromptTemplate {
  id: string;
  caseId?: string;
  userId: string;
  name: string;
  category: string;
  promptInstructions: string;
  createdAt: string;
}

export interface ExportRecord {
  id: string;
  caseId: string;
  userId: string;
  title: string;
  format: 'pdf' | 'docx';
  citationCount: number;
  createdAt: string;
  downloadUrl: string;
}

export interface ModelOption {
  id: string;
  label: string;
  tier: 'standard' | 'paid' | 'specialized';
  description: string;
  recommended?: boolean;
}

export interface SystemStatus {
  databaseMode: 'supabase' | 'local_sandbox';
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
  siteUrl: string;
  availableModels: ModelOption[];
  activeModel: string;
  storagePrivate: boolean;
}

export interface CitationViewerTarget {
  documentId: string;
  documentTitle: string;
  pageNumber: number;
  quote: string;
  evidenceId?: string;
  clauseRef?: string;
  timestampStart?: string;
  sourceUrl?: string;
  coordinates?: BoundingRegion[];
  precisionAvailable: boolean;
  uncertainty?: string;
}
