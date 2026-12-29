import dotenv from 'dotenv';
import crypto from 'crypto';

dotenv.config();

// Exact four environment variables in order:
// 1. NEXT_PUBLIC_SUPABASE_URL (public)
// 2. NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (public)
// 3. SUPABASE_SECRET_KEY (server-only)
// 4. GEMINI_API_KEY (server-only)
export const ENV = {
  supabaseUrl: (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim(),
  supabasePublishableKey: (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim(),
  supabaseSecretKey: (process.env.SUPABASE_SECRET_KEY || '').trim(),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  appUrl: (process.env.APP_URL || 'http://localhost:3000').trim(),
  port: Number(process.env.PORT || 3000),
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  isProd: process.env.NODE_ENV === 'production',
};

export function isSupabaseConfigured(): boolean {
  return Boolean(
    ENV.supabaseUrl &&
      ENV.supabasePublishableKey &&
      ENV.supabaseSecretKey &&
      ENV.supabaseUrl.startsWith('http')
  );
}

export function isGeminiConfigured(): boolean {
  return Boolean(ENV.geminiApiKey && ENV.geminiApiKey.length > 8);
}

export const SUPPORTED_UPLOAD_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/webm',
  'audio/ogg',
  'video/mp4',
  'video/webm',
]);

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per file
