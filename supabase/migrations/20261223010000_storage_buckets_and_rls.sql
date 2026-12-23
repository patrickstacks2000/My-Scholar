-- Ensure My Scholar storage buckets exist with safe limits, MIME allowlists,
-- and working RLS policies for authenticated uploads.
-- Safe and idempotent to run in the Supabase SQL Editor.

-- 1. Create / update buckets
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'scholar-files',
    'scholar-files',
    true,
    52428800, -- 50 MB
    ARRAY[
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'text/csv',
      'text/markdown',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'application/octet-stream'
    ]
  ),
  (
    'social-hub-files',
    'social-hub-files',
    true,
    52428800, -- 50 MB
    ARRAY[
      'video/mp4',
      'video/webm',
      'video/quicktime',
      'video/x-m4v',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'text/csv',
      'application/octet-stream'
    ]
  ),
  (
    'lecturer-credentials',
    'lecturer-credentials',
    true,
    10485760, -- 10 MB
    ARRAY[
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream'
    ]
  )
ON CONFLICT (id) DO UPDATE SET
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. scholar-files policies (File Hub documents, past papers, slides, notes)
DROP POLICY IF EXISTS scholar_files_public_read ON storage.objects;
CREATE POLICY scholar_files_public_read ON storage.objects
  FOR SELECT
  USING (bucket_id = 'scholar-files');

DROP POLICY IF EXISTS scholar_files_auth_insert ON storage.objects;
CREATE POLICY scholar_files_auth_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'scholar-files'
    AND auth.uid() IS NOT NULL
    AND COALESCE(owner, auth.uid()) = auth.uid()
  );

DROP POLICY IF EXISTS scholar_files_owner_or_admin_update ON storage.objects;
CREATE POLICY scholar_files_owner_or_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'scholar-files'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  )
  WITH CHECK (
    bucket_id = 'scholar-files'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  );

DROP POLICY IF EXISTS scholar_files_owner_or_admin_delete ON storage.objects;
CREATE POLICY scholar_files_owner_or_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'scholar-files'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  );

-- 3. social-hub-files policies (Video Hub uploads + Social Hub attachments)
DROP POLICY IF EXISTS social_hub_files_public_read ON storage.objects;
CREATE POLICY social_hub_files_public_read ON storage.objects
  FOR SELECT
  USING (bucket_id = 'social-hub-files');

DROP POLICY IF EXISTS social_hub_files_auth_insert ON storage.objects;
CREATE POLICY social_hub_files_auth_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'social-hub-files'
    AND auth.uid() IS NOT NULL
    AND COALESCE(owner, auth.uid()) = auth.uid()
  );

DROP POLICY IF EXISTS social_hub_files_owner_or_admin_update ON storage.objects;
CREATE POLICY social_hub_files_owner_or_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'social-hub-files'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  )
  WITH CHECK (
    bucket_id = 'social-hub-files'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  );

DROP POLICY IF EXISTS social_hub_files_owner_or_admin_delete ON storage.objects;
CREATE POLICY social_hub_files_owner_or_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'social-hub-files'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  );

-- 4. lecturer-credentials policies (scoped to caller's own folder <uid>/...)
DROP POLICY IF EXISTS lecturer_credentials_owner_or_admin_read ON storage.objects;
CREATE POLICY lecturer_credentials_owner_or_admin_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'lecturer-credentials'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  );

DROP POLICY IF EXISTS lecturer_credentials_owner_insert ON storage.objects;
CREATE POLICY lecturer_credentials_owner_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'lecturer-credentials'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS lecturer_credentials_owner_update ON storage.objects;
CREATE POLICY lecturer_credentials_owner_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'lecturer-credentials'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'lecturer-credentials'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS lecturer_credentials_owner_or_admin_delete ON storage.objects;
CREATE POLICY lecturer_credentials_owner_or_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'lecturer-credentials'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      )
    )
  );
