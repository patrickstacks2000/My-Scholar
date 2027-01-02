import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, Loader2, Plus, RefreshCw, Sparkles, Upload } from 'lucide-react';
import { cachedAsync, invalidateClientCache } from '../utils/clientCache';
import { extractPdfText } from '../utils/pdfExtractor';
import { courseApi, type StudioAssessment, type StudioCourse, type StudioModule, type StudioQuestion } from '../utils/courseStudioApi';
import type { Profile } from '../utils/academic';

interface LecturerCourseStudioProps {
  profile: Profile;
}

const emptyCourse = {
  title: '',
  slug: '',
  summary: '',
  category: 'General',
  institution_code: 'GEN',
  price_zmw: '50',
  preview_slide_limit: '2',
};

function slugify(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function LecturerCourseStudio({ profile }: LecturerCourseStudioProps) {
  const [courses, setCourses] = useState<StudioCourse[]>([]);
  const [courseId, setCourseId] = useState('');
  const [form, setForm] = useState(emptyCourse);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [moduleTitle, setModuleTitle] = useState('');
  const [moduleContent, setModuleContent] = useState('');
  const [moduleSummary, setModuleSummary] = useState('');
  const [moduleFile, setModuleFile] = useState<File | null>(null);
  const [modulePreview, setModulePreview] = useState(true);
  const [customSlides, setCustomSlides] = useState<Array<{ title: string; body: string; speakerNotes: string }>>([]);
  const [assessmentTitle, setAssessmentTitle] = useState('');
  const [assessmentType, setAssessmentType] = useState<StudioAssessment['assessment_type']>('quiz');
  const [timeLimit, setTimeLimit] = useState('600');
  const [passScore, setPassScore] = useState('50');
  const [maxAttempts, setMaxAttempts] = useState('1');
  const [shuffle, setShuffle] = useState(false);
  const [publishAssessment, setPublishAssessment] = useState(false);
  const [questionType, setQuestionType] = useState<StudioQuestion['question_type']>('mcq');
  const [questionPrompt, setQuestionPrompt] = useState('');
  const [questionOptions, setQuestionOptions] = useState('');
  const [correctAnswer, setCorrectAnswer] = useState('0');
  const [shortAnswerKey, setShortAnswerKey] = useState('');
  const [questionExplanation, setQuestionExplanation] = useState('');
  const [questionPoints, setQuestionPoints] = useState('1');
  const [questions, setQuestions] = useState<StudioQuestion[]>([]);

  const selectedCourse = useMemo(() => courses.find((course) => course.id === courseId) ?? null, [courses, courseId]);

  const studioCacheKey = `lecturer:studio_courses:${profile.id}`;

  const loadCourses = async (forceRefresh: boolean = false) => {
    setLoading(true);
    setError('');
    try {
      const response = await cachedAsync(
        studioCacheKey,
        60_000,
        () => courseApi<{ courses: StudioCourse[] }>('/api/lecturer/courses'),
        { forceRefresh }
      );
      setCourses(response.courses);
      if (!courseId && response.courses[0]) selectCourse(response.courses[0]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load course studio.');
    } finally {
      setLoading(false);
    }
  };

  const selectCourse = (course: StudioCourse) => {
    setCourseId(course.id);
    setForm({
      title: course.title,
      slug: course.slug,
      summary: course.summary ?? '',
      category: course.category ?? 'General',
      institution_code: course.institution_code,
      price_zmw: String(course.price_zmw),
      preview_slide_limit: String(course.preview_slide_limit),
    });
  };

  useEffect(() => {
    void loadCourses(false);
  }, [profile.id]);

  const saveCourse = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    const body = {
      ...form,
      slug: form.slug || slugify(form.title),
      price_zmw: Number(form.price_zmw),
      preview_slide_limit: Number(form.preview_slide_limit),
      instructor_display_name: profile.full_name || profile.username,
      is_published: selectedCourse?.is_published ?? false,
    };
    try {
      if (courseId) {
        const { course } = await courseApi<{ course: StudioCourse }>(`/api/lecturer/courses/${courseId}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        setCourses((items) => items.map((item) => item.id === courseId ? { ...item, ...course } : item));
        invalidateClientCache(studioCacheKey);
        invalidateClientCache('short_courses:catalog');
        setMessage('Course details saved.');
      } else {
        const { course } = await courseApi<{ course: StudioCourse }>('/api/lecturer/courses', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        const fullCourse = { ...course, modules: [], assessments: [] };
        setCourses((items) => [fullCourse, ...items]);
        selectCourse(fullCourse);
        invalidateClientCache(studioCacheKey);
        invalidateClientCache('short_courses:catalog');
        window.history.replaceState(null, '', '/lecturer/courses');
        setMessage('Course draft created. Add modules and assessments before publishing.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save course.');
    } finally {
      setBusy(false);
    }
  };

  const addModule = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedCourse) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      let file: { name: string; base64: string } | undefined;
      if (moduleFile) {
        const bytes = new Uint8Array(await moduleFile.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        file = { name: moduleFile.name, base64: btoa(binary) };
      }
      const { module } = await courseApi<{ module: StudioModule }>(
        `/api/lecturer/courses/${selectedCourse.id}/modules`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: moduleTitle,
            content: moduleContent,
            summary: moduleSummary,
            is_preview: modulePreview,
            slides_json: customSlides.filter((s) => s.title.trim() || s.body.trim()),
            file,
          }),
        },
      );
      setCourses((items) => items.map((course) => course.id === selectedCourse.id
        ? { ...course, modules: [...course.modules, module] }
        : course));
      setModuleTitle('');
      setModuleContent('');
      setModuleSummary('');
      setModuleFile(null);
      setCustomSlides([]);
      setModulePreview(true);
      setMessage(
        module.file_sha256
          ? `PDF validated (${module.page_count} pages); SHA-256 deduplication passed.`
          : customSlides.length > 0
            ? `Module added with ${customSlides.length} custom slide${customSlides.length === 1 ? '' : 's'}.`
            : 'Module added.'
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to add course module.');
    } finally {
      setBusy(false);
    }
  };

  const updateModule = async (module: StudioModule, patch: { position?: number; is_preview?: boolean }) => {
    if (!selectedCourse) return;
    setBusy(true);
    setError('');
    try {
      const { module: updated } = await courseApi<{ module: StudioModule }>(
        `/api/lecturer/courses/${selectedCourse.id}/modules/${module.id}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      setCourses((items) => items.map((course) => {
        if (course.id !== selectedCourse.id) return course;
        const modules = course.modules.map((item) => item.id === updated.id ? updated : item)
          .sort((a, b) => a.position - b.position);
        if (patch.position !== undefined) {
          const reordered = [...modules];
          const from = reordered.findIndex((item) => item.id === updated.id);
          const to = Math.max(0, Math.min(reordered.length - 1, patch.position));
          const [moved] = reordered.splice(from, 1);
          reordered.splice(to, 0, moved);
          return { ...course, modules: reordered.map((item, position) => ({ ...item, position })) };
        }
        return { ...course, modules };
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update module.');
    } finally {
      setBusy(false);
    }
  };

  const runAiAssist = async (task: 'summary' | 'questions') => {
    const notes = moduleContent.trim();
    if (!notes) {
      setError('Add or extract module notes before using AI Assist.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await courseApi<{ draft: string }>('/api/lecturer/courses/ai-assist', {
        method: 'POST',
        body: JSON.stringify({ task, notes }),
      });
      if (task === 'summary') {
        setModuleSummary(response.draft);
      } else {
        try {
          const parsed = JSON.parse(response.draft) as { questions?: StudioQuestion[] };
          const suggested = Array.isArray(parsed.questions) ? parsed.questions : [];
          const accepted = suggested.flatMap((question): StudioQuestion[] => {
            const options = Array.isArray(question.options_json)
              ? question.options_json.map(String)
              : [];
            if (
              !['mcq', 'true_false', 'short_answer'].includes(question.question_type) ||
              typeof question.prompt !== 'string' ||
              !question.prompt.trim() ||
              (question.question_type === 'mcq' &&
                (options.length < 2 ||
                  typeof question.correct_answer_json !== 'number' ||
                  !Number.isInteger(question.correct_answer_json) ||
                  Number(question.correct_answer_json) < 0 ||
                  Number(question.correct_answer_json) >= options.length)) ||
              (question.question_type === 'true_false' &&
                typeof question.correct_answer_json !== 'boolean')
            ) return [];
            return [{
              ...question,
              options_json: question.question_type === 'true_false' ? ['True', 'False'] : options,
              points: Number(question.points) > 0 ? Number(question.points) : 1,
              explanation: typeof question.explanation === 'string' ? question.explanation : '',
            }];
          });
          if (!accepted.length) throw new Error('No reviewable questions were returned.');
          setQuestions((existing) => [...existing, ...accepted]);
        } catch {
          setQuestionPrompt(response.draft);
          setMessage('AI draft generated as text; edit it into a question before adding it.');
          return;
        }
      }
      setMessage('AI draft generated. Review and edit it before saving or publishing.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'AI Assist failed.');
    } finally {
      setBusy(false);
    }
  };

  const addQuestion = () => {
    if (!questionPrompt.trim()) {
      setError('Enter a question prompt before adding it.');
      return;
    }
    const options = questionOptions.split('\n').map((option) => option.trim()).filter(Boolean);
    if (questionType === 'mcq' && options.length < 2) {
      setError('MCQ questions need at least two options, one on each line.');
      return;
    }
    const parsedMcqIndex = Math.max(0, Math.min(options.length - 1, Number(correctAnswer) || 0));
    const answer = questionType === 'mcq'
      ? parsedMcqIndex
      : questionType === 'true_false'
        ? correctAnswer === 'true'
        : shortAnswerKey.trim() || null;
    if (questionType === 'short_answer' && !shortAnswerKey.trim()) {
      setError('Enter the expected answer or marking rubric for this short-answer question.');
      return;
    }
    setQuestions((items) => [...items, {
      question_type: questionType,
      prompt: questionPrompt.trim(),
      options_json: questionType === 'true_false' ? ['True', 'False'] : options,
      correct_answer_json: answer,
      points: Number(questionPoints) || 1,
      explanation: questionExplanation.trim(),
    }]);
    setQuestionPrompt('');
    setQuestionOptions('');
    setShortAnswerKey('');
    setQuestionExplanation('');
    setCorrectAnswer(questionType === 'true_false' ? 'true' : '0');
    setError('');
  };

  const createAssessment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedCourse || !questions.length) {
      setError('Add at least one assessment question.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { assessment } = await courseApi<{ assessment: StudioAssessment }>(
        `/api/lecturer/courses/${selectedCourse.id}/assessments`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: assessmentTitle,
            assessment_type: assessmentType,
            time_limit_seconds: Number(timeLimit),
            pass_score_pct: Number(passScore),
            max_attempts: Number(maxAttempts),
            shuffle_questions: shuffle,
            is_published: publishAssessment,
            questions,
          }),
        },
      );
      setCourses((items) => items.map((course) => course.id === selectedCourse.id
        ? { ...course, assessments: [...course.assessments, assessment] }
        : course));
      setQuestions([]);
      setAssessmentTitle('');
      setMessage('Assessment saved with server-side answer keys.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create assessment.');
    } finally {
      setBusy(false);
    }
  };

  const setCoursePublished = async (is_published: boolean) => {
    if (!selectedCourse) return;
    setBusy(true);
    setError('');
    try {
      await courseApi(`/api/lecturer/courses/${selectedCourse.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_published }),
      });
      setCourses((items) => items.map((course) => course.id === selectedCourse.id ? { ...course, is_published } : course));
      setMessage(is_published ? 'Course is now published.' : 'Course saved as a draft.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to publish course.');
    } finally {
      setBusy(false);
    }
  };

  const setAssessmentPublished = async (assessment: StudioAssessment) => {
    if (!selectedCourse) return;
    setBusy(true);
    setError('');
    try {
      const { assessment: updated } = await courseApi<{ assessment: StudioAssessment }>(
        `/api/lecturer/courses/${selectedCourse.id}/assessments/${assessment.id}`,
        { method: 'PATCH', body: JSON.stringify({ is_published: !assessment.is_published }) },
      );
      setCourses((items) => items.map((course) => course.id === selectedCourse.id
        ? { ...course, assessments: course.assessments.map((item) => item.id === updated.id ? updated : item) }
        : course));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update assessment.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="p-8 text-slate-600"><Loader2 className="inline h-4 w-4 animate-spin" /> Loading Course Studio…</div>;

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-5 sm:p-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-[#1E3A5F]">Lecturer workspace</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-slate-900">Course &amp; Assessment Studio</h1>
          <p className="mt-2 text-sm text-slate-600">Create short courses, upload materials, and prepare assessed learning.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadCourses(true)}
          disabled={loading}
          className="inline-flex items-center gap-2 self-start rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <aside className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-slate-900">Your courses</h2>
            <button type="button" onClick={() => { setCourseId(''); setForm(emptyCourse); }} className="rounded-md p-1.5 text-[#1E3A5F] hover:bg-slate-100" aria-label="Create course"><Plus className="h-4 w-4" /></button>
          </div>
          {!courses.length && <p className="text-sm text-slate-500">No courses yet.</p>}
          {courses.map((course) => (
            <button key={course.id} type="button" onClick={() => selectCourse(course)} className={`w-full rounded-lg border p-3 text-left text-sm ${course.id === courseId ? 'border-[#1E3A5F] bg-blue-50' : 'border-slate-200 hover:bg-slate-50'}`}>
              <span className="block font-medium text-slate-900">{course.title}</span>
              <span className="mt-1 block text-xs text-slate-500">{course.institution_code} · ZMW {course.price_zmw} · {course.is_published ? 'Published' : 'Draft'}</span>
            </button>
          ))}
        </aside>

        <div className="space-y-6">
          <form onSubmit={saveCourse} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
            <div className="sm:col-span-2 flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">{courseId ? 'Edit course' : 'Create a short course'}</h2>
              {selectedCourse && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">Lecturer-led</span>}
            </div>
            <label className="text-sm text-slate-700">Title<input required minLength={4} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value, slug: form.slug || slugify(e.target.value) })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
            <label className="text-sm text-slate-700">Slug<input required value={form.slug} onChange={(e) => setForm({ ...form, slug: slugify(e.target.value) })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
            <label className="text-sm text-slate-700">Institution code<input required placeholder="UNZA, CBU, ECZ" value={form.institution_code} onChange={(e) => setForm({ ...form, institution_code: e.target.value.toUpperCase() })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
            <div className="text-sm text-slate-700">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="studio-price-zmw">Price (ZMW 0–500)</label>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, price_zmw: '0' })}
                  className={`rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    Number(form.price_zmw) === 0
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Make Free (ZMW 0)
                </button>
              </div>
              <input
                id="studio-price-zmw"
                required
                type="number"
                min="0"
                max="500"
                step="0.01"
                value={form.price_zmw}
                onChange={(e) => setForm({ ...form, price_zmw: e.target.value })}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <label className="text-sm text-slate-700">Preview slide limit<input required type="number" min="0" max="50" value={form.preview_slide_limit} onChange={(e) => setForm({ ...form, preview_slide_limit: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
            <label className="text-sm text-slate-700">Category<input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
            <label className="text-sm text-slate-700 sm:col-span-2">Summary<textarea rows={2} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
            <div className="sm:col-span-2 flex flex-wrap gap-2">
              <button disabled={busy} className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? 'Saving…' : courseId ? 'Save course' : 'Create course'}</button>
              {selectedCourse && <button type="button" disabled={busy} onClick={() => void setCoursePublished(!selectedCourse.is_published)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">{selectedCourse.is_published ? 'Unpublish' : 'Publish course'}</button>}
              <a href={selectedCourse ? `/courses/${selectedCourse.slug}` : '#'} className={`rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 ${!selectedCourse ? 'pointer-events-none opacity-50' : ''}`}>Preview course</a>
            </div>
          </form>

          {selectedCourse && <>
            <form onSubmit={addModule} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center gap-2"><BookOpen className="h-5 w-5 text-[#1E3A5F]" /><h2 className="font-semibold text-slate-900">Modules &amp; slide decks</h2></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input required placeholder="Module title" value={moduleTitle} onChange={(e) => setModuleTitle(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <label className="flex items-center gap-2 text-sm text-slate-700"><Upload className="h-4 w-4" /><input type="file" accept="application/pdf,.pdf" onChange={async (e) => {
                  const selected = e.target.files?.[0] ?? null;
                  setModuleFile(selected);
                  if (!selected) return;
                  setError('');
                  try {
                    const extracted = await extractPdfText(selected);
                    if (extracted.pageCount > 200) throw new Error('Slide decks are limited to 200 pages.');
                    if (!moduleContent.trim()) setModuleContent(extracted.text);
                  } catch (reason) {
                    setError(reason instanceof Error ? reason.message : 'Unable to read PDF notes.');
                  }
                }} className="min-w-0 text-xs" /></label>
              </div>
              <textarea rows={3} placeholder="Module notes / extracted slide text (optional if adding custom slides below)" value={moduleContent} onChange={(e) => setModuleContent(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              {/* Custom Slides Builder */}
              <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Custom Slides ({customSlides.length})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Add your own lesson slides directly without uploading a PDF.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCustomSlides((prev) => [
                        ...prev,
                        { title: `Slide ${prev.length + 1}`, body: '', speakerNotes: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1E3A5F]/30 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1E3A5F] hover:bg-blue-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Slide</span>
                  </button>
                </div>
                {customSlides.map((slide, sIdx) => (
                  <div key={sIdx} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E3A5F]">
                        Slide {sIdx + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={sIdx === 0}
                          onClick={() =>
                            setCustomSlides((prev) => {
                              const next = [...prev];
                              [next[sIdx - 1], next[sIdx]] = [next[sIdx], next[sIdx - 1]];
                              return next;
                            })
                          }
                          aria-label="Move slide up"
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={sIdx === customSlides.length - 1}
                          onClick={() =>
                            setCustomSlides((prev) => {
                              const next = [...prev];
                              [next[sIdx + 1], next[sIdx]] = [next[sIdx], next[sIdx + 1]];
                              return next;
                            })
                          }
                          aria-label="Move slide down"
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCustomSlides((prev) => prev.filter((_, idx) => idx !== sIdx))
                          }
                          className="rounded px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      placeholder="Slide title"
                      value={slide.title}
                      onChange={(e) =>
                        setCustomSlides((prev) =>
                          prev.map((item, idx) => (idx === sIdx ? { ...item, title: e.target.value } : item))
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                    <textarea
                      rows={2}
                      placeholder="Slide content / key bullet points"
                      value={slide.body}
                      onChange={(e) =>
                        setCustomSlides((prev) =>
                          prev.map((item, idx) => (idx === sIdx ? { ...item, body: e.target.value } : item))
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                    <input
                      type="text"
                      placeholder="Speaker notes / exam tip (optional)"
                      value={slide.speakerNotes}
                      onChange={(e) =>
                        setCustomSlides((prev) =>
                          prev.map((item, idx) => (idx === sIdx ? { ...item, speakerNotes: e.target.value } : item))
                        )
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
                    />
                  </div>
                ))}
              </div>
              <textarea rows={2} placeholder="Module summary" value={moduleSummary} onChange={(e) => setModuleSummary(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" disabled={busy} onClick={() => void runAiAssist('summary')} className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E3A5F]/30 px-3 py-2 text-sm text-[#1E3A5F]"><Sparkles className="h-4 w-4" />AI summary</button>
                <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={modulePreview} onChange={(e) => setModulePreview(e.target.checked)} />Include module in free preview</label>
                <button disabled={busy} className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm text-white">Add module</button>
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {selectedCourse.modules.map((module, index) => (
                  <div key={module.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                    <div><span className="font-medium">{index + 1}. {module.title}</span><span className="ml-2 text-xs text-slate-500">{module.page_count ? `${module.page_count} pages` : 'Notes'} {module.is_preview ? '· Preview' : '· Gated'}</span></div>
                    <div className="flex gap-1">
                      <button type="button" aria-label="Move module up" disabled={!index || busy} onClick={() => void updateModule(module, { position: index - 1 })} className="rounded p-1.5 hover:bg-slate-100"><ArrowUp className="h-4 w-4" /></button>
                      <button type="button" aria-label="Move module down" disabled={index === selectedCourse.modules.length - 1 || busy} onClick={() => void updateModule(module, { position: index + 1 })} className="rounded p-1.5 hover:bg-slate-100"><ArrowDown className="h-4 w-4" /></button>
                      <button type="button" disabled={busy} onClick={() => void updateModule(module, { is_preview: !module.is_preview })} className="rounded border border-slate-300 px-2 py-1 text-xs">{module.is_preview ? 'Gate' : 'Preview'}</button>
                    </div>
                  </div>
                ))}
              </div>
            </form>

            <form onSubmit={createAssessment} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold text-slate-900">Assessment builder</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <input required placeholder="Assessment title" value={assessmentTitle} onChange={(e) => setAssessmentTitle(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <select value={assessmentType} onChange={(e) => setAssessmentType(e.target.value as StudioAssessment['assessment_type'])} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  <option value="quiz">Quiz</option><option value="test">Test</option><option value="exam">Exam</option><option value="practice_set">Practice set</option>
                </select>
                <label className="text-xs text-slate-600">Time limit (seconds)<input type="number" min="0" value={timeLimit} onChange={(e) => setTimeLimit(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label>
                <label className="text-xs text-slate-600">Pass score (%)<input type="number" min="0" max="100" value={passScore} onChange={(e) => setPassScore(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label>
                <label className="text-xs text-slate-600">Maximum attempts<input type="number" min="1" value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />Shuffle questions</label>
              </div>
              <div className="space-y-3 rounded-lg bg-slate-50 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <select
                    value={questionType}
                    onChange={(e) => {
                      const next = e.target.value as StudioQuestion['question_type'];
                      setQuestionType(next);
                      setCorrectAnswer(next === 'true_false' ? 'true' : '0');
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="mcq">Multiple choice</option>
                    <option value="true_false">True / False</option>
                    <option value="short_answer">Short answer</option>
                  </select>
                  <input type="number" min="0.1" step="0.1" value={questionPoints} onChange={(e) => setQuestionPoints(e.target.value)} aria-label="Question points" placeholder="Points" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <textarea rows={2} placeholder="Question prompt" value={questionPrompt} onChange={(e) => setQuestionPrompt(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                {questionType === 'mcq' && (() => {
                  const parsedOpts = questionOptions.split('\n').map((o) => o.trim()).filter(Boolean);
                  return (
                    <>
                      <textarea rows={3} placeholder="One answer option per line (minimum 2 options)" value={questionOptions} onChange={(e) => setQuestionOptions(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                      <label className="block text-xs font-medium text-slate-700">
                        Correct Answer Key *
                        <select
                          value={correctAnswer}
                          onChange={(e) => setCorrectAnswer(e.target.value)}
                          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          {parsedOpts.length > 0 ? (
                            parsedOpts.map((opt, idx) => (
                              <option key={idx} value={String(idx)}>
                                Option {idx + 1}: {opt.slice(0, 80)}
                              </option>
                            ))
                          ) : (
                            <option value="0">Add options above first</option>
                          )}
                        </select>
                      </label>
                    </>
                  );
                })()}
                {questionType === 'true_false' && (
                  <label className="block text-xs font-medium text-slate-700">
                    Correct Answer Key *
                    <select value={correctAnswer} onChange={(e) => setCorrectAnswer(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                      <option value="true">True</option>
                      <option value="false">False</option>
                    </select>
                  </label>
                )}
                {questionType === 'short_answer' && (
                  <label className="block text-xs font-medium text-slate-700">
                    Expected Answer / Marking Rubric *
                    <textarea
                      rows={2}
                      placeholder="Enter the model answer or key points required for full marks…"
                      value={shortAnswerKey}
                      onChange={(e) => setShortAnswerKey(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>
                )}
                <input
                  type="text"
                  placeholder="Answer explanation / feedback shown after grading (optional)"
                  value={questionExplanation}
                  onChange={(e) => setQuestionExplanation(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
                />
                <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void runAiAssist('questions')} className="inline-flex items-center gap-1 rounded border border-[#1E3A5F]/30 px-3 py-2 text-xs text-[#1E3A5F]"><Sparkles className="h-3.5 w-3.5" />AI draft</button><button type="button" onClick={addQuestion} className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100">Add question ({questions.length})</button></div>
                {questions.map((question, index) => (
                  <div key={`${index}-${question.prompt}`} className="rounded border border-slate-200 bg-white p-2.5 text-xs text-slate-700 space-y-0.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {index + 1}. {question.prompt} ({question.points} pt{question.points === 1 ? '' : 's'})
                      </span>
                      <button type="button" onClick={() => setQuestions((items) => items.filter((_, i) => i !== index))} className="shrink-0 text-red-700 hover:underline">Remove</button>
                    </div>
                    {question.options_json.length > 0 && (
                      <p className="text-slate-500">Options: {question.options_json.join(' | ')}</p>
                    )}
                    <p className="font-semibold text-emerald-800">
                      Answer:{' '}
                      {question.question_type === 'mcq' && typeof question.correct_answer_json === 'number'
                        ? question.options_json[question.correct_answer_json] ?? `Option ${question.correct_answer_json + 1}`
                        : String(question.correct_answer_json ?? '—')}
                    </p>
                    {question.explanation && (
                      <p className="text-slate-500 italic">Explanation: {question.explanation}</p>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={publishAssessment} onChange={(e) => setPublishAssessment(e.target.checked)} />Publish assessment</label>
                <button disabled={busy || !questions.length} className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save assessment'}</button>
              </div>
              {selectedCourse.assessments.map((assessment) => <div key={assessment.id} className="flex items-center justify-between gap-2 text-sm text-slate-600"><span>{assessment.title} · {assessment.assessment_type} · {assessment.is_published ? 'Published' : 'Draft'}</span><button type="button" disabled={busy} onClick={() => void setAssessmentPublished(assessment)} className="rounded border border-slate-300 px-2 py-1 text-xs">{assessment.is_published ? 'Unpublish' : 'Publish'}</button></div>)}
            </form>
          </>}
        </div>
      </div>
    </main>
  );
}
