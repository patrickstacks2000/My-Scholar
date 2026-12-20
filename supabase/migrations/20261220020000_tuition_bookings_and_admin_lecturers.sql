-- Idempotent migration for Admin Lecturers directory & Tuition Booking mobile money flow

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS verification_status text;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.tuition_bookings
  ADD COLUMN IF NOT EXISTS topic_note text,
  ADD COLUMN IF NOT EXISTS payment_id uuid,
  ADD COLUMN IF NOT EXISTS payment_reference text,
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS lecturer_note text,
  ADD COLUMN IF NOT EXISTS responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_payments_category_status
  ON public.payments (payment_category, status);

CREATE INDEX IF NOT EXISTS idx_tuition_bookings_lecturer_status
  ON public.tuition_bookings (lecturer_id, status);

CREATE INDEX IF NOT EXISTS idx_tuition_bookings_student_created
  ON public.tuition_bookings (student_id, created_at DESC);
