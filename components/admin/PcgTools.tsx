'use client';

import React, { useState, useEffect } from 'react';

interface HolidayItem {
  date: string;
  day: string;
  name: string;
  type: 'company' | 'market' | 'both';
  longWeekend?: boolean;
}

const HOLIDAY_LIST: HolidayItem[] = [
  { date: '26 Jan', day: 'Monday',    name: 'Republic Day',                            type: 'both',    longWeekend: true },
  { date: '03 Mar', day: 'Tuesday',   name: 'Holi',                                    type: 'both' },
  { date: '26 Mar', day: 'Thursday',  name: 'Shri Ram Navami',                         type: 'market' },
  { date: '31 Mar', day: 'Tuesday',   name: 'Shri Mahavir Jayanti',                    type: 'market' },
  { date: '03 Apr', day: 'Friday',    name: 'Good Friday',                             type: 'both',    longWeekend: true },
  { date: '14 Apr', day: 'Tuesday',   name: 'Dr. Baba Saheb Ambedkar Jayanti',         type: 'market' },
  { date: '01 May', day: 'Friday',    name: 'Labour Day / Maharashtra Day',            type: 'both',    longWeekend: true },
  { date: '28 May', day: 'Thursday',  name: 'Bakri Id',                                type: 'market' },
  { date: '26 Jun', day: 'Friday',    name: 'Muharram',                                type: 'both',    longWeekend: true },
  { date: '15 Aug', day: 'Saturday',  name: 'Independence Day',                        type: 'company' },
  { date: '14 Sep', day: 'Monday',    name: 'Ganesh Chaturthi',                        type: 'both',    longWeekend: true },
  { date: '02 Oct', day: 'Friday',    name: 'Mahatma Gandhi Jayanti',                  type: 'both',    longWeekend: true },
  { date: '20 Oct', day: 'Tuesday',   name: 'Dussehra',                                type: 'both' },
  { date: '01 Nov', day: 'Sunday',    name: 'Karnataka Rajyotsava',                    type: 'company' },
  { date: '10 Nov', day: 'Tuesday',   name: 'Diwali / Diwali-Balipratipada',           type: 'both' },
  { date: '24 Nov', day: 'Tuesday',   name: 'Prakash Gurpurb Sri Guru Nanak Dev',      type: 'market' },
  { date: '25 Dec', day: 'Friday',    name: 'Christmas',                               type: 'both',    longWeekend: true },
];

type NoteCategory = 'Follow-up' | 'Customer Query' | 'General';

interface RMNote {
  id: string;
  text: string;
  category: NoteCategory;
  timestamp: string;
}

const NOTE_CATEGORIES: { key: NoteCategory; label: string; emptyText: string }[] = [
  { key: 'Follow-up', label: 'Follow-up', emptyText: 'No pending follow-ups' },
  { key: 'Customer Query', label: 'Customer Query', emptyText: 'No customer queries saved' },
  { key: 'General', label: 'General', emptyText: 'No general notes saved' },
];

