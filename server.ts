import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import path from 'path';
import multer from 'multer';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  ENV,
  MAX_UPLOAD_BYTES,
  SUPPORTED_UPLOAD_MIME_TYPES,
  isGeminiConfigured,
  isSupabaseConfigured,
} from './server/config';
import {
  assertCaseMember,
  assertDocumentAccess,
  createUserAccount,
  getDb,
  getSupabaseAdmin,
  hashPassword,
  loadStore,
  purgeDocumentCompletely,
  readBinaryUpload,
  readExportBinary,
  saveBinaryUpload,
  saveExportBinary,
  saveStore,
  seedSampleCaseForUser,
  signToken,
  verifyPassword,
  verifySignedToken,
} from './server/store';
import {
  LEGAL_MODELS,
  formatGeminiError,
  generateEmbeddingVector,
  generateStructuredLegalAnswer,
  sanitizeModelId,
  testGeminiConnection,
} from './server/gemini';
import { chunkDocumentPages, cleanNoisyText, extractDocumentContent } from './server/extraction';
import {
  buildLocalSearchResponse,
  retrieveHybridEvidence,
  verifyClaimsServerSide,
} from './server/retrieval';
import { computeTextDiffSummary, safeFetchPublicWebPage } from './server/ssrf';
import { generateDocxReport, generatePdfReport } from './server/exports';
import type {
  ChatMessage,
  DocumentPage,
  IngestionJob,
  LegalDocument,
  ResearchMode,
  SupportedLanguage,
  SystemStatus,
  UserProfile,
} from './src/shared/types';

loadStore();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

// Simple cookie parser without extra dependency
function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

const SESSION_COOKIE = 'la_session';

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = isHttps
    ? `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${7 * 86400}`
    : `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}`;
  res.setHeader('Set-Cookie', attrs);
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = isHttps
    ? `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
    : `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  res.setHeader('Set-Cookie', attrs);
}

interface AuthedRequest extends Request {
  user?: UserProfile;
}

async function resolveAuthenticatedUser(req: Request): Promise<UserProfile | null> {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = bearer || cookies[SESSION_COOKIE] || '';
  if (!token) return null;

  // Verify Supabase JWT if Supabase is configured and token looks like a Supabase JWT
  const supabase = getSupabaseAdmin();
  if (supabase && bearer.split('.').length === 3) {
    try {
      const { data, error } = await supabase.auth.getUser(bearer);
      if (!error && data?.user) {
        const store = getDb();
        let entry = store.users[data.user.id];
        if (!entry) {
          const profile: UserProfile = {
            id: data.user.id,
            email: data.user.email || '',
            fullName:
              (data.user.user_metadata?.full_name as string) ||
              (data.user.email || 'User').split('@')[0],
            role: 'researcher',
            preferredLanguage: 'en',
            selectedModel: 'gemini-helium',
            emailConfirmed: Boolean(data.user.email_confirmed_at),
            createdAt: data.user.created_at || new Date().toISOString(),
          };
          store.users[data.user.id] = {
            profile,
            passwordSalt: '',
            passwordHash: '',
          };
          seedSampleCaseForUser(data.user.id);
          saveStore();
          entry = store.users[data.user.id];
        }
        return entry.profile;
      }
    } catch {
      return null;
    }
  }

  const verified = verifySignedToken<{ uid: string }>(token);
  if (!verified?.uid) return null;
  const entry = getDb().users[verified.uid];
  return entry ? entry.profile : null;
}

// Lightweight CSRF guard on cookie-authenticated mutations
function verifyCsrfHeader(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  if (req.headers['x-requested-with'] === 'LegalAssistAI') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString();
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!verifyCsrfHeader(req)) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }
  const user = await resolveAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Please sign in to access your workspace.' });
    return;
  }
  req.user = user;
  next();
}

function getSystemStatus(user?: UserProfile): SystemStatus {
  return {
    databaseMode: isSupabaseConfigured() ? 'supabase' : 'local_sandbox',
    supabaseConfigured: isSupabaseConfigured(),
    geminiConfigured: isGeminiConfigured(),
    siteUrl: ENV.appUrl,
    availableModels: LEGAL_MODELS,
    activeModel: user?.selectedModel || 'gemini-helium',
    storagePrivate: true,
  };
}

// Helper: execute one bounded step of the resumable ingestion job pipeline
async function runIngestionJob(jobId: string, uploadedBuffer?: Buffer): Promise<IngestionJob | null> {
  const store = getDb();
  const job = store.jobs[jobId];
  if (!job || job.stage === 'completed' || job.stage === 'failed') return job || null;

  const doc = store.documents[job.documentId];
  if (!doc || doc.isDeleted) {
    job.stage = 'failed';
    job.lastError = 'Source document was deleted before indexing completed.';
    job.updatedAt = new Date().toISOString();
    saveStore();
    return job;
  }

  job.attempts += 1;
  job.updatedAt = new Date().toISOString();

  try {
    // Stage 1: Extract & OCR review
    job.stage = 'extracting';
    job.progressPct = 20;
    doc.status = 'extracting';
    doc.progressPct = 20;
    saveStore();

    const buffer =
      uploadedBuffer || readBinaryUpload(doc.id)?.buffer || undefined;
    const latestVer = Object.values(store.versions)
      .filter((v) => v.documentId === doc.id)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];

    const extracted = await extractDocumentContent({
      buffer,
      pastedText: !buffer ? latestVer?.rawTextSnapshot : undefined,
      title: doc.title,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      useGeminiVision: true,
    });

    job.stage = 'ocr_review';
    job.progressPct = 48;
    doc.status = 'ocr_review';
    doc.progressPct = 48;
    doc.docType = extracted.docType;
    doc.signatureVerified = extracted.signatureVerified;
    doc.hasUncertainFields = extracted.hasUncertainFields;

    // Clear old pages/chunks for this version before writing new ones
    for (const [id, p] of Object.entries(store.pages)) {
      if (p.documentId === doc.id && p.versionNumber === doc.versionNumber) delete store.pages[id];
    }
    for (const [id, c] of Object.entries(store.chunks)) {
      if (c.documentId === doc.id && c.versionNumber === doc.versionNumber) delete store.chunks[id];
    }

    const newPages: DocumentPage[] = extracted.pages.map((p) => ({
      id: `${doc.id}-v${doc.versionNumber}-p${p.pageNumber}`,
      documentId: doc.id,
      caseId: doc.caseId,
      versionNumber: doc.versionNumber,
      pageNumber: p.pageNumber,
      rawText: p.rawText,
      cleanedText: p.cleanedText,
      ocrUsed: p.ocrUsed,
      ocrConfidence: p.ocrConfidence,
      suppressedNoiseNotes: p.suppressedNoiseNotes,
      reviewFlags: p.reviewFlags,
      coordinates: p.coordinates,
    }));

    for (const p of newPages) store.pages[p.id] = p;
    doc.pageCount = newPages.length;

    // Stage 2: Clause-aware chunking
    job.stage = 'chunking';
    job.progressPct = 70;
    doc.status = 'chunking';
    doc.progressPct = 70;

    const newChunks = chunkDocumentPages({
      documentId: doc.id,
      caseId: doc.caseId,
      versionNumber: doc.versionNumber,
      docType: doc.docType,
      jurisdiction: doc.jurisdiction,
      documentDate: doc.documentDate,
      pages: newPages,
    });

    // Stage 3: Bounded batch embedding via Gemini Embedding 2 (when connected)
    job.stage = 'embedding';
    job.batchTotal = Math.max(1, newChunks.length);
    doc.status = 'embedding';
    doc.progressPct = 82;
    saveStore();

    const maxEmbedBatch = Math.min(newChunks.length, 16);
    if (isGeminiConfigured() && maxEmbedBatch > 0) {
      for (let i = 0; i < maxEmbedBatch; i++) {
        const ch = newChunks[i];
        const vec = await generateEmbeddingVector(ch.cleanedText);
        if (vec) ch.embedding = vec;
        job.batchCursor = i + 1;
        job.progressPct = 82 + Math.round(((i + 1) / maxEmbedBatch) * 16);
      }
    }

    for (const ch of newChunks) store.chunks[ch.id] = ch;

    // Only mark Ready AFTER extraction, chunking, and indexing finish
    doc.status = 'ready';
    doc.progressPct = 100;
    doc.errorMessage = undefined;
    doc.updatedAt = new Date().toISOString();

    job.stage = 'completed';
    job.progressPct = 100;
    job.lastError = undefined;
    job.updatedAt = new Date().toISOString();
    saveStore();
    return job;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Document processing failed.';
    doc.errorMessage = msg;
    if (job.attempts >= job.maxAttempts) {
      job.stage = 'failed';
      doc.status = 'failed';
      job.lastError = msg;
    } else {
      job.stage = 'queued';
      job.lastError = `Retry ${job.attempts}/${job.maxAttempts}: ${msg}`;
      job.nextRunAt = new Date(Date.now() + 30000).toISOString();
    }
    job.updatedAt = new Date().toISOString();
    saveStore();
    return job;
  }
}

