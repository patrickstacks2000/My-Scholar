import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Loader2,
  Plus,
  RefreshCw,
  Swords,
  Trash2,
  Users,
} from 'lucide-react';
import {
  createStudyRoom,
  deleteStudyRoom,
  fetchStudyRooms,
  type LiveStudyRoom,
} from '../lib/supabase';

interface PeerStudyRoomsViewProps {
  currentUserId: string;
  currentUserName: string;
  onRoomCountChange?: (count: number) => void;
}

export function PeerStudyRoomsView({
  currentUserId,
  currentUserName,
  onRoomCountChange,
}: PeerStudyRoomsViewProps) {
  const [rooms, setRooms] = useState<LiveStudyRoom[]>([]);
  const [tableReady, setTableReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newTopic, setNewTopic] = useState('');
  const [newMaxParticipants, setNewMaxParticipants] = useState(10);
  const [newScheduledTime, setNewScheduledTime] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);

  const loadRooms = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const result = await fetchStudyRooms();
      setRooms(result.rooms);
      setTableReady(result.tableReady);
      onRoomCountChange?.(result.rooms.length);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load study rooms right now.'
      );
      setRooms([]);
      onRoomCountChange?.(0);
    } finally {
      setLoading(false);
    }
  }, [onRoomCountChange]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newRoomName.trim();
    if (trimmedName.length < 2) {
      setErrorMessage('Please enter a room title (at least 2 characters).');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const created = await createStudyRoom({
        hostId: currentUserId,
        hostName: currentUserName,
        roomName: trimmedName,
        topic: newTopic.trim() || 'General Studies',
        maxParticipants: newMaxParticipants,
        status: newScheduledTime.trim() ? 'scheduled' : 'live',
        scheduledTime: newScheduledTime.trim() || null,
      });
      setRooms((prev) => {
        const next = [created, ...prev];
        onRoomCountChange?.(next.length);
        return next;
      });
      setTableReady(true);
      setNewRoomName('');
      setNewTopic('');
      setNewMaxParticipants(10);
      setNewScheduledTime('');
      setShowCreateModal(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to create study room.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseRoom = async (roomId: string) => {
    setClosingId(roomId);
    setErrorMessage(null);
    try {
      await deleteStudyRoom(roomId);
      setRooms((prev) => {
        const next = prev.filter((r) => r.id !== roomId);
        onRoomCountChange?.(next.length);
        return next;
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to close study room.'
      );
    } finally {
      setClosingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Swords className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            <span>Peer Study Rooms &amp; Battles</span>
          </h2>
          <p className="text-sm text-slate-600">
            Host live study sessions with peers or schedule revision rooms tied to your courses.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadRooms()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 transition"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Create Study Room</span>
          </button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadRooms()}
            className="text-xs font-semibold underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {showCreateModal && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-base font-bold text-slate-900 mb-4">Create Peer Study Room</h3>
          <form onSubmit={handleCreateRoom} className="space-y-4">
            <div>
              <label
                htmlFor="study-room-title"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Room Title
              </label>
              <input
                id="study-room-title"
                type="text"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="e.g. Corporate Finance Exam Prep Arena"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                required
                minLength={2}
                maxLength={140}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="study-room-topic"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Course / Topic Tag
                </label>
                <input
                  id="study-room-topic"
                  type="text"
                  value={newTopic}
                  onChange={(e) => setNewTopic(e.target.value)}
                  placeholder="e.g. FIN-301"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  maxLength={80}
                />
              </div>

              <div>
                <label
                  htmlFor="study-room-max"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Max Peers
                </label>
                <input
                  id="study-room-max"
                  type="number"
                  min={2}
                  max={100}
                  value={newMaxParticipants}
                  onChange={(e) => setNewMaxParticipants(Number(e.target.value) || 10)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="study-room-schedule"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Schedule (optional)
                </label>
                <input
                  id="study-room-schedule"
                  type="text"
                  value={newScheduledTime}
                  onChange={(e) => setNewScheduledTime(e.target.value)}
                  placeholder="Leave blank for live now"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  maxLength={80}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>Launch Room</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-slate-400 mx-auto mb-2" aria-hidden="true" />
          <p className="text-sm text-slate-600">Loading live study rooms…</p>
        </div>
      ) : rooms.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
          <Swords className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900">
            {tableReady ? 'No active battles yet' : 'Study rooms & battles are ready to be enabled'}
          </h3>
          <p className="mt-1 text-xs text-slate-600 max-w-md mx-auto">
            {tableReady
              ? 'Be the first to host a live study session or scheduled revision battle for your course.'
              : 'Once the latest database migration is applied, live peer study rooms and battles created by members will appear here.'}
          </p>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 transition"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>+ Create Study Room</span>
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {rooms.map((room) => {
            const isHost = room.host_id === currentUserId;
            return (
              <div
                key={room.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {room.topic}
                    </span>
                    {room.status === 'live' ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                        LIVE
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{room.scheduled_time || 'Scheduled'}</span>
                      </span>
                    )}
                  </div>
                  <h3 className="font-semibold text-slate-900 line-clamp-2 mb-1">
                    {room.room_name}
                  </h3>
                  <p className="text-xs text-slate-600 mb-4">
                    Host: {isHost ? 'You' : room.host_name}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <span className="text-xs text-slate-600 inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {room.participants_count}/{room.max_participants} peers
                    </span>
                  </span>
                  {isHost && (
                    <button
                      type="button"
                      disabled={closingId === room.id}
                      onClick={() => void handleCloseRoom(room.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-60"
                    >
                      {closingId === room.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Close Room</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