/** PCG's quick notes and holiday calendar pop-ups, opened from the sidebar. */
export default function PcgTools({ tool, onClose, owner }: { tool: 'notes' | 'calendar' | null; onClose: () => void; owner: string }) {
  // Same key as before the sidebar move, so saved notes stay.
  const storageKey = `wint_pcg_rm_notes_${owner.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  const [notes, setNotes] = useState<RMNote[]>([]);
  const [newNoteText, setNewNoteText] = useState('');
  const [newNoteCategory, setNewNoteCategory] = useState<NoteCategory>('Follow-up');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [completingIds, setCompletingIds] = useState<string[]>([]);
  const [expandedCategories, setExpandedCategories] = useState<Record<NoteCategory, boolean>>({
    'Follow-up': false,
    'Customer Query': false,
    'General': false,
  });

  const [holidayTab, setHolidayTab] = useState<'all' | 'company' | 'market' | 'long_weekend'>('all');
  const [holidayQuery, setHolidayQuery] = useState('');

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) setNotes(JSON.parse(saved));
    } catch {}
  }, [storageKey]);

  const persistNotes = (next: RMNote[]) => {
    setNotes(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {}
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteText.trim()) return;
    const nextNote: RMNote = {
      id: Date.now().toString(),
      text: newNoteText.trim(),
      category: newNoteCategory,
      timestamp: new Date().toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
    };
    persistNotes([nextNote, ...notes]);
    setExpandedCategories((prev) => ({ ...prev, [newNoteCategory]: true }));
    setNewNoteText('');
  };

  const handleCompleteNote = (id: string) => {
    setCompletingIds((prev) => [...prev, id]);
    setTimeout(() => {
      persistNotes(notes.filter((n) => n.id !== id));
      setCompletingIds((prev) => prev.filter((cid) => cid !== id));
    }, 240);
  };

  const handleDeleteNote = (id: string) => {
    persistNotes(notes.filter((n) => n.id !== id));
  };

  const copyToClipboard = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const filteredHolidays = HOLIDAY_LIST.filter((h) => {
    if (holidayTab === 'company' && h.type === 'market') return false;
    if (holidayTab === 'market' && h.type === 'company') return false;
    if (holidayTab === 'long_weekend' && !h.longWeekend) return false;
    if (holidayQuery.trim()) {
      const q = holidayQuery.toLowerCase();
      return h.name.toLowerCase().includes(q) || h.date.toLowerCase().includes(q) || h.day.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <>
      {/* Quick Notes Modal (strictly grey, black, white) */}
      {tool === 'notes' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4" onClick={() => onClose()}>
          <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 w-full max-w-4xl max-h-[85vh] flex flex-col p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 border-b border-gray-200 mb-4 flex-shrink-0">
              <h3 className="text-base font-bold text-gray-900">Quick Notes</h3>
              <button type="button" onClick={() => onClose()} className="p-1.5 text-gray-400 hover:text-gray-800 rounded-2xl cursor-pointer">✕</button>
            </div>
            <div className="overflow-y-auto flex-1 pr-1 space-y-5">
              <form onSubmit={handleSaveNote} className="p-4 rounded-xl border border-gray-200 bg-gray-50 space-y-3">
                <textarea
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  placeholder="Add a note or follow-up reminder..."
                  rows={2}
                  className="w-full border border-gray-200 rounded-xl p-3 text-xs bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10"
                />
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-semibold text-gray-500 uppercase">Save Under Section:</label>
                    <select
                      value={newNoteCategory}
                      onChange={(e) => setNewNoteCategory(e.target.value as NoteCategory)}
                      className="border border-gray-200 rounded-lg px-2.5 py-1 text-xs bg-white text-gray-900 font-medium"
                    >
                      <option value="Follow-up">Follow-up</option>
                      <option value="Customer Query">Customer Query</option>
                      <option value="General">General</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={!newNoteText.trim()}
                    className="ui-btn ui-btn-primary ui-btn-sm transition cursor-pointer"
                  >
                    Save Note
                  </button>
                </div>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-start">
                {NOTE_CATEGORIES.map((cat) => {
                  const categoryNotes = notes.filter((n) => n.category === cat.key);
                  const isExpanded = !!expandedCategories[cat.key];
                  return (
                    <div key={cat.key} className="rounded-xl border border-gray-200 bg-gray-50/70 flex flex-col overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedCategories((prev) => ({ ...prev, [cat.key]: !prev[cat.key] }))}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 font-semibold text-xs cursor-pointer bg-gray-100 text-gray-900 ${isExpanded ? 'border-b border-gray-200' : ''}`}
                      >
                        <span>{cat.label}</span>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-gray-300 bg-white text-gray-800">
                          {categoryNotes.length}
                        </span>
                      </button>
                      {isExpanded && (
                        <div className="p-2.5 space-y-2">
                          {categoryNotes.length === 0 ? (
                            <div className="py-6 text-center text-gray-400 text-xs italic">{cat.emptyText}</div>
                          ) : (
                            categoryNotes.map((n) => (
                              <div key={n.id} className={`bg-white border border-gray-200 rounded-lg p-2.5 text-xs ${completingIds.includes(n.id) ? 'opacity-30' : ''}`}>
                                <p className="text-gray-900 break-words">{n.text}</p>
                                <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-gray-100 text-[11px] text-gray-400">
                                  <span>{n.timestamp}</span>
                                  <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => copyToClipboard(n.id, n.text)} className="hover:text-gray-900 cursor-pointer">
                                      {copiedId === n.id ? 'Copied' : 'Copy'}
                                    </button>
                                    <button type="button" onClick={() => handleCompleteNote(n.id)} className="text-gray-800 font-semibold hover:underline cursor-pointer">
                                      Done
                                    </button>
                                    <button type="button" onClick={() => handleDeleteNote(n.id)} className="text-gray-500 hover:text-black hover:underline cursor-pointer">
                                      Delete
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Holiday Calendar Modal (strictly grey, black, white) */}
      {tool === 'calendar' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4" onClick={() => onClose()}>
          <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 w-full max-w-lg max-h-[82vh] flex flex-col p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 border-b border-gray-200 mb-4 flex-shrink-0">
              <h3 className="text-base font-bold text-gray-900">2026 Holiday Calendar</h3>
              <button type="button" onClick={() => onClose()} className="p-1.5 text-gray-400 hover:text-gray-800 rounded-2xl cursor-pointer">✕</button>
            </div>
            <div className="flex flex-wrap gap-1.5 mb-3 flex-shrink-0">
              {([
                ['all', 'All Holidays'],
                ['company', 'Company Holidays'],
                ['market', 'Market / Settlement'],
                ['long_weekend', 'Long Weekends'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setHolidayTab(key)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-lg border transition cursor-pointer ${
                    holidayTab === key ? 'bg-black text-white border-black' : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={holidayQuery}
              onChange={(e) => setHolidayQuery(e.target.value)}
              placeholder="Filter by holiday name or month..."
              className="w-full border border-gray-200 rounded-xl px-3 py-1.5 text-xs mb-3 flex-shrink-0"
            />
            <div className="overflow-y-auto space-y-2 flex-1 pr-1">
              {filteredHolidays.map((h) => (
                <div key={h.date + h.name} className="p-2.5 rounded-xl border border-gray-200 bg-white flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-gray-900">{h.name}</div>
                    <div className="text-[11px] text-gray-500">{h.day}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {h.longWeekend && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 border border-gray-200">
                        Long Weekend
                      </span>
                    )}
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-gray-300 bg-gray-50 text-gray-900">
                      {h.date}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