// ---------- Health & Public Status ----------
app.get('/api/status', async (req, res) => {
  const user = await resolveAuthenticatedUser(req);
  res.json(getSystemStatus(user || undefined));
});

// ---------- Authentication Routes ----------
const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
  fullName: z.string().min(1).max(120),
  role: z.enum(['lawyer', 'student', 'researcher']).default('researcher'),
});

app.post('/api/auth/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration fields.' });
    return;
  }
  try {
    const { profile, confirmationToken } = createUserAccount({
      ...parsed.data,
      emailConfirmed: !isSupabaseConfigured(),
    });
    const token = signToken({ uid: profile.id }, 7 * 86400);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user: profile,
      status: getSystemStatus(profile),
      confirmationNote: isSupabaseConfigured()
        ? 'Check your email inbox to confirm your account before signing in.'
        : 'Sandbox account created with the fictional Indian sample case loaded. Verification link simulated locally.',
      confirmationToken: isSupabaseConfigured() ? undefined : confirmationToken,
    });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const parsed = z
    .object({
      email: z.string().email(),
      password: z.string().min(1),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const entry = Object.values(getDb().users).find((u) => u.profile.email.toLowerCase() === email);
  if (!entry || !entry.passwordHash || !verifyPassword(parsed.data.password, entry.passwordSalt, entry.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = signToken({ uid: entry.profile.id }, 7 * 86400);
  setSessionCookie(req, res, token);
  res.json({ user: entry.profile, status: getSystemStatus(entry.profile) });
});

// Quick isolated sample workspace session for beginners exploring without setup
app.post('/api/auth/sample-session', (req, res) => {
  const store = getDb();
  const sampleEmail = 'demo.counsel@legalassist.local';
  let entry = Object.values(store.users).find((u) => u.profile.email === sampleEmail);
  if (!entry) {
    const randomPw = crypto.randomBytes(24).toString('hex');
    createUserAccount({
      email: sampleEmail,
      password: randomPw,
      fullName: 'Adv. A. Sharma (Sample)',
      role: 'lawyer',
      emailConfirmed: true,
    });
    entry = Object.values(store.users).find((u) => u.profile.email === sampleEmail);
  }
  if (!entry) {
    res.status(500).json({ error: 'Could not initialize sample session.' });
    return;
  }
  seedSampleCaseForUser(entry.profile.id);
  const token = signToken({ uid: entry.profile.id }, 7 * 86400);
  setSessionCookie(req, res, token);
  res.json({ user: entry.profile, status: getSystemStatus(entry.profile) });
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.post('/api/auth/reset-request', (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const entry = Object.values(getDb().users).find((u) => u.profile.email.toLowerCase() === email);
  if (entry) {
    entry.resetToken = crypto.randomBytes(16).toString('hex');
    entry.resetTokenExpiresAt = new Date(Date.now() + 3600000).toISOString();
    saveStore();
  }
  // Never reveal whether an email exists
  res.json({
    ok: true,
    message: isSupabaseConfigured()
      ? `If an account exists for ${email}, a password reset link was sent using your configured Supabase Site URL (${ENV.appUrl}).`
      : `If an account exists for ${email}, reset instructions are prepared. (In Local Sandbox mode, email delivery is simulated.)`,
  });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user, status: getSystemStatus(req.user) });
});

// ---------- Settings & Gemini Model Testing ----------
app.patch('/api/settings', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      fullName: z.string().min(1).max(120).optional(),
      role: z.enum(['lawyer', 'student', 'researcher']).optional(),
      preferredLanguage: z.enum(['en', 'hi', 'hinglish']).optional(),
      selectedModel: z.string().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings update.' });
    return;
  }
  const entry = getDb().users[req.user!.id];
  if (!entry) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }
  if (parsed.data.fullName) entry.profile.fullName = parsed.data.fullName.trim();
  if (parsed.data.role) entry.profile.role = parsed.data.role;
  if (parsed.data.preferredLanguage) entry.profile.preferredLanguage = parsed.data.preferredLanguage;
  if (parsed.data.selectedModel) entry.profile.selectedModel = sanitizeModelId(parsed.data.selectedModel);
  saveStore();
  res.json({ user: entry.profile, status: getSystemStatus(entry.profile) });
});

app.post('/api/settings/test-gemini', requireAuth, async (req: AuthedRequest, res) => {
  const model = typeof req.body?.model === 'string' ? req.body.model : req.user!.selectedModel;
  const result = await testGeminiConnection(model);
  res.json(result);
});

