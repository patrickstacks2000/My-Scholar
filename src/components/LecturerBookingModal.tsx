import React, { useState } from 'react';
import { Calendar, Clock, User, CheckCircle, Video } from 'lucide-react';

interface LecturerBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  lecturerName?: string;
  lecturerSpecialty?: string;
}

export function LecturerBookingModal({
  isOpen,
  onClose,
  lecturerName = 'Dr. Chola Mwewa',
  lecturerSpecialty = 'Advanced Corporate Finance & Valuation',
}: LecturerBookingModalProps) {
  const [sessionDate, setSessionDate] = useState('2026-12-22');
  const [sessionTime, setSessionTime] = useState('14:00');
  const [sessionPurpose, setSessionPurpose] = useState('1-on-1 Thesis Consultation & DCF Model Review');
  const [bookedSuccess, setBookedSuccess] = useState(false);

  if (!isOpen) return null;

  const handleBookSession = (e: React.FormEvent) => {
    e.preventDefault();
    setBookedSuccess(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Calendar className="h-5 w-5 text-emerald-600" />
              Book Tutoring & Consultation Session
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lecturerName} • {lecturerSpecialty}
            </p>
          </div>
          <button
            onClick={() => {
              setBookedSuccess(false);
              onClose();
            }}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            ✕
          </button>
        </div>

        {bookedSuccess ? (
          <div className="py-8 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400">
              <CheckCircle className="h-8 w-8" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 dark:text-white">Session Successfully Scheduled!</h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-sm mx-auto">
              Your consultation with {lecturerName} has been booked for {sessionDate} at {sessionTime} CAT. A calendar invite and meeting link have been sent.
            </p>
            <button
              onClick={() => {
                setBookedSuccess(false);
                onClose();
              }}
              className="mt-4 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleBookSession} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Consultation Topic / Purpose
              </label>
              <input
                type="text"
                value={sessionPurpose}
                onChange={(e) => setSessionPurpose(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Session Date
                </label>
                <input
                  type="date"
                  value={sessionDate}
                  onChange={(e) => setSessionDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Time Slot (CAT)
                </label>
                <select
                  value={sessionTime}
                  onChange={(e) => setSessionTime(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="10:00">10:00 AM - 11:00 AM</option>
                  <option value="14:00">02:00 PM - 03:00 PM</option>
                  <option value="16:30">04:30 PM - 05:30 PM</option>
                </select>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Video className="h-4 w-4 text-emerald-600" /> Virtual Secure Video Room
              </div>
              <p>Sessions include secure video conferencing and screen sharing directly within My Scholar.</p>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 shadow-lg shadow-emerald-600/20"
              >
                Confirm Booking
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
