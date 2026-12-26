-- Expand public.resources category CHECK constraint to allow all File Hub, Video Hub, and legacy categories.
ALTER TABLE public.resources
  DROP CONSTRAINT IF EXISTS resources_category_check;

ALTER TABLE public.resources
  ADD CONSTRAINT resources_category_check
  CHECK (
    category IN (
      -- File Hub categories
      'past_paper',
      'lecture_slides',
      'lecture_notes',
      'syllabus',
      'study_guide',
      'textbook',
      'reference_book',
      'other_material',
      -- Video Hub categories
      'lecture_recording',
      'exam_walkthrough',
      'tutorial_lab',
      'crash_course',
      'video_lesson',
      -- Legacy aliases
      'lecture_note',
      'book',
      'article'
    )
  );
