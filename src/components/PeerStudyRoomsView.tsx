import React, { useState } from 'react';
import { Users, Swords, Play, Trophy, Calendar, Plus, MessageSquare } from 'lucide-react';

interface StudyRoom {
  id: string;
  roomName: string;
  topic: string;
  hostName: string;
  participantsCount: number;
  maxParticipants: number;
  status: 'live' | 'scheduled';
  scheduledTime?: string;
}

export function PeerStudyRoomsView() {
  const [rooms, setRooms] = useState<StudyRoom[]>([
    {
      id: '1',
      roomName: 'Advanced Financial Modeling & DCF Valuation Showdown',
      topic: 'FIN-301 / FIN-607',
      hostName: 'Chanda M.',
      participantsCount: 4,
      maxParticipants: 8,
      status: 'live',
    },
    {
      id: '2',
      roomName: 'Python Data Structures & Pandas Flashcard Battle',
      topic: 'DAT-206 / DAT-609',
      hostName: 'Mulenga K.',
      participantsCount: 6,
      maxParticipants: 10,
      status: 'live',
    },
    {
      id: '3',
      roomName: 'Applied AI & Prompt Engineering Quiz Club',
      topic: 'AI-103 / AI-602',
      hostName: 'Dr. Tembo',
      participantsCount: 2,
      maxParticipants: 15,
      status: 'scheduled',
      scheduledTime: 'Today at 18:00 CAT',
    },
  ]);

  const [activeBattleRoom, setActiveBattleRoom] = useState<StudyRoom | null>(null);
  const [battleScore, setBattleScore] = useState(0);
  const [battleQuestionIdx, setBattleQuestionIdx] = useState(0);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newTopic, setNewTopic] = useState('');

  const battleQuestions = [
    {
      q: 'What does DCF stand for in financial valuation?',
      options: ['Discounted Cash Flow', 'Data Capital Function', 'Digital Currency Fund', 'Direct Cost Forecast'],
      correct: 0,
    },
    {
      q: 'Which Python library is primarily used for tabular data manipulation?',
      options: ['NumPy', 'Pandas', 'Matplotlib', 'SciPy'],
      correct: 1,
    },
    {
      q: 'What is the standard pass mark percentage for final exams in My Scholar short courses?',
      options: ['50%', '60%', '75%', '85%'],
      correct: 2,
    },
  ];

  const handleCreateRoom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    const room: StudyRoom = {
      id: Date.now().toString(),
      roomName: newRoomName.trim(),
      topic: newTopic.trim() || 'General Studies',
      hostName: 'You',
      participantsCount: 1,
      maxParticipants: 10,
      status: 'live',
    };
    setRooms([room, ...rooms]);
    setNewRoomName('');
    setNewTopic('');
    setShowCreateModal(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Swords className="h-6 w-6 text-emerald-600" />
            Peer Study Rooms & Flashcard Battles
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Join live peer rooms, compete in scheduled group quizzes, and test your mastery together.
          </p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 hover:bg-emerald-700 transition"
        >
          <Plus className="h-4 w-4" />
          Create Study Room
        </button>
      </div>

      {showCreateModal && (
        <div className="rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Create Peer Study Room</h3>
          <form onSubmit={handleCreateRoom} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Room Title</label>
              <input
                type="text"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="e.g. Corporate Finance Exam Prep Arena"
                className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Course / Topic Tag</label>
              <input
                type="text"
                value={newTopic}
                onChange={(e) => setNewTopic(e.target.value)}
                placeholder="e.g. FIN-301"
                className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                Launch Room
              </button>
            </div>
          </form>
        </div>
      )}

      {activeBattleRoom ? (
        <div className="rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900 border border-emerald-500/30">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800 mb-6">
            <div>
              <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 mb-1">
                Live Flashcard Battle Arena
              </span>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">{activeBattleRoom.roomName}</h3>
            </div>
            <button
              onClick={() => {
                setActiveBattleRoom(null);
                setBattleQuestionIdx(0);
                setBattleScore(0);
              }}
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Exit Arena
            </button>
          </div>

          <div className="max-w-xl mx-auto space-y-6">
            <div className="flex justify-between text-sm font-semibold text-slate-600 dark:text-slate-300">
              <span>Question {battleQuestionIdx + 1} of {battleQuestions.length}</span>
              <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                <Trophy className="h-4 w-4" /> Score: {battleScore} pts
              </span>
            </div>

            <div className="rounded-xl bg-slate-50 p-6 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <h4 className="text-base font-semibold text-slate-900 dark:text-white mb-4">
                {battleQuestions[battleQuestionIdx].q}
              </h4>
              <div className="space-y-3">
                {battleQuestions[battleQuestionIdx].options.map((opt, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      if (i === battleQuestions[battleQuestionIdx].correct) {
                        setBattleScore(battleScore + 100);
                      }
                      if (battleQuestionIdx + 1 < battleQuestions.length) {
                        setBattleQuestionIdx(battleQuestionIdx + 1);
                      } else {
                        alert(`Battle completed! Final score: ${battleScore + (i === battleQuestions[battleQuestionIdx].correct ? 100 : 0)} points.`);
                        setActiveBattleRoom(null);
                        setBattleQuestionIdx(0);
                        setBattleScore(0);
                      }
                    }}
                    className="w-full text-left rounded-xl border border-slate-200 bg-white p-4 text-sm font-medium text-slate-800 hover:border-emerald-500 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-emerald-950/40 transition"
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {rooms.map((room) => (
            <div
              key={room.id}
              className="rounded-2xl bg-white p-5 shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {room.topic}
                  </span>
                  {room.status === 'live' ? (
                    <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse"></span>
                      LIVE
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                      <Calendar className="h-3.5 w-3.5" />
                      {room.scheduledTime}
                    </span>
                  )}
                </div>
                <h3 className="font-bold text-slate-900 dark:text-white line-clamp-2 mb-2">{room.roomName}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">Host: {room.hostName}</p>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-800">
                <span className="text-xs text-slate-500 flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" /> {room.participantsCount}/{room.maxParticipants} peers
                </span>
                <button
                  onClick={() => setActiveBattleRoom(room)}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                >
                  <Swords className="h-3.5 w-3.5" />
                  Join Battle
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
