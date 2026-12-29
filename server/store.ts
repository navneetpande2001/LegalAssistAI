import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ENV, isSupabaseConfigured } from './config';
import { buildFictionalSampleCase } from './sampleCase';
import type {
  ChatMessage,
  DocCollection,
  DocumentChunk,
  DocumentPage,
  DocumentVersion,
  ExportRecord,
  IngestionJob,
  LegalCase,
  LegalDocument,
  PromptTemplate,
  ResearchThread,
  SavedAnswer,
  SupportedLanguage,
  UserProfile,
  WebSnapshot,
  WebSource,
} from '../src/shared/types';

interface StoredUser {
  profile: UserProfile;
  passwordSalt: string;
  passwordHash: string;
  confirmationToken?: string;
  resetToken?: string;
  resetTokenExpiresAt?: string;
}

interface StoredExport {
  record: ExportRecord;
  fileName: string;
}

interface DatabaseSchema {
  users: Record<string, StoredUser>;
  cases: Record<string, LegalCase>;
  collections: Record<string, DocCollection>;
  documents: Record<string, LegalDocument>;
  pages: Record<string, DocumentPage>;
  versions: Record<string, DocumentVersion>;
  chunks: Record<string, DocumentChunk>;
  jobs: Record<string, IngestionJob>;
  threads: Record<string, ResearchThread>;
  messages: Record<string, ChatMessage>;
  savedAnswers: Record<string, SavedAnswer>;
  webSources: Record<string, WebSource>;
  webSnapshots: Record<string, WebSnapshot>;
  templates: Record<string, PromptTemplate>;
  exports: Record<string, StoredExport>;
}

const DATA_ROOT = path.resolve(process.cwd(), '.data');
const UPLOAD_ROOT = path.resolve(DATA_ROOT, 'uploads');
const EXPORT_ROOT = path.resolve(DATA_ROOT, 'exports');
const STORE_FILE = path.resolve(DATA_ROOT, 'legalassist-store.json');

function ensureDirs(): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
  fs.mkdirSync(EXPORT_ROOT, { recursive: true });
}

export function resolveSafeSubpath(baseDir: string, fileName: string): string {
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(baseDir, safeName);
  const baseWithSep = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
  if (!resolved.startsWith(baseWithSep)) {
    throw new Error('Invalid file path rejected.');
  }
  return resolved;
}

function emptyDb(): DatabaseSchema {
  return {
    users: {},
    cases: {},
    collections: {},
    documents: {},
    pages: {},
    versions: {},
    chunks: {},
    jobs: {},
    threads: {},
    messages: {},
    savedAnswers: {},
    webSources: {},
    webSnapshots: {},
    templates: {},
    exports: {},
  };
}

let db: DatabaseSchema = emptyDb();
let loaded = false;

export function loadStore(): void {
  if (loaded) return;
  ensureDirs();
  if (fs.existsSync(STORE_FILE)) {
    try {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      db = { ...emptyDb(), ...parsed };
    } catch {
      db = emptyDb();
    }
  }
  loaded = true;
}

