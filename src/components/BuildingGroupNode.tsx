import React, { memo } from 'react';
import { Building2 } from 'lucide-react';

export interface BuildingGroupNodeData {
  buildingName: string;
  nodeCount: number;
  width: number;
  height: number;
  colorTheme?: 'indigo' | 'emerald' | 'amber' | 'purple' | 'teal' | 'slate';
  [key: string]: unknown;
}

export const BuildingGroupNode: React.FC<{ data: BuildingGroupNodeData }> = memo(({ data }) => {
  const theme = data.colorTheme || 'indigo';

  let borderColor = 'border-indigo-400/80';
  let bgColor = 'bg-indigo-50/25';
  let badgeBorder = 'border-indigo-200';
  let badgeText = 'text-indigo-900';
  let iconColor = 'text-indigo-600';

  if (theme === 'emerald') {
    borderColor = 'border-emerald-400/80';
    bgColor = 'bg-emerald-50/25';
    badgeBorder = 'border-emerald-200';
    badgeText = 'text-emerald-900';
    iconColor = 'text-emerald-600';
  } else if (theme === 'amber') {
    borderColor = 'border-amber-400/80';
    bgColor = 'bg-amber-50/25';
    badgeBorder = 'border-amber-200';
    badgeText = 'text-amber-900';
    iconColor = 'text-amber-600';
  } else if (theme === 'purple') {
    borderColor = 'border-purple-400/80';
    bgColor = 'bg-purple-50/25';
    badgeBorder = 'border-purple-200';
    badgeText = 'text-purple-900';
    iconColor = 'text-purple-600';
  } else if (theme === 'teal') {
    borderColor = 'border-teal-400/80';
    bgColor = 'bg-teal-50/25';
    badgeBorder = 'border-teal-200';
    badgeText = 'text-teal-900';
    iconColor = 'text-teal-600';
  } else if (theme === 'slate') {
    borderColor = 'border-slate-300';
    bgColor = 'bg-slate-100/30';
    badgeBorder = 'border-slate-300';
    badgeText = 'text-slate-700';
    iconColor = 'text-slate-500';
  }

  return (
    <div
      style={{
        width: Math.max(data.width || 240, 200),
        height: Math.max(data.height || 140, 100),
        pointerEvents: 'none'
      }}
      className={`relative rounded-3xl border-2 border-dashed ${borderColor} ${bgColor} transition-all duration-75 select-none`}
    >
      {/* Top Left Label with Building Name & Equipment Count */}
      <div
        className={`absolute -top-3.5 left-4 px-3 py-1 rounded-lg bg-white/95 backdrop-blur-xs border shadow-xs flex items-center gap-2 text-xs font-mono font-bold ${badgeBorder} ${badgeText} pointer-events-auto`}
      >
        <Building2 className={`w-3.5 h-3.5 ${iconColor}`} />
        <span className="tracking-tight">{data.buildingName}</span>
        <span className="text-[10px] font-semibold opacity-70">
          ({data.nodeCount} {data.nodeCount === 1 ? 'dispositivo' : 'dispositivos'})
        </span>
      </div>
    </div>
  );
});

BuildingGroupNode.displayName = 'BuildingGroupNode';