// ---------- Cases ----------
app.get('/api/cases', requireAuth, (req: AuthedRequest, res) => {
  const store = getDb();
  const cases = Object.values(store.cases)
    .filter((c) => c.memberIds.includes(req.user!.id))
    .map((c) => ({
      ...c,
      documentCount: Object.values(store.documents).filter((d) => d.caseId === c.id && !d.isDeleted).length,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ cases });
});

app.post('/api/cases', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      title: z.string().min(2).max(160),
      courtOrForum: z.string().max(160).optional(),
      jurisdiction: z.string().max(120).optional(),
      matterType: z.string().max(100).optional(),
      referenceNumber: z.string().max(80).optional(),
      summary: z.string().max(1000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid case details.' });
    return;
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const legalCase = {
    id,
    ownerId: req.user!.id,
    memberIds: [req.user!.id],
    title: parsed.data.title.trim(),
    courtOrForum: (parsed.data.courtOrForum || 'High Court / District Court').trim(),
    jurisdiction: (parsed.data.jurisdiction || 'India').trim(),
    matterType: (parsed.data.matterType || 'Civil / Commercial').trim(),
    referenceNumber: (parsed.data.referenceNumber || '').trim(),
    summary: (parsed.data.summary || '').trim(),
    isSample: false,
    createdAt: now,
    updatedAt: now,
    documentCount: 0,
  };
  getDb().cases[id] = legalCase;
  saveStore();
  res.status(201).json({ legalCase });
});

app.delete('/api/cases/:caseId', requireAuth, (req: AuthedRequest, res) => {
  try {
    const store = getDb();
    const c = assertCaseMember(req.user!.id, req.params.caseId);
    if (c.ownerId !== req.user!.id) {
      res.status(403).json({ error: 'Only the case owner can delete this case.' });
      return;
    }
    const docs = Object.values(store.documents).filter((d) => d.caseId === c.id);
    for (const d of docs) purgeDocumentCompletely(req.user!.id, d.id);
    for (const [id, col] of Object.entries(store.collections)) {
      if (col.caseId === c.id) delete store.collections[id];
    }
    for (const [id, t] of Object.entries(store.threads)) {
      if (t.caseId === c.id) delete store.threads[id];
    }
    for (const [id, m] of Object.entries(store.messages)) {
      if (m.caseId === c.id) delete store.messages[id];
    }
    for (const [id, s] of Object.entries(store.savedAnswers)) {
      if (s.caseId === c.id) delete store.savedAnswers[id];
    }
    for (const [id, ws] of Object.entries(store.webSources)) {
      if (ws.caseId === c.id) delete store.webSources[id];
    }
    delete store.cases[c.id];
    saveStore();
    res.json({ ok: true });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to delete case.' });
  }
});

// ---------- Collections ----------
app.get('/api/cases/:caseId/collections', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const collections = Object.values(getDb().collections).filter((c) => c.caseId === req.params.caseId);
    res.json({ collections });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.post('/api/cases/:caseId/collections', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const parsed = z
      .object({ name: z.string().min(1).max(80), description: z.string().max(240).optional() })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a collection name.' });
      return;
    }
    const id = crypto.randomUUID();
    const col = {
      id,
      caseId: req.params.caseId,
      name: parsed.data.name.trim(),
      description: (parsed.data.description || '').trim(),
      createdAt: new Date().toISOString(),
    };
    getDb().collections[id] = col;
    saveStore();
    res.status(201).json({ collection: col });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

// ---------- Knowledge Base Documents ----------
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

app.get('/api/cases/:caseId/documents', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const store = getDb();
    const docs = Object.values(store.documents)
      .filter((d) => d.caseId === req.params.caseId && !d.isDeleted)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const jobs = Object.values(store.jobs).filter((j) => j.caseId === req.params.caseId);
    res.json({ documents: docs, jobs });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.post('/api/cases/:caseId/documents/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
  try {
    const legalCase = assertCaseMember(req.user!.id, req.params.caseId);
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Attach a supported document, image, spreadsheet, or audio/video file.' });
      return;
    }

    const guessedMime =
      file.mimetype && file.mimetype !== 'application/octet-stream'
        ? file.mimetype
        : file.originalname.endsWith('.md')
        ? 'text/markdown'
        : file.originalname.endsWith('.csv')
        ? 'text/csv'
        : file.originalname.endsWith('.txt')
        ? 'text/plain'
        : file.mimetype;

    if (!SUPPORTED_UPLOAD_MIME_TYPES.has(guessedMime)) {
      res.status(400).json({
        error: `Unsupported file type (${guessedMime}). Upload PDF, DOCX, XLSX, CSV, TXT, MD, PNG/JPG/WEBP, MP3/WAV/WEBM, or MP4.`,
      });
      return;
    }

    const sha256Hash = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const store = getDb();
    const existingDup = Object.values(store.documents).find(
      (d) => d.caseId === legalCase.id && !d.isDeleted && d.sha256Hash === sha256Hash
    );

    const docId = crypto.randomUUID();
    const ext = path.extname(file.originalname) || '.bin';
    saveBinaryUpload(docId, ext, file.buffer);

    const now = new Date().toISOString();
    const rawTags = typeof req.body?.tags === 'string' ? req.body.tags : '';
    const tags = rawTags
      .split(',')
      .map((t: string) => t.trim())
      .filter(Boolean);

    const doc: LegalDocument = {
      id: docId,
      caseId: legalCase.id,
      collectionId: typeof req.body?.collectionId === 'string' && req.body.collectionId ? req.body.collectionId : undefined,
      uploadedBy: req.user!.id,
      title:
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : file.originalname.replace(/\.[^/.]+$/, ''),
      fileName: file.originalname,
      mimeType: guessedMime,
      sizeBytes: file.size,
      hasBinaryFile: true,
      docType: 'Case Record',
      jurisdiction: typeof req.body?.jurisdiction === 'string' && req.body.jurisdiction ? req.body.jurisdiction : legalCase.jurisdiction,
      documentDate: typeof req.body?.documentDate === 'string' && req.body.documentDate ? req.body.documentDate : undefined,
      tags,
      sha256Hash,
      duplicateOf: existingDup?.id,
      versionNumber: 1,
      status: 'uploaded',
      progressPct: 10,
      pageCount: 0,
      hasUncertainFields: false,
      signatureVerified: false,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };

    const jobId = crypto.randomUUID();
    const job: IngestionJob = {
      id: jobId,
      documentId: docId,
      caseId: legalCase.id,
      stage: 'queued',
      attempts: 0,
      maxAttempts: 3,
      batchCursor: 0,
      batchTotal: 1,
      progressPct: 10,
      nextRunAt: now,
      updatedAt: now,
    };

    store.documents[docId] = doc;
    store.versions[`${docId}-v1`] = {
      id: `${docId}-v1`,
      documentId: docId,
      versionNumber: 1,
      changeNote: 'Uploaded file',
      rawTextSnapshot: '',
      createdAt: now,
    };
    store.jobs[jobId] = job;
    saveStore();

    // Execute extraction synchronously for immediate feedback while persisting job state
    await runIngestionJob(jobId, file.buffer);

    res.status(201).json({
      document: store.documents[docId],
      job: store.jobs[jobId],
      duplicateWarning: existingDup ? `Matches existing source "${existingDup.title}" (SHA-256 duplicate).` : undefined,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
  }
});

app.post('/api/cases/:caseId/documents/paste', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const legalCase = assertCaseMember(req.user!.id, req.params.caseId);
    const parsed = z
      .object({
        title: z.string().min(2).max(160),
        text: z.string().min(10).max(200000),
        collectionId: z.string().optional(),
        tags: z.array(z.string()).optional(),
        documentDate: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a title and text.' });
      return;
    }

    const store = getDb();
    const docId = crypto.randomUUID();
    const now = new Date().toISOString();
    const sha256Hash = crypto.createHash('sha256').update(parsed.data.text).digest('hex');

    const doc: LegalDocument = {
      id: docId,
      caseId: legalCase.id,
      collectionId: parsed.data.collectionId || undefined,
      uploadedBy: req.user!.id,
      title: parsed.data.title.trim(),
      fileName: `${parsed.data.title.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}.txt`,
      mimeType: 'text/plain',
      sizeBytes: Buffer.byteLength(parsed.data.text, 'utf8'),
      hasBinaryFile: false,
      docType: 'Case Record',
      jurisdiction: legalCase.jurisdiction,
      documentDate: parsed.data.documentDate || undefined,
      tags: parsed.data.tags || [],
      sha256Hash,
      versionNumber: 1,
      status: 'uploaded',
      progressPct: 10,
      pageCount: 1,
      hasUncertainFields: false,
      signatureVerified: false,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };

    const jobId = crypto.randomUUID();
    store.documents[docId] = doc;
    store.versions[`${docId}-v1`] = {
      id: `${docId}-v1`,
      documentId: docId,
      versionNumber: 1,
      changeNote: 'Pasted text ingestion',
      rawTextSnapshot: parsed.data.text,
      createdAt: now,
    };
    store.jobs[jobId] = {
      id: jobId,
      documentId: docId,
      caseId: legalCase.id,
      stage: 'queued',
      attempts: 0,
      maxAttempts: 3,
      batchCursor: 0,
      batchTotal: 1,
      progressPct: 10,
      nextRunAt: now,
      updatedAt: now,
    };
    saveStore();

    await runIngestionJob(jobId);

    res.status(201).json({
      document: store.documents[docId],
      job: store.jobs[jobId],
    });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 500).json({
      error: err instanceof Error ? err.message : 'Failed to save pasted source.',
    });
  }
});

app.get('/api/documents/:docId/pages', requireAuth, (req: AuthedRequest, res) => {
  try {
    const doc = assertDocumentAccess(req.user!.id, req.params.docId);
    const store = getDb();
    const pages = Object.values(store.pages)
      .filter((p) => p.documentId === doc.id && p.versionNumber === doc.versionNumber)
      .sort((a, b) => a.pageNumber - b.pageNumber);
    const versions = Object.values(store.versions)
      .filter((v) => v.documentId === doc.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);

    const downloadToken = doc.hasBinaryFile
      ? signToken({ uid: req.user!.id, kind: 'document', docId: doc.id, caseId: doc.caseId }, 300)
      : null;

    res.json({
      document: doc,
      pages,
      versions,
      signedDownloadUrl: downloadToken ? `/api/files/signed/${encodeURIComponent(downloadToken)}` : null,
    });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Document not found.' });
  }
});

// Correct OCR / text on a page and create a new version + re-index chunks
app.patch('/api/documents/:docId/pages/:pageNumber', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const doc = assertDocumentAccess(req.user!.id, req.params.docId);
    const pageNum = Number(req.params.pageNumber);
    const parsed = z
      .object({
        correctedText: z.string().min(1).max(200000),
        changeNote: z.string().max(200).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success || Number.isNaN(pageNum)) {
      res.status(400).json({ error: 'Provide corrected text and a valid page number.' });
      return;
    }

    const store = getDb();
    const currentPages = Object.values(store.pages)
      .filter((p) => p.documentId === doc.id && p.versionNumber === doc.versionNumber)
      .sort((a, b) => a.pageNumber - b.pageNumber);

    const nextVer = doc.versionNumber + 1;
    const now = new Date().toISOString();

    const updatedPages: DocumentPage[] = currentPages.map((p) => {
      if (p.pageNumber === pageNum) {
        const cleaned = cleanNoisyText(parsed.data.correctedText);
        return {
          ...p,
          id: `${doc.id}-v${nextVer}-p${p.pageNumber}`,
          versionNumber: nextVer,
          cleanedText: cleaned.cleanedText,
          suppressedNoiseNotes: cleaned.suppressedNoiseNotes,
          reviewFlags: cleaned.reviewFlags,
        };
      }
      return {
        ...p,
        id: `${doc.id}-v${nextVer}-p${p.pageNumber}`,
        versionNumber: nextVer,
      };
    });

    for (const np of updatedPages) store.pages[np.id] = np;
    const newChunks = chunkDocumentPages({
      documentId: doc.id,
      caseId: doc.caseId,
      versionNumber: nextVer,
      docType: doc.docType,
      jurisdiction: doc.jurisdiction,
      documentDate: doc.documentDate,
      pages: updatedPages,
    });
    for (const ch of newChunks) store.chunks[ch.id] = ch;

    doc.versionNumber = nextVer;
    doc.hasUncertainFields = updatedPages.some((p) => p.reviewFlags.length > 0);
    doc.updatedAt = now;
    store.versions[`${doc.id}-v${nextVer}`] = {
      id: `${doc.id}-v${nextVer}`,
      documentId: doc.id,
      versionNumber: nextVer,
      changeNote: parsed.data.changeNote || `Manual text correction on page ${pageNum}`,
      rawTextSnapshot: updatedPages.map((p) => p.cleanedText).join('\n\n'),
      createdAt: now,
    };
    saveStore();

    res.json({ document: doc, pages: updatedPages });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 500).json({ error: 'Failed to save correction.' });
  }
});

