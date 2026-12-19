-- Neutralize unverified hardcoded university names and align practice exam duration
-- in public.starter_sets (idempotent cleanup migration).

UPDATE public.starter_sets
SET
  institution_tag = 'GENERAL',
  title = 'EC101 Microeconomics: Elasticity & Consumer Equilibrium'
WHERE id = 'starter-unza-ec101-quizlet';

UPDATE public.starter_sets
SET
  institution_tag = 'GENERAL',
  title = 'CS110: Complexity & Data Structures'
WHERE id = 'starter-mulungushi-cs110-quizlet';

UPDATE public.starter_sets
SET
  institution_tag = 'GENERAL',
  title = 'EC201 Macroeconomics & Monetary Policy Mock Exam',
  duration_mins = 10
WHERE id = 'starter-unza-ec201-exam';

UPDATE public.starter_sets
SET
  duration_mins = 10
WHERE id = 'starter-ecz-bio-exam';
