-- LegalAssist AI — Fresh Supabase Database Setup (PostgreSQL + pgvector)
-- Run this entire script in your Supabase project's SQL Editor (Dashboard -> SQL Editor -> New query).
-- Safe to run on a fresh database. Every table enforces Row-Level Security (RLS) tied to case membership.

-- 1. Extensions
create extension if not exists "pgcrypto";
create extension if not exists "vector";

-- 2. Profiles (mirrors auth.users safely without exposing secrets)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'researcher' check (role in ('lawyer', 'student', 'researcher', 'admin')),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'hinglish')),
  selected_model text not null default 'gemini-helium',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, 'User'), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. Cases & Strict Membership
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  court_or_forum text not null default '',
  jurisdiction text not null default 'India',
  matter_type text not null default 'Commercial Dispute',
  reference_number text not null default '',
  summary text not null default '',
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.case_members (
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

-- Automatically enroll case owner as member
create or replace function public.add_case_owner_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.case_members (case_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (case_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_case_created_add_member on public.cases;
create trigger on_case_created_add_member
  after insert on public.cases
  for each row execute function public.add_case_owner_member();

-- Security definer membership helpers
create or replace function public.is_case_member(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
  );
$$;

create or replace function public.can_edit_case(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
      and cm.role in ('owner', 'editor')
  );
$$;

-- 4. Collections (folders inside a case)
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  name text not null,
  description text not null default '',
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 5. Documents, Versions, Pages, and Chunks (with pgvector + FTS)
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  collection_id uuid references public.collections (id) on delete set null,
  uploaded_by uuid not null references auth.users (id) on delete cascade,
  title text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null default 0,
  storage_path text,
  doc_type text not null default 'Case Record' check (doc_type in (
    'Agreement', 'Legislation', 'Judgment', 'Case Record',
    'Correspondence', 'Web Snapshot', 'Transcript', 'Spreadsheet'
  )),
  jurisdiction text not null default 'India',
  document_date date,
  source_url text,
  tags text[] not null default '{}',
  sha256_hash text,
  duplicate_of uuid references public.documents (id) on delete set null,
  version_number integer not null default 1,
  status text not null default 'uploaded' check (status in (
    'uploaded', 'extracting', 'ocr_review', 'chunking', 'embedding', 'ready', 'failed', 'disabled'
  )),
  progress_pct integer not null default 0 check (progress_pct between 0 and 100),
  error_message text,
  page_count integer not null default 0,
  has_uncertain_fields boolean not null default false,
  signature_verified boolean not null default false,
  is_deleted boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number integer not null,
  storage_path text,
  sha256_hash text,
  change_note text not null default '',
  raw_text_snapshot text,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (document_id, version_number)
);

create table if not exists public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number integer not null default 1,
  page_number integer not null,
  raw_text text not null default '',
  cleaned_text text not null default '',
  ocr_used boolean not null default false,
  ocr_confidence numeric(4, 3),
  suppressed_noise_notes text[] not null default '{}',
  review_flags text[] not null default '{}',
  -- Bounding boxes for PDF.js/image region highlighting: [{text, x, y, w, h, uncertain}]
  coordinates jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (document_id, version_number, page_number)
);

create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  evidence_id text not null,
  document_id uuid not null references public.documents (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number integer not null default 1,
  page_number integer not null default 1,
  clause_ref text,
  section_heading text,
  timestamp_start text,
  timestamp_end text,
  char_start integer,
  char_end integer,
  raw_excerpt text not null,
  cleaned_text text not null,
  document_date date,
  jurisdiction text not null default 'India',
  doc_type text not null default 'Case Record',
  has_exception_or_negation boolean not null default false,
  uncertain_tokens text[] not null default '{}',
  -- Gemini embedding 2 (768-dim default; adjust if using 1536/3072 output dimensionality)
  embedding vector(768),
  fts tsvector generated always as (
    to_tsvector('english', coalesce(section_heading, '') || ' ' || coalesce(clause_ref, '') || ' ' || cleaned_text)
  ) stored,
  created_at timestamptz not null default now()
);

-- 6. Resumable Ingestion Jobs
create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  stage text not null default 'queued' check (stage in (
    'queued', 'extracting', 'ocr_review', 'chunking', 'embedding', 'completed', 'failed'
  )),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  batch_cursor integer not null default 0,
  batch_total integer not null default 1,
  progress_pct integer not null default 0,
  last_error text,
  next_run_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- 7. Research Threads, Messages, Verified Citations & Saved Answers
create table if not exists public.threads (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New Research',
  selected_source_ids uuid[] not null default '{}',
  mode text not null default 'research',
  language text not null default 'en',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.threads (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  structured_payload jsonb,
  verified_claims jsonb not null default '[]'::jsonb,
  omitted_claims jsonb not null default '[]'::jsonb,
  gaps_and_uncertainties text[] not null default '{}',
  model_used text,
  source_mode text not null default 'gemini' check (source_mode in ('gemini', 'local_search')),
  created_at timestamptz not null default now()
);

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  thread_id uuid references public.threads (id) on delete set null,
  message_id uuid references public.messages (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- 8. Website Sources, Snapshots & Approval
create table if not exists public.web_sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  url text not null,
  title text not null,
  is_sitemap boolean not null default false,
  refresh_interval_hours integer not null default 168,
  last_checked_at timestamptz,
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  active_version integer not null default 1,
  document_id uuid references public.documents (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.web_snapshots (
  id uuid primary key default gen_random_uuid(),
  web_source_id uuid not null references public.web_sources (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number integer not null,
  content_hash text not null,
  extracted_text text not null,
  diff_summary text not null default '',
  fetched_at timestamptz not null default now(),
  unique (web_source_id, version_number)
);

-- 9. Custom Templates & Exported Reports
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  category text not null default 'Custom',
  prompt_instructions text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.exports (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  format text not null check (format in ('pdf', 'docx')),
  storage_path text not null,
  citation_count integer not null default 0,
  created_at timestamptz not null default now()
);

-- 10. Indexes for Performance
create index if not exists idx_documents_case_active on public.documents (case_id) where is_deleted = false;
create index if not exists idx_chunks_case_doc on public.document_chunks (case_id, document_id);
create index if not exists idx_chunks_fts on public.document_chunks using gin (fts);
create index if not exists idx_chunks_embedding_hnsw on public.document_chunks using hnsw (embedding vector_cosine_ops);
create index if not exists idx_jobs_pending on public.ingestion_jobs (stage, next_run_at) where stage not in ('completed', 'failed');
create index if not exists idx_messages_thread on public.messages (thread_id, created_at);

-- 11. Hybrid Retrieval RPC (permission-checked, pre-filtered by matter/sources/jurisdiction/date)
create or replace function public.match_case_chunks(
  target_case_id uuid,
  query_text text,
  query_embedding vector(768) default null,
  filter_doc_ids uuid[] default null,
  filter_jurisdiction text default null,
  date_from date default null,
  date_to date default null,
  match_count integer default 18
)
returns table (
  id uuid,
  evidence_id text,
  document_id uuid,
  document_title text,
  doc_type text,
  page_number integer,
  clause_ref text,
  section_heading text,
  timestamp_start text,
  timestamp_end text,
  raw_excerpt text,
  cleaned_text text,
  document_date date,
  has_exception_or_negation boolean,
  uncertain_tokens text[],
  semantic_score double precision,
  keyword_score double precision,
  combined_score double precision
)
language sql
stable
as $$
  select
    c.id,
    c.evidence_id,
    c.document_id,
    d.title as document_title,
    c.doc_type,
    c.page_number,
    c.clause_ref,
    c.section_heading,
    c.timestamp_start,
    c.timestamp_end,
    c.raw_excerpt,
    c.cleaned_text,
    c.document_date,
    c.has_exception_or_negation,
    c.uncertain_tokens,
    case
      when query_embedding is not null and c.embedding is not null
        then 1 - (c.embedding <=> query_embedding)
      else 0
    end as semantic_score,
    case
      when coalesce(trim(query_text), '') <> ''
        then ts_rank_cd(c.fts, plainto_tsquery('english', query_text))
      else 0
    end as keyword_score,
    (
      0.65 * (case when query_embedding is not null and c.embedding is not null then 1 - (c.embedding <=> query_embedding) else 0 end)
      + 0.35 * (case when coalesce(trim(query_text), '') <> '' then least(1.0, ts_rank_cd(c.fts, plainto_tsquery('english', query_text))) else 0 end)
    ) as combined_score
  from public.document_chunks c
  join public.documents d on d.id = c.document_id
  where c.case_id = target_case_id
    and public.is_case_member(target_case_id)
    and d.is_deleted = false
    and d.status = 'ready'
    and c.version_number = d.version_number
    and (filter_doc_ids is null or cardinality(filter_doc_ids) = 0 or c.document_id = any(filter_doc_ids))
    and (filter_jurisdiction is null or filter_jurisdiction = '' or c.jurisdiction = filter_jurisdiction)
    and (date_from is null or c.document_date is null or c.document_date >= date_from)
    and (date_to is null or c.document_date is null or c.document_date <= date_to)
  order by combined_score desc, c.page_number asc
  limit least(greatest(match_count, 1), 60);
$$;

-- 12. Row-Level Security (RLS) on Every Table
alter table public.profiles enable row level security;
alter table public.cases enable row level security;
alter table public.case_members enable row level security;
alter table public.collections enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.document_pages enable row level security;
alter table public.document_chunks enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.threads enable row level security;
alter table public.messages enable row level security;
alter table public.saved_answers enable row level security;
alter table public.web_sources enable row level security;
alter table public.web_snapshots enable row level security;
alter table public.templates enable row level security;
alter table public.exports enable row level security;

-- Profiles
create policy "profiles_select_self" on public.profiles for select using (id = auth.uid());
create policy "profiles_update_self" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- Cases
create policy "cases_select_member" on public.cases for select using (public.is_case_member(id));
create policy "cases_insert_owner" on public.cases for insert with check (owner_id = auth.uid());
create policy "cases_update_editor" on public.cases for update using (public.can_edit_case(id));
create policy "cases_delete_owner" on public.cases for delete using (owner_id = auth.uid());

-- Case members
create policy "case_members_select_member" on public.case_members for select using (public.is_case_member(case_id));
create policy "case_members_manage_owner" on public.case_members for all using (
  exists (select 1 from public.cases c where c.id = case_id and c.owner_id = auth.uid())
);

-- Collections
create policy "collections_select" on public.collections for select using (public.is_case_member(case_id));
create policy "collections_write" on public.collections for all using (public.can_edit_case(case_id)) with check (public.can_edit_case(case_id));

-- Documents & derived tables
create policy "documents_select" on public.documents for select using (public.is_case_member(case_id));
create policy "documents_insert" on public.documents for insert with check (public.can_edit_case(case_id) and uploaded_by = auth.uid());
create policy "documents_update" on public.documents for update using (public.can_edit_case(case_id));
create policy "documents_delete" on public.documents for delete using (public.can_edit_case(case_id));

create policy "doc_versions_select" on public.document_versions for select using (public.is_case_member(case_id));
create policy "doc_versions_write" on public.document_versions for all using (public.can_edit_case(case_id)) with check (public.can_edit_case(case_id));

create policy "doc_pages_select" on public.document_pages for select using (public.is_case_member(case_id));
create policy "doc_pages_write" on public.document_pages for all using (public.can_edit_case(case_id)) with check (public.can_edit_case(case_id));

create policy "doc_chunks_select" on public.document_chunks for select using (public.is_case_member(case_id));
create policy "doc_chunks_write" on public.document_chunks for all using (public.can_edit_case(case_id)) with check (public.can_edit_case(case_id));

create policy "jobs_select" on public.ingestion_jobs for select using (public.is_case_member(case_id));
create policy "jobs_write" on public.ingestion_jobs for all using (public.can_edit_case(case_id)) with check (public.can_edit_case(case_id));

-- Threads, messages, saved answers
create policy "threads_select" on public.threads for select using (public.is_case_member(case_id));
create policy "threads_write" on public.threads for all using (public.is_case_member(case_id) and user_id = auth.uid()) with check (public.is_case_member(case_id) and user_id = auth.uid());

create policy "messages_select" on public.messages for select using (public.is_case_member(case_id));
create policy "messages_write" on public.messages for all using (public.is_case_member(case_id) and user_id = auth.uid()) with check (public.is_case_member(case_id) and user_id = auth.uid());

create policy "saved_answers_select" on public.saved_answers for select using (public.is_case_member(case_id) and user_id = auth.uid());
create policy "saved_answers_write" on public.saved_answers for all using (public.is_case_member(case_id) and user_id = auth.uid()) with check (public.is_case_member(case_id) and user_id = auth.uid());

-- Web sources & snapshots
create policy "web_sources_select" on public.web_sources for select using (public.is_case_member(case_id));
create policy "web_sources_write" on public.web_sources for all using (public.can_edit_case(case_id)) with check (public.can_edit_case(case_id));

create policy "web_snapshots_select" on public.web_snapshots for select using (public.is_case_member(case_id));
create policy "web_snapshots_write" on public.web_snapshots for all using (public.can_edit_case(case_id)) with check (public.can_edit_case(case_id));

-- Templates & exports
create policy "templates_select" on public.templates for select using (user_id = auth.uid() or (case_id is not null and public.is_case_member(case_id)));
create policy "templates_write" on public.templates for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "exports_select" on public.exports for select using (public.is_case_member(case_id) and user_id = auth.uid());
create policy "exports_write" on public.exports for all using (public.is_case_member(case_id) and user_id = auth.uid()) with check (public.is_case_member(case_id) and user_id = auth.uid());

-- 13. Private Storage Buckets & Path-Based Policies
-- Object path convention: {case_id}/{user_id}/{filename}
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'legal-documents',
    'legal-documents',
    false,
    52428800,
    array[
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
      'audio/wav',
      'audio/webm',
      'video/mp4',
      'video/webm'
    ]
  ),
  (
    'legal-exports',
    'legal-exports',
    false,
    26214400,
    array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ]
  )
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit;

create policy "legal_docs_read_member"
on storage.objects for select
using (
  bucket_id = 'legal-documents'
  and public.is_case_member(nullif(split_part(name, '/', 1), '')::uuid)
);

create policy "legal_docs_insert_editor"
on storage.objects for insert
with check (
  bucket_id = 'legal-documents'
  and public.can_edit_case(nullif(split_part(name, '/', 1), '')::uuid)
);

create policy "legal_docs_delete_editor"
on storage.objects for delete
using (
  bucket_id = 'legal-documents'
  and public.can_edit_case(nullif(split_part(name, '/', 1), '')::uuid)
);

create policy "legal_exports_read_owner"
on storage.objects for select
using (
  bucket_id = 'legal-exports'
  and public.is_case_member(nullif(split_part(name, '/', 1), '')::uuid)
  and split_part(name, '/', 2) = auth.uid()::text
);

create policy "legal_exports_insert_owner"
on storage.objects for insert
with check (
  bucket_id = 'legal-exports'
  and public.is_case_member(nullif(split_part(name, '/', 1), '')::uuid)
  and split_part(name, '/', 2) = auth.uid()::text
);
