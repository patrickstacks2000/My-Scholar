export interface PostgrestErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeUuidOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

export function isMissingResourceColumnError(err: PostgrestErrorLike | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`.toLowerCase();
  return (
    (msg.includes('column') && msg.includes('does not exist')) ||
    msg.includes('schema cache') ||
    msg.includes('could not find the')
  );
}

export function extractMissingResourceColumnName(
  err: PostgrestErrorLike | null | undefined
): string | null {
  if (!err) return null;
  const text = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`;

  const pgrstMatch = text.match(/could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
  if (pgrstMatch?.[1]) {
    return pgrstMatch[1].trim().toLowerCase();
  }

  const pgRelationMatch = text.match(
    /column\s+["']?([a-zA-Z0-9_]+)["']?\s+of relation\s+["']?[a-zA-Z0-9_.]+["']?\s+does not exist/i
  );
  if (pgRelationMatch?.[1]) {
    return pgRelationMatch[1].trim().toLowerCase();
  }

  const pgQualifiedMatch = text.match(
    /column\s+[a-zA-Z0-9_]+\.["']?([a-zA-Z0-9_]+)["']?\s+does not exist/i
  );
  if (pgQualifiedMatch?.[1]) {
    return pgQualifiedMatch[1].trim().toLowerCase();
  }

  const pgPlainMatch = text.match(/column\s+["']?([a-zA-Z0-9_]+)["']?\s+does not exist/i);
  if (pgPlainMatch?.[1]) {
    return pgPlainMatch[1].trim().toLowerCase();
  }

  return null;
}

export function isRlsResourceError(err: PostgrestErrorLike | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42501') return true;
  const msg = `${err.message || ''} ${err.details || ''}`.toLowerCase();
  return msg.includes('row-level security') || msg.includes('permission denied');
}

export function stripMissingColumnFromInsert(params: {
  payloads: Array<Record<string, unknown>>;
  selectColumns: string[];
  missingColumn: string;
}): {
  changed: boolean;
  payloads: Array<Record<string, unknown>>;
  selectColumns: string[];
} {
  const target = params.missingColumn.trim().toLowerCase();
  if (!target) {
    return {
      changed: false,
      payloads: params.payloads,
      selectColumns: params.selectColumns,
    };
  }

  let changed = false;
  const nextPayloads = params.payloads.map((row) => {
    if (Object.prototype.hasOwnProperty.call(row, target)) {
      changed = true;
      const copy = { ...row };
      delete copy[target];
      return copy;
    }
    return row;
  });

  const nextSelectColumns = params.selectColumns.filter((col) => {
    if (col.trim().toLowerCase() === target) {
      changed = true;
      return false;
    }
    return true;
  });

  return {
    changed,
    payloads: nextPayloads,
    selectColumns: nextSelectColumns,
  };
}

export function isResourceCategoryCheckError(err: PostgrestErrorLike | null | undefined): boolean {
  if (!err || err.code !== '23514') return false;
  const msg = `${err.message || ''} ${err.details || ''}`.toLowerCase();
  return msg.includes('resources_category_check') || msg.includes('check constraint') && msg.includes('category');
}

export function getResourceCategoryFallbackCandidates(
  hubType: string,
  currentCategory: string
): string[] {
  const cleanHub = hubType.trim().toLowerCase();
  const cleanCat = currentCategory.trim().toLowerCase();

  const ordered =
    cleanHub === 'video'
      ? ['video_lesson', 'lecture_note', 'lecture_notes', 'other_material', 'past_paper']
      : cleanCat === 'lecture_notes' || cleanCat === 'lecture_slides' || cleanCat === 'study_guide' || cleanCat === 'syllabus'
        ? ['lecture_note', 'other_material', 'past_paper']
        : cleanCat === 'textbook' || cleanCat === 'reference_book'
          ? ['book', 'lecture_note', 'other_material', 'past_paper']
          : ['lecture_note', 'other_material', 'past_paper'];

  return ordered.filter((candidate) => candidate !== cleanCat);
}

