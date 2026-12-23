import React from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface DashboardActivityPoint {
  dayLabel: string;
  practiceAttempts: number;
  libraryAndCourseEvents: number;
  avgScorePct: number | null;
}

interface DashboardActivityChartProps {
  dailySeries: DashboardActivityPoint[];
}

export default function DashboardActivityChart({ dailySeries }: DashboardActivityChartProps) {
  return (
    <div className="h-72 w-full pt-2">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={dailySeries}
          margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
          <XAxis
            dataKey="dayLabel"
            stroke="#64748B"
            fontSize={11}
            tickLine={false}
            axisLine={{ stroke: '#CBD5E1' }}
          />
          <YAxis
            yAxisId="left"
            stroke="#64748B"
            fontSize={11}
            tickLine={false}
            axisLine={{ stroke: '#CBD5E1' }}
            allowDecimals={false}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            domain={[0, 100]}
            stroke="#D97706"
            fontSize={11}
            tickLine={false}
            axisLine={false}
            unit="%"
          />
          <Tooltip
            contentStyle={{
              backgroundColor: '#FFFFFF',
              borderColor: '#CBD5E1',
              borderRadius: '0.75rem',
              boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
              fontSize: '12px',
            }}
            formatter={(value: unknown, name: unknown) => {
              if (name === 'avgScorePct') {
                return [value === null || value === undefined ? '—' : `${value}%`, 'Avg Score'];
              }
              if (name === 'practiceAttempts') {
                return [value as React.ReactNode, 'Assessments Completed'];
              }
              return [value as React.ReactNode, 'Library & Course Events'];
            }}
            labelStyle={{ fontWeight: 600, color: '#0F172A', marginBottom: 4 }}
          />
          <Bar
            yAxisId="left"
            dataKey="practiceAttempts"
            name="practiceAttempts"
            fill="#1E3A5F"
            radius={[4, 4, 0, 0]}
            maxBarSize={28}
          />
          <Bar
            yAxisId="left"
            dataKey="libraryAndCourseEvents"
            name="libraryAndCourseEvents"
            fill="#10B981"
            radius={[4, 4, 0, 0]}
            maxBarSize={28}
          />
          <Line
            yAxisId="right"
            type="monotone"
            dataKey="avgScorePct"
            name="avgScorePct"
            stroke="#D97706"
            strokeWidth={2}
            dot={{ r: 3, fill: '#D97706' }}
            connectNulls
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
