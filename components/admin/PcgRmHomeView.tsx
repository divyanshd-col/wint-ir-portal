'use client';

import React from 'react';

interface PcgRmHomeViewProps {
  rmName: string;
  onOpenAnalytics: () => void;
  onOpenQuality: () => void;
}

export default function PcgRmHomeView({ rmName, onOpenAnalytics, onOpenQuality }: PcgRmHomeViewProps) {
  const applications = [
    {
      id: 'quality',
      title: 'Quality',
      subtitle: 'Evaluations, Performance & Disputes',
      onClick: onOpenQuality,
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
      ),
    },
    {
      id: 'analytics',
      title: 'Analytics',
      subtitle: 'Scorecard & Performance Metrics',
      onClick: onOpenAnalytics,
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="20" x2="18" y2="10" />
          <line x1="12" y1="20" x2="12" y2="4" />
          <line x1="6" y1="20" x2="6" y2="14" />
        </svg>
      ),
    },
  ];

  return (
    <div style={{ padding: '12px 16px' }}>
        <div className="max-w-5xl mx-auto space-y-8">
          <div className="flex items-center justify-between pb-3 border-b border-gray-200/80">
            <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Choose your workspace</h1>
            <div className="text-sm sm:text-[15px] text-gray-600 font-medium">
              Welcome back, <span className="font-bold text-gray-900">{rmName}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {applications.map((app) => (
              <div key={app.id} className="group flex flex-col">
                <div
                  onClick={app.onClick}
                  className="relative h-28 rounded-2xl border border-gray-200/90 bg-[#eaedf2] hover:border-gray-300 p-5 flex items-center justify-between shadow-2xs transition-all duration-200 cursor-pointer group-hover:shadow-md group-hover:-translate-y-0.5"
                >
                  {/* Star at top-left */}
                  <div className="absolute top-3.5 left-3.5 text-gray-400 group-hover:text-gray-700 transition">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                  </div>

                  {/* Card Title */}
                  <div className="mt-2 pl-0.5">
                    <span className="text-xl font-bold text-gray-900 tracking-tight block">
                      {app.title}
                    </span>
                  </div>

                  {/* Round Icon Badge on the right */}
                  <div className="w-12 h-12 rounded-full bg-white text-gray-900 shadow-xs flex items-center justify-center transition-transform group-hover:scale-105">
                    {app.icon}
                  </div>
                </div>

                {/* Caption row below the card */}
                <div className="flex items-center justify-between px-1 mt-2 text-xs text-gray-500">
                  <span className="truncate">{app.subtitle}</span>
                  <span className="p-1 text-gray-400">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="1" />
                      <circle cx="19" cy="12" r="1" />
                      <circle cx="5" cy="12" r="1" />
                    </svg>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
  );
}
