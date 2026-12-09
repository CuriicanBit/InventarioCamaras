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

  let borderColor = 'border-indigo-500/90';
  let bgColor = 'bg-indigo-500/25';
  let badgeBorder = 'border-indigo-300';
  let badgeText = 'text-indigo-950';
  let iconColor = 'text-indigo-600';

  if (theme === 'emerald') {
    borderColor = 'border-emerald-500/90';
    bgColor = 'bg-emerald-500/25';
    badgeBorder = 'border-emerald-300';
    badgeText = 'text-emerald-950';
    iconColor = 'text-emerald-600';
  } else if (theme === 'amber') {
    borderColor = 'border-amber-500/90';
    bgColor = 'bg-amber-500/25';
    badgeBorder = 'border-amber-300';
    badgeText = 'text-amber-950';
    iconColor = 'text-amber-600';
  } else if (theme === 'purple') {
    borderColor = 'border-purple-500/90';
    bgColor = 'bg-purple-500/25';
    badgeBorder = 'border-purple-300';
    badgeText = 'text-purple-950';
    iconColor = 'text-purple-600';
  } else if (theme === 'teal') {
    borderColor = 'border-teal-500/90';
    bgColor = 'bg-teal-500/25';
    badgeBorder = 'border-teal-300';
    badgeText = 'text-teal-950';
    iconColor = 'text-teal-600';
  } else if (theme === 'slate') {
    borderColor = 'border-slate-400';
    bgColor = 'bg-slate-500/20';
    badgeBorder = 'border-slate-300';
    badgeText = 'text-slate-800';
    iconColor = 'text-slate-600';
  }

  return (
    <div
      style={{
        width: Math.max(data.width || 240, 200),
        height: Math.max(data.height || 140, 100),
        pointerEvents: 'none'
      }}
      className={`relative rounded-3xl border-2 border-dashed ${borderColor} ${bgColor} transition-all duration-75 select-none shadow-xs`}
    >
      {/* Top Left Label with Building Name & Equipment Count */}
      <div
        className={`absolute -top-3.5 left-4 px-3 py-1 rounded-lg bg-white/95 backdrop-blur-xs border-2 shadow-xs flex items-center gap-2 text-xs font-mono font-bold ${badgeBorder} ${badgeText} pointer-events-auto`}
      >
        <Building2 className={`w-3.5 h-3.5 ${iconColor}`} />
        <span className="tracking-tight">{data.buildingName}</span>
        <span className="text-[10px] font-semibold opacity-75">
          ({data.nodeCount} {data.nodeCount === 1 ? 'dispositivo' : 'dispositivos'})
        </span>
      </div>
    </div>
  );
});

BuildingGroupNode.displayName = 'BuildingGroupNode';