app.post('/api/documents/:docId/reprocess', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const doc = assertDocumentAccess(req.user!.id, req.params.docId);
    const store = getDb();
    const jobId = crypto.randomUUID();
    const now = new Date().toISOString();
    doc.status = 'uploaded';
    doc.progressPct = 10;
    store.jobs[jobId] = {
      id: jobId,
      documentId: doc.id,
      caseId: doc.caseId,
      stage: 'queued',
      attempts: 0,
      maxAttempts: 3,
      batchCursor: 0,
      batchTotal: 1,
      progressPct: 10,
      nextRunAt: now,
      updatedAt: now,
    };
    saveStore();
    await runIngestionJob(jobId);
    res.json({ document: store.documents[doc.id], job: store.jobs[jobId] });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 500).json({ error: 'Reprocess failed.' });
  }
});

app.delete('/api/documents/:docId', requireAuth, (req: AuthedRequest, res) => {
  try {
    purgeDocumentCompletely(req.user!.id, req.params.docId);
    res.json({ ok: true });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Document not found.' });
  }
});

// Resumable job runner endpoint (also callable by Vercel Cron)
app.post('/api/jobs/run', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDb();
  const now = new Date().toISOString();
  const pending = Object.values(store.jobs)
    .filter((j) => j.stage === 'queued' && j.nextRunAt <= now)
    .slice(0, 5);
  const results: IngestionJob[] = [];
  for (const job of pending) {
    const done = await runIngestionJob(job.id);
    if (done) results.push(done);
  }
  res.json({ processed: results.length, jobs: results });
});

