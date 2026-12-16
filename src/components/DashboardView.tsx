import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  ExternalLink,
  FileText,
  PlaySquare,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchAllAccessibleResources,
  fetchInstitutionsAndPrograms,
} from '../lib/supabase';
import {
  canUploadResources,
  filterRealResourcesOnly,
  formatCategoryLabel,
  formatDurationSeconds,
  type Institution,
  type Profile,
  type Program,
  type Resource,
} from '../utils/academic';
import { generate7DayEngagementData } from '../utils/engagement';
import { computeSubscriptionState } from '../utils/subscription';
import type { WorkspaceSection } from './AppShell';
import { UploadResourceModal } from './UploadResourceModal';

interface DashboardViewProps {
  profile: Profile;
  onNavigate: (section: WorkspaceSection) => void;
}

export function DashboardView({ profile, onNavigate }: DashboardViewProps) {
  const [resources, setResources] = useState<Resource[]>([]);
  const [institution, setInstitution] = useState<Institution | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  const loadDashboard = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [resourceRows, catalog] = await Promise.all([
        fetchAllAccessibleResources(),
        fetchInstitutionsAndPrograms(),
      ]);
      setResources(resourceRows);
      setInstitution(
        catalog.institutions.find((inst) => inst.id === profile.institution_id) ?? null
      );
      setProgram(
        catalog.programs.find((prog) => prog.id === profile.program_id) ?? null
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load dashboard data.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [profile.institution_id, profile.program_id]);

  const realResources = useMemo(() => filterRealResourcesOnly(resources), [resources]);
  const fileResources = realResources.filter((r) => r.hub_type === 'file');
  const videoResources = realResources.filter((r) => r.hub_type === 'video');
  const subState = computeSubscriptionState(profile);

  const engagementData = useMemo(
    () => generate7DayEngagementData(realResources, profile),
    [realResources, profile]
  );

  return (
    <div className="space-y-8">
      {/* Header Summary */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Welcome back, {profile.full_name || profile.username}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-600">
            <span>
              {profile.is_self_employed
                ? 'Self-Employed'
                : profile.institution_name || (institution ? institution.name : 'University not set')}
            </span>
            <span aria-hidden="true">·</span>
            <span>{program ? program.name : profile.is_self_employed ? 'Independent' : 'Program not set'}</span>
            {profile.year_of_study && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Year {profile.year_of_study}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-medium text-slate-800">{subState.topBarBadgeLabel}</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0">
          {canUploadResources(profile) && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Upload Study Material</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadDashboard}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={loadDashboard}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Key Metrics & Hub Shortcuts */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-sm font-medium">File Hub Materials</span>
              <FileText className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <p className="mt-3 font-display text-3xl font-semibold text-slate-900 tabular-nums">
              {loading ? '—' : fileResources.length}
            </p>
            <p className="mt-1.5 text-sm text-slate-600">
              Course handouts, past papers, and reading guides.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('files')}
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E3A5F] hover:text-[#162C49] whitespace-nowrap self-start"
          >
            <span>Open File Hub</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-sm font-medium">Video Hub Lectures</span>
              <PlaySquare className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <p className="mt-3 font-display text-3xl font-semibold text-slate-900 tabular-nums">
              {loading ? '—' : videoResources.length}
            </p>
            <p className="mt-1.5 text-sm text-slate-600">
              Recorded lectures, worked tutorials, and lab walkthroughs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('videos')}
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E3A5F] hover:text-[#162C49] whitespace-nowrap self-start"
          >
            <span>Open Video Hub</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-sm font-medium">Kuzipa AI Study Assistant</span>
              <Sparkles className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <p className="mt-3 font-display text-2xl font-semibold text-slate-900">
              {subState.detailLabel}
            </p>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {subState.scopeDescription}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('kuzipa')}
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E3A5F] hover:text-[#162C49] whitespace-nowrap self-start"
          >
            <span>Open Kuzipa AI</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* 7-Day User Engagement Trend Chart (Recharts) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                7-Day User Engagement Trend
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Daily file downloads and video viewing minutes over the past week.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-[#1E3A5F]" aria-hidden="true" />
              <span>File Downloads</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-[#10B981]" aria-hidden="true" />
              <span>Video Minutes</span>
            </span>
          </div>
        </div>

        <div className="h-72 w-full pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={engagementData} margin={{ top: 10, right: 20, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="colorDownloads" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#1E3A5F" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#1E3A5F" stopOpacity={0.0} />
                </linearGradient>
                <linearGradient id="colorVideoMins" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10B981" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#10B981" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="dayLabel"
                stroke="#64748B"
                fontSize={12}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
              />
              <YAxis
                stroke="#64748B"
                fontSize={12}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
                allowDecimals={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: '#CBD5E1',
                  borderRadius: '0.75rem',
                  boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
                  fontSize: '13px',
                }}
                formatter={(value: unknown, name: unknown) => [
                  value as React.ReactNode,
                  name === 'downloads' ? 'File Downloads' : 'Video Minutes',
                ]}
                labelStyle={{ fontWeight: 600, color: '#0F172A', marginBottom: 4 }}
              />
              <Area
                type="monotone"
                dataKey="downloads"
                name="downloads"
                stroke="#1E3A5F"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#colorDownloads)"
              />
              <Area
                type="monotone"
                dataKey="videoMinutes"
                name="videoMinutes"
                stroke="#10B981"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#colorVideoMins)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Recent Accessible Resources */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Recent Program Resources
          </h2>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {loading ? 'Loading…' : `${realResources.length} total`}
          </span>
        </div>

        {loading ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3].map((row) => (
              <div key={row} className="px-6 py-4 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-56 bg-slate-100 rounded animate-pulse" />
                  <div className="h-3 w-36 bg-slate-100 rounded animate-pulse" />
                </div>
                <div className="h-8 w-20 bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : realResources.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">
              No resources published for your program yet
            </p>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              Resources scoped to your degree program will appear here automatically as lecturers
              and administrators add materials.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {realResources.slice(0, 6).map((item) => (
              <div
                key={item.id}
                className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">{item.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span>{item.hub_type === 'video' ? 'Video Lecture' : 'Study File'}</span>
                    {item.course_code && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {item.course_code}
                        </span>
                      </>
                    )}
                    {item.category && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatCategoryLabel(item.category)}</span>
                      </>
                    )}
                    {item.academic_year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">Year {item.academic_year}</span>
                      </>
                    )}
                    {item.hub_type === 'video' && item.duration_seconds ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDurationSeconds(item.duration_seconds)}
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="shrink-0">
                  {item.hub_type === 'video' ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('videos')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>Open in Video Hub</span>
                    </button>
                  ) : item.media_url ? (
                    <a
                      href={item.media_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>Open File</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onNavigate('files')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>View in File Hub</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {canUploadResources(profile) && (
        <UploadResourceModal
          open={uploadOpen}
          profile={profile}
          onClose={() => setUploadOpen(false)}
          onUploaded={(created) => {
            setResources((prev) => [created, ...prev]);
          }}
        />
      )}
    </div>
  );
}
