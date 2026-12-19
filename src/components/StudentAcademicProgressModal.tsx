import React, { useState } from 'react';
import { Award, BookOpen, CheckCircle, TrendingUp, BarChart2, Plus, Calendar } from 'lucide-react';

interface SemesterRecord {
  id: string;
  semesterName: string;
  gpa: number;
  creditsEarned: number;
  coursesPassed: number;
}

interface StudentAcademicProgressModalProps {
  isOpen: boolean;
  onClose: () => void;
  studentName?: string;
  majorProgram?: string;
}

export function StudentAcademicProgressModal({
  isOpen,
  onClose,
  studentName = 'Student',
  majorProgram = 'General Academic Track',
}: StudentAcademicProgressModalProps) {
  const [semesters, setSemesters] = useState<SemesterRecord[]>([
    { id: '1', semesterName: 'Year 1, Semester 1', gpa: 3.65, creditsEarned: 18, coursesPassed: 6 },
    { id: '2', semesterName: 'Year 1, Semester 2', gpa: 3.82, creditsEarned: 20, coursesPassed: 7 },
    { id: '3', semesterName: 'Year 2, Semester 1 (Current)', gpa: 3.90, creditsEarned: 15, coursesPassed: 5 },
  ]);

  const [newSemesterName, setNewSemesterName] = useState('');
  const [newGpa, setNewGpa] = useState('3.75');
  const [newCredits, setNewCredits] = useState('16');
  const [showAddForm, setShowAddForm] = useState(false);

  if (!isOpen) return null;

  const cumulativeGpa =
    semesters.length > 0
      ? (semesters.reduce((acc, s) => acc + s.gpa, 0) / semesters.length).toFixed(2)
      : '0.00';

  const totalCredits = semesters.reduce((acc, s) => acc + s.creditsEarned, 0);
  const totalPassed = semesters.reduce((acc, s) => acc + s.coursesPassed, 0);

  const handleAddSemester = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSemesterName.trim()) return;
    const gpaNum = parseFloat(newGpa) || 3.5;
    const creditsNum = parseInt(newCredits, 10) || 15;
    const newItem: SemesterRecord = {
      id: Date.now().toString(),
      semesterName: newSemesterName.trim(),
      gpa: Math.min(4.0, Math.max(0.0, gpaNum)),
      creditsEarned: creditsNum,
      coursesPassed: Math.round(creditsNum / 3),
    };
    setSemesters([...semesters, newItem]);
    setNewSemesterName('');
    setShowAddForm(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="h-6 w-6 text-emerald-600" />
              Academic Tracking &amp; GPA Analytics
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {studentName} • {majorProgram}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            ✕
          </button>
        </div>

        {/* Summary Stat Cards */}
        <div className="mt-6 grid grid-cols-3 gap-4">
          <div className="rounded-xl bg-emerald-50 p-4 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900/50">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Cumulative GPA
            </span>
            <div className="mt-1 text-2xl font-bold text-emerald-900 dark:text-emerald-100">
              {cumulativeGpa} <span className="text-sm font-normal text-emerald-700 dark:text-emerald-300">/ 4.0</span>
            </div>
          </div>
          <div className="rounded-xl bg-blue-50 p-4 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/50">
            <span className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              Credits Earned
            </span>
            <div className="mt-1 text-2xl font-bold text-blue-900 dark:text-blue-100">
              {totalCredits} <span className="text-sm font-normal text-blue-700 dark:text-blue-300">credits</span>
            </div>
          </div>
          <div className="rounded-xl bg-purple-50 p-4 dark:bg-purple-950/40 border border-purple-100 dark:border-purple-900/50">
            <span className="text-xs font-semibold uppercase tracking-wider text-purple-600 dark:text-purple-400">
              Courses Completed
            </span>
            <div className="mt-1 text-2xl font-bold text-purple-900 dark:text-purple-100">
              {totalPassed} <span className="text-sm font-normal text-purple-700 dark:text-purple-300">courses</span>
            </div>
          </div>
        </div>

        {/* Semester History Table */}
        <div className="mt-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
              <BarChart2 className="h-4 w-4 text-slate-500" />
              Semester Performance History
            </h3>
            <button
              onClick={() => setShowAddForm(!showAddForm)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 transition"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Semester GPA
            </button>
          </div>

          {showAddForm && (
            <form onSubmit={handleAddSemester} className="mb-4 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[180px]">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Semester Name</label>
                <input
                  type="text"
                  value={newSemesterName}
                  onChange={(e) => setNewSemesterName(e.target.value)}
                  placeholder="e.g. Year 2, Semester 2"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  required
                />
              </div>
              <div className="w-28">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">GPA (0-4.0)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="4"
                  value={newGpa}
                  onChange={(e) => setNewGpa(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  required
                />
              </div>
              <div className="w-28">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Credits</label>
                <input
                  type="number"
                  min="1"
                  max="30"
                  value={newCredits}
                  onChange={(e) => setNewCredits(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  required
                />
              </div>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700"
              >
                Save
              </button>
            </form>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Semester</th>
                  <th className="px-4 py-3">GPA</th>
                  <th className="px-4 py-3">Credits</th>
                  <th className="px-4 py-3">Passed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {semesters.map((sem) => (
                  <tr key={sem.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-white flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-emerald-600" />
                      {sem.semesterName}
                    </td>
                    <td className="px-4 py-3 font-bold text-emerald-600 dark:text-emerald-400">
                      {sem.gpa.toFixed(2)}
                    </td>
                    <td className="px-4 py-3">{sem.creditsEarned}</td>
                    <td className="px-4 py-3 flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                      <CheckCircle className="h-3.5 w-3.5" />
                      {sem.coursesPassed} courses
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700"
          >
            Close Tracker
          </button>
        </div>
      </div>
    </div>
  );
}
