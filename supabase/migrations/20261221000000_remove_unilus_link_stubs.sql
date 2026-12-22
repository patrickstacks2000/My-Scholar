-- Remove the 3 seeded global UNILUS external link-stub rows from public.resources.
-- Idempotent: safe to run multiple times.

DELETE FROM public.resources
WHERE id IN (
  'c00dacff-9b56-4350-90eb-b7d4e14a5cb9',
  'ee57d98e-9fa5-44ee-aea5-44add0e7a2c3',
  '4f409b6b-0cce-4418-92d2-76c52a6c9b9b'
)
AND uploaded_by IS NULL
AND contributor_id IS NULL;

DELETE FROM public.resources
WHERE uploaded_by IS NULL
  AND contributor_id IS NULL
  AND (
    external_url ILIKE '%studocu.com/row/institution/university-of-lusaka%'
    OR external_url ILIKE '%coursehero.com/sitemap/schools/126410-University-of-Lusaka%'
    OR external_url ILIKE '%scribd.com/document/805931768/2019-final-exam-past-paper%'
    OR media_url ILIKE '%studocu.com/row/institution/university-of-lusaka%'
    OR media_url ILIKE '%coursehero.com/sitemap/schools/126410-University-of-Lusaka%'
    OR media_url ILIKE '%scribd.com/document/805931768/2019-final-exam-past-paper%'
  );