export function saveStore(): void {
  ensureDirs();
  const tmpFile = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

export function getDb(): DatabaseSchema {
  loadStore();
  return db;
}

// Supabase bridge (activated only when all 3 Supabase env vars are configured)
let supabaseAdmin: SupabaseClient | null = null;
export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!supabaseAdmin) {
    supabaseAdmin = createClient(ENV.supabaseUrl, ENV.supabaseSecretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return supabaseAdmin;
}

// Password hashing via scrypt + constant-time verify
export function hashPassword(password: string, existingSalt?: string): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const candidate = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(storedHash, 'hex');
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

// HMAC-signed tokens for persistent sessions & expiring private download links
export function signToken(payload: Record<string, unknown>, ttlSeconds: number): string {
  const body = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', ENV.sessionSecret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedToken<T extends Record<string, unknown>>(token: string): T | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', ENV.sessionSecret).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T & { exp?: number };
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function seedSampleCaseForUser(userId: string): LegalCase {
  const store = getDb();
  const existing = Object.values(store.cases).find(
    (c) => c.ownerId === userId && c.isSample
  );
  if (existing) return existing;

  const bundle = buildFictionalSampleCase(userId);
  store.cases[bundle.legalCase.id] = bundle.legalCase;
  for (const col of bundle.collections) store.collections[col.id] = col;
  for (const doc of bundle.documents) store.documents[doc.id] = doc;
  for (const page of bundle.pages) store.pages[page.id] = page;
  for (const ver of bundle.versions) store.versions[ver.id] = ver;
  for (const ch of bundle.chunks) store.chunks[ch.id] = ch;
  for (const ws of bundle.webSources) store.webSources[ws.id] = ws;
  for (const snap of bundle.webSnapshots) store.webSnapshots[snap.id] = snap;
  for (const tpl of bundle.templates) store.templates[tpl.id] = tpl;

  // Seed one welcoming research thread referencing the sample docs
  const threadId = `thr-welcome-${userId.slice(0, 8)}`;
  if (!store.threads[threadId]) {
    store.threads[threadId] = {
      id: threadId,
      caseId: bundle.legalCase.id,
      userId,
      title: 'Contradictions & Unsigned Addendum Check',
      selectedSourceIds: bundle.documents.map((d) => d.id),
      mode: 'research',
      language: 'en',
      createdAt: bundle.legalCase.createdAt,
      updatedAt: bundle.legalCase.updatedAt,
    };
  }

  saveStore();
  return bundle.legalCase;
}

export function createUserAccount(params: {
  email: string;
  password: string;
  fullName: string;
  role: UserProfile['role'];
  preferredLanguage?: SupportedLanguage;
  emailConfirmed?: boolean;
}): { profile: UserProfile; confirmationToken: string } {
  const store = getDb();
  const normalizedEmail = params.email.trim().toLowerCase();
  const duplicate = Object.values(store.users).find(
    (u) => u.profile.email.toLowerCase() === normalizedEmail
  );
  if (duplicate) {
    throw new Error('An account with this email already exists.');
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const { salt, hash } = hashPassword(params.password);
  const confirmationToken = crypto.randomBytes(20).toString('hex');

  const profile: UserProfile = {
    id,
    email: normalizedEmail,
    fullName: params.fullName.trim() || normalizedEmail.split('@')[0],
    role: params.role || 'researcher',
    preferredLanguage: params.preferredLanguage || 'en',
    selectedModel: 'gemini-helium',
    emailConfirmed: Boolean(params.emailConfirmed),
    createdAt: now,
  };

  store.users[id] = {
    profile,
    passwordSalt: salt,
    passwordHash: hash,
    confirmationToken,
  };

  seedSampleCaseForUser(id);
  saveStore();
  return { profile, confirmationToken };
}

export function saveBinaryUpload(docId: string, ext: string, buffer: Buffer): string {
  ensureDirs();
  const fileName = `${docId}${ext.replace(/[^a-zA-Z0-9.]/g, '')}`;
  const target = resolveSafeSubpath(UPLOAD_ROOT, fileName);
  fs.writeFileSync(target, buffer);
  return fileName;
}

export function readBinaryUpload(docId: string): { buffer: Buffer; fileName: string } | null {
  ensureDirs();
  const files = fs.readdirSync(UPLOAD_ROOT);
  const match = files.find((f) => f.startsWith(`${docId}.`) || f === docId);
  if (!match) return null;
  const target = resolveSafeSubpath(UPLOAD_ROOT, match);
  if (!fs.existsSync(target)) return null;
  return { buffer: fs.readFileSync(target), fileName: match };
}

export function removeBinaryUpload(docId: string): void {
  ensureDirs();
  const files = fs.readdirSync(UPLOAD_ROOT);
  for (const f of files) {
    if (f.startsWith(`${docId}.`) || f === docId) {
      const target = resolveSafeSubpath(UPLOAD_ROOT, f);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
  }
}

export function saveExportBinary(exportId: string, format: 'pdf' | 'docx', buffer: Buffer): string {
  ensureDirs();
  const fileName = `${exportId}.${format}`;
  const target = resolveSafeSubpath(EXPORT_ROOT, fileName);
  fs.writeFileSync(target, buffer);
  return fileName;
}

export function readExportBinary(fileName: string): Buffer | null {
  ensureDirs();
  const target = resolveSafeSubpath(EXPORT_ROOT, fileName);
  if (!fs.existsSync(target)) return null;
  return fs.readFileSync(target);
}

export function assertCaseMember(userId: string, caseId: string): LegalCase {
  const store = getDb();
  const legalCase = store.cases[caseId];
  if (!legalCase || !legalCase.memberIds.includes(userId)) {
    throw Object.assign(new Error('Case not found or access denied.'), { status: 404 });
  }
  return legalCase;
}

export function assertDocumentAccess(userId: string, docId: string): LegalDocument {
  const store = getDb();
  const doc = store.documents[docId];
  if (!doc || doc.isDeleted) {
    throw Object.assign(new Error('Document not found or has been deleted.'), { status: 404 });
  }
  assertCaseMember(userId, doc.caseId);
  return doc;
}

export function purgeDocumentCompletely(userId: string, docId: string): void {
  const store = getDb();
  const doc = store.documents[docId];
  if (!doc) {
    throw Object.assign(new Error('Document not found.'), { status: 404 });
  }
  assertCaseMember(userId, doc.caseId);

  // Immediately disable and purge all derived data
  doc.isDeleted = true;
  doc.status = 'disabled';
  doc.progressPct = 0;
  doc.deletedAt = new Date().toISOString();

  for (const [id, page] of Object.entries(store.pages)) {
    if (page.documentId === docId) delete store.pages[id];
  }
  for (const [id, chunk] of Object.entries(store.chunks)) {
    if (chunk.documentId === docId) delete store.chunks[id];
  }
  for (const [id, ver] of Object.entries(store.versions)) {
    if (ver.documentId === docId) delete store.versions[id];
  }
  for (const [id, job] of Object.entries(store.jobs)) {
    if (job.documentId === docId) delete store.jobs[id];
  }
  for (const thread of Object.values(store.threads)) {
    if (thread.caseId === doc.caseId) {
      thread.selectedSourceIds = thread.selectedSourceIds.filter((sid) => sid !== docId);
    }
  }
  removeBinaryUpload(docId);
  saveStore();
}
