'use client';

import { useState, useEffect from 'react';

interface HubItem {
  id: string;
  item_type: 'uploaded_video' | 'external_link';
  title: string;
  category?: string;
  video_storage_path?: string;
  thumbnail_url?: string;
  duration_seconds?: number;
  is_preview: boolean;
  external_url?: string;
  source_label?: string;
}

export function VideoHub() {
  const [activeTab, setActiveTab] = useState<'uploaded_video' | 'external_link'>('uploaded_video');
  const [items, setItems] = useState<HubItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchItems() {
      setLoading(true);
      // Fetch from your Supabase API or directly via Supabase client
      const res = await fetch(`/api/video-hub`);
      if (res.ok) {
        const data = await res.json();
        setItems(data);
      }
      setLoading(false);
    }
    fetchItems();
  }, [activeTab]);

  return (
    <div className="max-w-4xl mx-auto p-4 space-y-6">
      <div className="flex border-b border-gray-200">
        <button
          onClick={() => setActiveTab('uploaded_video')}
          className={`flex-1 py-3 text-center text-sm font-medium border-b-2 ${
            activeTab === 'uploaded_video'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Course Videos
        </button>
        <button
          onClick={() => setActiveTab('external_link')}
          className={`flex-1 py-3 text-center text-sm font-medium border-b-2 ${
            activeTab === 'external_link'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Recommended Links
        </button>
      </div>

      {loading ? (
        <div className="text-center py-12 text-gray-500">Loading resources...</div>
      ) : activeTab === 'uploaded_video' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items
            .filter((i) => i.item_type === 'uploaded_video')
            .map((video) => (
              <div
                key={video.id}
                className="border rounded-lg overflow-hidden shadow-sm bg-white"
              >
                {video.thumbnail_url && (
                  <img
                    src={video.thumbnail_url}
                    alt={video.title}
                    className="w-full h-48 object-cover"
                  />
                )}
                <div className="p-4">
                  {video.category && (
                    <span className="text-xs font-semibold uppercase text-blue-600">
                      {video.category}
                    </span>
                  )}
                  <h3 className="text-lg font-bold text-gray-900 mt-1">
                    {video.title}
                  </h3>
                  {video.is_preview && (
                    <span className="inline-block mt-2 bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded">
                      Free Preview
                    </span>
                  )}
                </div>
              </div>
            ))}
        </div>
      ) : (
        <ul className="divide-y divide-gray-200 border rounded-lg overflow-hidden bg-white">
          {items
            .filter((i) => i.item_type === 'external_link')
            .map((link) => (
              <li key={link.id} className="p-4 hover:bg-gray-50 flex items-center justify-between">
                <div>
                  <h4 className="text-base font-medium text-gray-900">
                    {link.title}
                  </h4>
                  {link.source_label && (
                    <span className="text-xs text-gray-500">{link.source_label}</span>
                  )}
                </div>
                <a
                  href={link.external_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:text-blue-800 text-sm font-medium"
                >
                  Open →
                </a>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