// Private expiring download link handler (re-checks live membership & non-deleted status!)
app.get('/api/files/signed/:token', (req, res) => {
  const payload = verifySignedToken<{ uid: string; kind: 'document' | 'export'; docId?: string; exportId?: string; caseId: string }>(
    req.params.token
  );
  if (!payload) {
    res.status(403).json({ error: 'This private download link has expired or is invalid.' });
    return;
  }
  try {
    assertCaseMember(payload.uid, payload.caseId);
    if (payload.kind === 'document' && payload.docId) {
      const doc = assertDocumentAccess(payload.uid, payload.docId);
      const bin = readBinaryUpload(doc.id);
      if (!bin) {
        res.status(404).json({ error: 'Original file not found.' });
        return;
      }
      res.setHeader('Content-Type', doc.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${doc.fileName.replace(/"/g, '')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(bin.buffer);
      return;
    }
    if (payload.kind === 'export' && payload.exportId) {
      const exp = getDb().exports[payload.exportId];
      if (!exp || exp.record.userId !== payload.uid) {
        res.status(404).json({ error: 'Export not found.' });
        return;
      }
      const bin = readExportBinary(exp.fileName);
      if (!bin) {
        res.status(404).json({ error: 'Export file not found.' });
        return;
      }
      res.setHeader(
        'Content-Type',
        exp.record.format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${exp.fileName}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(bin);
      return;
    }
    res.status(400).json({ error: 'Invalid link type.' });
  } catch {
    res.status(403).json({ error: 'Access denied.' });
  }
});

// ---------- Threads, History & Search ----------
app.get('/api/cases/:caseId/threads', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const store = getDb();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const threads = Object.values(store.threads)
      .filter((t) => t.caseId === req.params.caseId && t.userId === req.user!.id)
      .map((t) => ({
        ...t,
        messageCount: Object.values(store.messages).filter((m) => m.threadId === t.id).length,
      }))
      .filter((t) => {
        if (!q) return true;
        if (t.title.toLowerCase().includes(q)) return true;
        return Object.values(store.messages).some(
          (m) => m.threadId === t.id && m.content.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ threads });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.post('/api/cases/:caseId/threads', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const parsed = z
      .object({
        title: z.string().max(160).optional(),
        selectedSourceIds: z.array(z.string()).optional(),
        mode: z
          .enum(['research', 'agreement_review', 'risk_audit', 'student_explain', 'timeline', 'opposing_arguments'])
          .optional(),
        language: z.enum(['en', 'hi', 'hinglish']).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid thread parameters.' });
      return;
    }
    const store = getDb();
    const activeDocIds = Object.values(store.documents)
      .filter((d) => d.caseId === req.params.caseId && !d.isDeleted && d.status === 'ready')
      .map((d) => d.id);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const thread = {
      id,
      caseId: req.params.caseId,
      userId: req.user!.id,
      title: parsed.data.title?.trim() || 'New Research',
      selectedSourceIds: parsed.data.selectedSourceIds?.filter((sid) => activeDocIds.includes(sid)) || activeDocIds,
      mode: (parsed.data.mode || 'research') as ResearchMode,
      language: (parsed.data.language || req.user!.preferredLanguage) as SupportedLanguage,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    };
    store.threads[id] = thread;
    saveStore();
    res.status(201).json({ thread });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.patch('/api/threads/:threadId', requireAuth, (req: AuthedRequest, res) => {
  const store = getDb();
  const thread = store.threads[req.params.threadId];
  if (!thread || thread.userId !== req.user!.id) {
    res.status(404).json({ error: 'Research thread not found.' });
    return;
  }
  if (Array.isArray(req.body?.selectedSourceIds)) {
    const validIds = new Set(
      Object.values(store.documents)
        .filter((d) => d.caseId === thread.caseId && !d.isDeleted)
        .map((d) => d.id)
    );
    thread.selectedSourceIds = req.body.selectedSourceIds.filter((id: string) => validIds.has(id));
  }
  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    thread.title = req.body.title.trim().slice(0, 160);
  }
  if (typeof req.body?.mode === 'string') {
    thread.mode = req.body.mode as ResearchMode;
  }
  if (typeof req.body?.language === 'string') {
    thread.language = req.body.language as SupportedLanguage;
  }
  thread.updatedAt = new Date().toISOString();
  saveStore();
  res.json({ thread });
});

app.delete('/api/threads/:threadId', requireAuth, (req: AuthedRequest, res) => {
  const store = getDb();
  const thread = store.threads[req.params.threadId];
  if (!thread || thread.userId !== req.user!.id) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }
  for (const [id, m] of Object.entries(store.messages)) {
    if (m.threadId === thread.id) delete store.messages[id];
  }
  delete store.threads[thread.id];
  saveStore();
  res.json({ ok: true });
});

app.get('/api/threads/:threadId/messages', requireAuth, (req: AuthedRequest, res) => {
  const store = getDb();
  const thread = store.threads[req.params.threadId];
  if (!thread || thread.userId !== req.user!.id) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }
  const messages = Object.values(store.messages)
    .filter((m) => m.threadId === thread.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  res.json({ thread, messages });
});

app.delete('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const store = getDb();
  const msg = store.messages[req.params.messageId];
  if (!msg || msg.userId !== req.user!.id) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  delete store.messages[msg.id];
  saveStore();
  res.json({ ok: true });
});

// ---------- Chat Generation + Server-Side Citation Verification ----------
app.post('/api/chat', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      threadId: z.string().min(1),
      question: z.string().min(1).max(6000),
      sourceMode: z.enum(['gemini', 'local_search']).default('gemini'),
      mode: z
        .enum(['research', 'agreement_review', 'risk_audit', 'student_explain', 'timeline', 'opposing_arguments'])
        .optional(),
      language: z.enum(['en', 'hi', 'hinglish']).optional(),
      selectedSourceIds: z.array(z.string()).optional(),
      jurisdictionFilter: z.string().optional(),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      templateId: z.string().optional(),
      replaceMessageId: z.string().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a question.' });
    return;
  }

  const store = getDb();
  const thread = store.threads[parsed.data.threadId];
  if (!thread || thread.userId !== req.user!.id) {
    res.status(404).json({ error: 'Research thread not found.' });
    return;
  }

  const legalCase = assertCaseMember(req.user!.id, thread.caseId);
  const mode = parsed.data.mode || thread.mode || 'research';
  const language = parsed.data.language || thread.language || req.user!.preferredLanguage;
  const activeSourceIds = parsed.data.selectedSourceIds ?? thread.selectedSourceIds;

  // Build strict permission-checked maps for retrieval
  const docsById = new Map<string, LegalDocument>();
  const pagesByDocId = new Map<string, DocumentPage[]>();
  for (const doc of Object.values(store.documents)) {
    if (doc.caseId === legalCase.id && !doc.isDeleted) {
      docsById.set(doc.id, doc);
      const docPages = Object.values(store.pages).filter(
        (p) => p.documentId === doc.id && p.versionNumber === doc.versionNumber
      );
      pagesByDocId.set(doc.id, docPages);
    }
  }
  const caseChunks = Object.values(store.chunks).filter((c) => c.caseId === legalCase.id);

  const priorMessages = Object.values(store.messages)
    .filter((m) => m.threadId === thread.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  // If editing/retrying an earlier question, remove old assistant turn(s) replaced
  if (parsed.data.replaceMessageId && store.messages[parsed.data.replaceMessageId]) {
    const targetCreated = store.messages[parsed.data.replaceMessageId].createdAt;
    for (const [id, m] of Object.entries(store.messages)) {
      if (m.threadId === thread.id && m.createdAt >= targetCreated) {
        delete store.messages[id];
      }
    }
  }

  const userMsg: ChatMessage = {
    id: crypto.randomUUID(),
    threadId: thread.id,
    caseId: legalCase.id,
    userId: req.user!.id,
    role: 'user',
    content: parsed.data.question.trim(),
    verifiedClaims: [],
    omittedClaims: [],
    gapsAndUncertainties: [],
    sourceMode: parsed.data.sourceMode,
    createdAt: new Date().toISOString(),
  };
  store.messages[userMsg.id] = userMsg;

  if (thread.title === 'New Research') {
    thread.title = parsed.data.question.trim().slice(0, 58);
  }
  thread.mode = mode;
  thread.language = language;
  thread.selectedSourceIds = activeSourceIds;
  thread.updatedAt = new Date().toISOString();
  saveStore();

  // Optional custom template instructions
  const customTemplate = parsed.data.templateId ? store.templates[parsed.data.templateId] : undefined;

  // Resolve follow-ups by mixing last user question into search query
  const lastUserTurn = [...priorMessages].reverse().find((m) => m.role === 'user');
  const retrievalQuery =
    parsed.data.question.length < 48 && lastUserTurn
      ? `${lastUserTurn.content} ${parsed.data.question}`
      : parsed.data.question;

  const queryEmbedding =
    parsed.data.sourceMode === 'gemini' && isGeminiConfigured()
      ? await generateEmbeddingVector(retrievalQuery)
      : undefined;

  const retrieval = retrieveHybridEvidence({
    chunks: caseChunks,
    documentsById: docsById,
    queryText: retrievalQuery,
    queryEmbedding,
    selectedSourceIds: activeSourceIds,
    jurisdictionFilter: parsed.data.jurisdictionFilter,
    dateFrom: parsed.data.dateFrom,
    dateTo: parsed.data.dateTo,
  });

  // Explicit Local Evidence Search Mode (never masked as Gemini!)
  if (parsed.data.sourceMode === 'local_search') {
    const local = buildLocalSearchResponse({
      query: parsed.data.question,
      retrieved: retrieval.results,
      contraryPairsDetected: retrieval.contraryPairsDetected,
      hadZeroKeywordMatches: retrieval.hadZeroKeywordMatches,
      unreviewedGapCount: retrieval.unreviewedGapCount,
      pagesByDocId,
    });
    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      caseId: legalCase.id,
      userId: req.user!.id,
      role: 'assistant',
      content: local.payload.directAnswer,
      structuredPayload: local.payload,
      verifiedClaims: local.verifiedClaims,
      omittedClaims: [],
      gapsAndUncertainties: local.payload.gapsAndUncertainties,
      modelUsed: 'Local Evidence Search',
      sourceMode: 'local_search',
      createdAt: new Date().toISOString(),
    };
    store.messages[assistantMsg.id] = assistantMsg;
    saveStore();
    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
    return;
  }

  // Gemini Mode — fail honestly if unavailable (never silently fake AI responses!)
  if (!isGeminiConfigured()) {
    res.status(503).json({
      error: 'Gemini is not connected yet (GEMINI_API_KEY is not set on the server). Switch the composer to "Local Search" to inspect evidence passages without AI, or configure GEMINI_API_KEY in Settings > Secrets.',
      code: 'KEY_MISSING',
      userMessage: userMsg,
    });
    return;
  }

  try {
    const activeModel = sanitizeModelId(req.user!.selectedModel);
    const firstPass = await generateStructuredLegalAnswer({
      model: activeModel,
      question: parsed.data.question,
      language,
      mode,
      caseTitle: legalCase.title,
      jurisdiction: legalCase.jurisdiction,
      evidenceChunks: retrieval.results,
      recentHistory: priorMessages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
      customTemplateInstructions:
        customTemplate && (customTemplate.userId === req.user!.id || customTemplate.caseId === legalCase.id)
          ? customTemplate.promptInstructions
          : undefined,
    });

    let verification = verifyClaimsServerSide({
      rawClaims: firstPass.claims,
      retrievedChunks: retrieval.results,
      pagesByDocId,
    });
    let finalOutput = firstPass;
    let retriedVerification = false;

    // Retry once if invalid/unsupported claims were returned
    if (verification.needsRetry) {
      retriedVerification = true;
      const retryPass = await generateStructuredLegalAnswer({
        model: activeModel,
        question: parsed.data.question,
        language,
        mode,
        caseTitle: legalCase.title,
        jurisdiction: legalCase.jurisdiction,
        evidenceChunks: retrieval.results,
        recentHistory: priorMessages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        customTemplateInstructions: customTemplate?.promptInstructions,
        verificationFeedback: verification.retryFeedback,
      });
      finalOutput = retryPass;
      verification = verifyClaimsServerSide({
        rawClaims: retryPass.claims,
        retrievedChunks: retrieval.results,
        pagesByDocId,
      });
    }

    const combinedGaps = Array.from(
      new Set([
        ...(finalOutput.gapsAndUncertainties || []),
        ...(retrieval.unreviewedGapCount > 0
          ? [`${retrieval.unreviewedGapCount} additional passage(s) in the selected sources were outside this batch.`]
          : []),
        ...(verification.omittedClaims.length > 0
          ? [`${verification.omittedClaims.length} claim(s) were omitted after server verification could not confirm an exact supporting quote.`]
          : []),
      ])
    );

    const combinedContrary = Array.from(
      new Set([
        ...(finalOutput.contraryEvidenceNotes || []),
        ...retrieval.contraryPairsDetected,
      ])
    );

    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      caseId: legalCase.id,
      userId: req.user!.id,
      role: 'assistant',
      content: finalOutput.directAnswer || finalOutput.greeting || 'Analysis complete.',
      structuredPayload: {
        greeting: finalOutput.greeting,
        directAnswer: finalOutput.directAnswer,
        sections: finalOutput.sections,
        contraryEvidenceNotes: combinedContrary,
        gapsAndUncertainties: combinedGaps,
        suggestedFollowUps: finalOutput.suggestedFollowUps,
      },
      verifiedClaims: verification.verifiedClaims,
      omittedClaims: verification.omittedClaims,
      gapsAndUncertainties: combinedGaps,
      modelUsed: activeModel,
      sourceMode: 'gemini',
      retriedVerification,
      createdAt: new Date().toISOString(),
    };

    store.messages[assistantMsg.id] = assistantMsg;
    thread.updatedAt = new Date().toISOString();
    saveStore();
    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({
      error: formatted.message,
      code: formatted.code,
      userMessage: userMsg,
    });
  }
});

// ---------- Saved Answers ----------
app.get('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const items = Object.values(getDb().savedAnswers)
      .filter((s) => s.caseId === req.params.caseId && s.userId === req.user!.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ savedAnswers: items });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.post('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const parsed = z
      .object({
        title: z.string().min(1).max(160),
        content: z.string().min(1),
        threadId: z.string().optional(),
        messageId: z.string().optional(),
        citations: z.array(z.any()).optional(),
        tags: z.array(z.string()).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid saved answer payload.' });
      return;
    }
    const id = crypto.randomUUID();
    const saved = {
      id,
      caseId: req.params.caseId,
      threadId: parsed.data.threadId,
      messageId: parsed.data.messageId,
      userId: req.user!.id,
      title: parsed.data.title.trim(),
      content: parsed.data.content,
      citations: parsed.data.citations || [],
      tags: parsed.data.tags || [],
      createdAt: new Date().toISOString(),
    };
    getDb().savedAnswers[id] = saved;
    saveStore();
    res.status(201).json({ savedAnswer: saved });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.delete('/api/saved-answers/:id', requireAuth, (req: AuthedRequest, res) => {
  const store = getDb();
  const item = store.savedAnswers[req.params.id];
  if (!item || item.userId !== req.user!.id) {
    res.status(404).json({ error: 'Saved answer not found.' });
    return;
  }
  delete store.savedAnswers[item.id];
  saveStore();
  res.json({ ok: true });
});

// ---------- Website Sources & Sitemaps (SSRF-Protected) ----------
app.get('/api/cases/:caseId/web-sources', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const store = getDb();
    const sources = Object.values(store.webSources)
      .filter((w) => w.caseId === req.params.caseId)
      .map((w) => ({
        ...w,
        snapshots: Object.values(store.webSnapshots)
          .filter((s) => s.webSourceId === w.id)
          .sort((a, b) => b.versionNumber - a.versionNumber),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ webSources: sources });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.post('/api/cases/:caseId/web-sources/import', requireAuth, async (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const parsed = z
      .object({
        url: z.string().url(),
        refreshIntervalHours: z.number().min(1).max(720).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid public https:// or http:// URL.' });
      return;
    }

    const fetched = await safeFetchPublicWebPage(parsed.data.url);
    const store = getDb();
    const now = new Date().toISOString();
    const wsId = crypto.randomUUID();

    const webSource = {
      id: wsId,
      caseId: req.params.caseId,
      url: fetched.finalUrl,
      title: fetched.title,
      isSitemap: Boolean(fetched.sitemapUrls?.length),
      refreshIntervalHours: parsed.data.refreshIntervalHours || 168,
      lastCheckedAt: now,
      approvalStatus: 'pending' as const,
      activeVersion: 1,
      createdAt: now,
    };
    const snap = {
      id: crypto.randomUUID(),
      webSourceId: wsId,
      versionNumber: 1,
      contentHash: fetched.contentHash,
      extractedText: fetched.text,
      diffSummary: 'Initial snapshot captured — awaiting approval before indexing into knowledge base.',
      fetchedAt: now,
    };
    store.webSources[wsId] = webSource;
    store.webSnapshots[snap.id] = snap;
    saveStore();
    res.status(201).json({ webSource: { ...webSource, snapshots: [snap] }, sitemapUrls: fetched.sitemapUrls });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not import public URL.' });
  }
});

app.post('/api/web-sources/:id/refresh', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDb();
  const ws = store.webSources[req.params.id];
  if (!ws) {
    res.status(404).json({ error: 'Website source not found.' });
    return;
  }
  try {
    assertCaseMember(req.user!.id, ws.caseId);
    const fetched = await safeFetchPublicWebPage(ws.url);
    const prevSnaps = Object.values(store.webSnapshots)
      .filter((s) => s.webSourceId === ws.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    const prev = prevSnaps[0];
    const nextVer = (prev?.versionNumber || 0) + 1;
    const diffSummary = prev
      ? computeTextDiffSummary(prev.extractedText, fetched.text)
      : 'Initial snapshot captured.';
    const snap = {
      id: crypto.randomUUID(),
      webSourceId: ws.id,
      versionNumber: nextVer,
      contentHash: fetched.contentHash,
      extractedText: fetched.text,
      diffSummary,
      fetchedAt: new Date().toISOString(),
    };
    store.webSnapshots[snap.id] = snap;
    ws.activeVersion = nextVer;
    ws.lastCheckedAt = snap.fetchedAt;
    ws.approvalStatus = 'pending';
    saveStore();
    res.json({ webSource: ws, snapshot: snap });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Refresh failed.' });
  }
});

app.post('/api/web-sources/:id/approve', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDb();
  const ws = store.webSources[req.params.id];
  if (!ws) {
    res.status(404).json({ error: 'Website source not found.' });
    return;
  }
  try {
    const legalCase = assertCaseMember(req.user!.id, ws.caseId);
    const snap = Object.values(store.webSnapshots)
      .filter((s) => s.webSourceId === ws.id)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    if (!snap) {
      res.status(400).json({ error: 'No snapshot available to approve.' });
      return;
    }

    const now = new Date().toISOString();
    const docId = ws.documentId && store.documents[ws.documentId] && !store.documents[ws.documentId].isDeleted
      ? ws.documentId
      : crypto.randomUUID();
    const existingDoc = store.documents[docId];
    const nextDocVer = existingDoc ? existingDoc.versionNumber + 1 : 1;

    store.documents[docId] = {
      id: docId,
      caseId: legalCase.id,
      uploadedBy: req.user!.id,
      title: `Web: ${ws.title}`,
      fileName: `web_${ws.id.slice(0, 8)}_v${snap.versionNumber}.txt`,
      mimeType: 'text/plain',
      sizeBytes: Buffer.byteLength(snap.extractedText, 'utf8'),
      hasBinaryFile: false,
      docType: 'Web Snapshot',
      jurisdiction: legalCase.jurisdiction,
      sourceUrl: ws.url,
      tags: ['web-snapshot', 'approved'],
      sha256Hash: snap.contentHash,
      versionNumber: nextDocVer,
      status: 'uploaded',
      progressPct: 10,
      pageCount: 1,
      hasUncertainFields: false,
      signatureVerified: false,
      isDeleted: false,
      createdAt: existingDoc?.createdAt || now,
      updatedAt: now,
    };
    store.versions[`${docId}-v${nextDocVer}`] = {
      id: `${docId}-v${nextDocVer}`,
      documentId: docId,
      versionNumber: nextDocVer,
      changeNote: `Approved web snapshot v${snap.versionNumber}`,
      rawTextSnapshot: snap.extractedText,
      createdAt: now,
    };
    const jobId = crypto.randomUUID();
    store.jobs[jobId] = {
      id: jobId,
      documentId: docId,
      caseId: legalCase.id,
      stage: 'queued',
      attempts: 0,
      maxAttempts: 3,
      batchCursor: 0,
      batchTotal: 1,
      progressPct: 10,
      nextRunAt: now,
      updatedAt: now,
    };
    ws.approvalStatus = 'approved';
    ws.documentId = docId;
    saveStore();
    await runIngestionJob(jobId);

    res.json({ webSource: ws, document: store.documents[docId] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Approval failed.' });
  }
});

// ---------- Custom Templates ----------
app.get('/api/templates', requireAuth, (req: AuthedRequest, res) => {
  const caseId = typeof req.query.caseId === 'string' ? req.query.caseId : undefined;
  const templates = Object.values(getDb().templates).filter(
    (t) => t.userId === req.user!.id || (caseId && t.caseId === caseId)
  );
  res.json({ templates });
});

app.post('/api/templates', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      caseId: z.string().optional(),
      name: z.string().min(2).max(100),
      category: z.string().max(60).optional(),
      promptInstructions: z.string().min(10).max(2000),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template.' });
    return;
  }
  const id = crypto.randomUUID();
  const tpl = {
    id,
    caseId: parsed.data.caseId,
    userId: req.user!.id,
    name: parsed.data.name.trim(),
    category: (parsed.data.category || 'Custom').trim(),
    promptInstructions: parsed.data.promptInstructions.trim(),
    createdAt: new Date().toISOString(),
  };
  getDb().templates[id] = tpl;
  saveStore();
  res.status(201).json({ template: tpl });
});

app.delete('/api/templates/:id', requireAuth, (req: AuthedRequest, res) => {
  const store = getDb();
  const tpl = store.templates[req.params.id];
  if (!tpl || tpl.userId !== req.user!.id) {
    res.status(404).json({ error: 'Template not found.' });
    return;
  }
  delete store.templates[tpl.id];
  saveStore();
  res.json({ ok: true });
});

// ---------- PDF & DOCX Exports with References ----------
app.get('/api/cases/:caseId/exports', requireAuth, (req: AuthedRequest, res) => {
  try {
    assertCaseMember(req.user!.id, req.params.caseId);
    const items = Object.values(getDb().exports)
      .filter((e) => e.record.caseId === req.params.caseId && e.record.userId === req.user!.id)
      .map((e) => {
        const token = signToken(
          { uid: req.user!.id, kind: 'export', exportId: e.record.id, caseId: e.record.caseId },
          300
        );
        return {
          ...e.record,
          downloadUrl: `/api/files/signed/${encodeURIComponent(token)}`,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ exports: items });
  } catch (err: unknown) {
    res.status((err as { status?: number })?.status || 404).json({ error: 'Case not found.' });
  }
});

app.post('/api/cases/:caseId/exports', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const legalCase = assertCaseMember(req.user!.id, req.params.caseId);
    const parsed = z
      .object({
        title: z.string().min(2).max(160),
        format: z.enum(['pdf', 'docx']),
        threadId: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a report title and format (pdf or docx).' });
      return;
    }

    const store = getDb();
    const messages = Object.values(store.messages)
      .filter(
        (m) =>
          m.caseId === legalCase.id &&
          m.userId === req.user!.id &&
          (!parsed.data.threadId || m.threadId === parsed.data.threadId)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const citations = messages.flatMap((m) => m.verifiedClaims || []);
    const buffer =
      parsed.data.format === 'pdf'
        ? await generatePdfReport({
            title: parsed.data.title,
            legalCase,
            messages,
            citations,
          })
        : await generateDocxReport({
            title: parsed.data.title,
            legalCase,
            messages,
            citations,
          });

    const exportId = crypto.randomUUID();
    const fileName = saveExportBinary(exportId, parsed.data.format, buffer);
    const token = signToken(
      { uid: req.user!.id, kind: 'export', exportId, caseId: legalCase.id },
      300
    );
    const record = {
      id: exportId,
      caseId: legalCase.id,
      userId: req.user!.id,
      title: parsed.data.title.trim(),
      format: parsed.data.format,
      citationCount: citations.length,
      createdAt: new Date().toISOString(),
      downloadUrl: `/api/files/signed/${encodeURIComponent(token)}`,
    };
    store.exports[exportId] = { record, fileName };
    saveStore();
    res.status(201).json({ exportRecord: record });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Export generation failed.' });
  }
});

// Error handler for multer / JSON size issues
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'File exceeds the 25 MB upload limit.' });
    return;
  }
  res.status(500).json({ error: 'Unexpected server error.' });
});

async function startServer() {
  if (!ENV.isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(ENV.port, '0.0.0.0', () => {
    console.log(`LegalAssist AI server listening on port ${ENV.port} (mode: ${isSupabaseConfigured() ? 'supabase' : 'local_sandbox'}, gemini: ${isGeminiConfigured() ? 'configured' : 'unset'})`);
  });
}

startServer();
