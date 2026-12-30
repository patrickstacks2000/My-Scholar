import React, { useEffect, useState, useCallback } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
  SOCIAL_BUCKET,
  IMAGE_MIME_TYPES,
  resolveMediaUrl,
} from '../../lib/scholarMedia';

interface FeedResource {
  id: string;
  title: string | null;
  media_url: string | null;
  video_url: string | null;
  created_at: string;
  hub_type: string | null;
}

interface SocialFeedProps {
  userId: string | null;
  hubType?: string;
  isPrivateBucket?: boolean;
}

export function SocialFeed({
  userId,
  hubType = 'social',
  isPrivateBucket = false,
}: SocialFeedProps) {
  const [items, setItems] = useState<FeedResource[]>([]);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [mediaPath, setMediaPath] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      const { data, error: qErr } = await supabase
        .from('resources')
        .select('id, title, media_url, video_url, created_at, hub_type')
        .eq('hub_type', hubType)
        .order('created_at', { ascending: false })
        .limit(50);

      if (qErr) throw qErr;
      const rows = (data ?? []) as FeedResource[];
      setItems(rows);

      const urlEntries = await Promise.all(
        rows.map(async (row) => {
          const url = await resolveMediaUrl(row.media_url, {
            bucket: SOCIAL_BUCKET,
            isPrivateBucket,
          });
          return [row.id, url] as const;
        })
      );

      const nextMap: Record<string, string> = {};
      for (const [id, url] of urlEntries) {
        if (url) nextMap[id] = url;
      }
      setResolvedUrls(nextMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load feed');
    } finally {
      setLoading(false);
    }
  }, [hubType, isPrivateBucket]);

  useEffect(() => {
    void loadFeed();

    const channel = supabase
      .channel(`resources-feed-${hubType}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'resources' },
        () => {
          void loadFeed();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [hubType, loadFeed]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !userId) return;

    if (!IMAGE_MIME_TYPES.includes(file.type as (typeof IMAGE_MIME_TYPES)[number])) {
      setError('Upload a JPEG, PNG, GIF, or WebP image.');
      return;
    }

    try {
      setError(null);
      setSubmitting(true);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `social/${userId}/${Date.now()}-${safeName}`;

      const { error: upErr } = await supabase.storage
        .from(SOCIAL_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false });

      if (upErr) throw upErr;

      setMediaPath(path);
      const url = await resolveMediaUrl(path, {
        bucket: SOCIAL_BUCKET,
        isPrivateBucket,
      });
      setPreviewUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed');
    } finally {
      setSubmitting(false);
    }
  };

  const createPost = async () => {
    if (!userId) {
      setError('Sign in to publish to the Social Hub.');
      return;
    }
    if (!title.trim()) {
      setError('Add a title before posting.');
      return;
    }

    try {
      setError(null);
      setSubmitting(true);

      const { error: insErr } = await supabase.from('resources').insert({
        title: title.trim(),
        hub_type: hubType,
        media_url: mediaPath || null,
        upload_mode: 'separate',
        file_count: 1,
        approval_status: 'approved',
        uploaded_by: userId,
      });

      if (insErr) throw insErr;

      setTitle('');
      setMediaPath('');
      setPreviewUrl(null);
      await loadFeed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create post');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-base font-semibold text-slate-900">Share to Social Hub</h2>
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadFeed()}
              className="font-semibold underline hover:no-underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Post title or study note"
          disabled={submitting}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
        />
        <input
          type="file"
          accept={IMAGE_MIME_TYPES.join(',')}
          onChange={handleImageUpload}
          disabled={submitting}
          className="text-sm text-slate-700"
        />
        {previewUrl && (
          <img src={previewUrl} alt="Preview" className="max-h-48 rounded-lg object-cover" />
        )}
        <button
          type="button"
          onClick={() => void createPost()}
          disabled={submitting}
          className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-50"
        >
          {submitting ? 'Publishing...' : 'Publish'}
        </button>
      </div>

      <div className="space-y-3">
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#1E3A5F]" aria-hidden="true" />
            <span>Loading feed…</span>
          </div>
        ) : !error && items.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No posts yet in this feed. Share a study note or resource above.
          </div>
        ) : (
          items.map((item) => {
            const src = resolvedUrls[item.id];
            return (
              <article
                key={item.id}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2"
              >
                <h3 className="font-medium text-slate-900">{item.title ?? 'Untitled'}</h3>
                {src && (
                  <img
                    src={src}
                    alt={item.title ?? 'Post media'}
                    className="max-h-72 rounded-lg object-cover"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <p className="text-xs text-slate-500">
                  {new Date(item.created_at).toLocaleString()}
                </p>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
