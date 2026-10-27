import React, { memo } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Wifi } from 'lucide-react';

export interface ApNodeData {
  apData: {
    id: string;
    codigo: string;
    tipo_punto: string;
    switch_id: string | null;
    puerto_switch_id: string | null;
    piso_id?: string | null;
    direccion_ip?: string | null;
    direccion_mac?: string | null;
    numero_serie?: string | null;
    ubicacion_especifica?: string | null;
    estado_ciclo_vida?: string | null;
    pisoNombre?: string;
    edificioNombre?: string;
    switchCodigo?: string;
  };
  isHighlighted?: boolean;
  isDimmed?: boolean;
  isSelected?: boolean;
  onSelectNode?: (nodeId: string) => void;
  [key: string]: unknown;
}

export const ApNode: React.FC<{ data: ApNodeData; selected?: boolean }> = memo(({ data, selected }) => {
  const ap = data.apData;
  const isSelected = selected || data.isSelected;
  const isHighlighted = data.isHighlighted;
  const isDimmed = data.isDimmed && !isSelected && !isHighlighted;

  const isConnected = Boolean(ap.switch_id);

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        data.onSelectNode?.(ap.id);
      }}
      className={`relative w-44 rounded-xl bg-white text-slate-800 shadow-sm transition-all duration-200 select-none cursor-pointer border-2 ${
        isSelected
          ? 'ring-2 ring-purple-600 ring-offset-2 border-purple-600 shadow-xl scale-[1.03] z-30'
          : isHighlighted
          ? 'ring-2 ring-amber-500 ring-offset-1 border-amber-500 shadow-lg scale-[1.02] z-20'
          : isConnected
          ? 'border-purple-300 hover:border-purple-500 hover:shadow-md'
          : 'border-slate-300 border-dashed hover:border-slate-400'
      } ${isDimmed ? 'opacity-30 grayscale-[30%]' : 'opacity-100'}`}
    >
      {/* Target handle on Top for Switch-to-AP connection */}
      <Handle
        id="top"
        type="target"
        position={Position.Top}
        className="!w-2 !h-2 !bg-purple-600 !border !border-white !-top-1"
      />

      {/* Card Header & Content */}
      <div className="p-2 space-y-1">
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className={`p-1 rounded-md shrink-0 ${isConnected ? 'bg-purple-100 text-purple-700' : 'bg-slate-100 text-slate-500'}`}>
              <Wifi className="w-3.5 h-3.5" />
            </div>
            <span className="font-mono font-bold text-xs text-slate-900 truncate" title={ap.codigo}>
              {ap.codigo}
            </span>
          </div>

          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              ap.estado_ciclo_vida === 'instalado' || !ap.estado_ciclo_vida
                ? 'bg-emerald-500'
                : 'bg-amber-500'
            }`}
            title={`Estado: ${ap.estado_ciclo_vida || 'instalado'}`}
          />
        </div>

        {/* IP and Location */}
        <div className="font-mono text-[10px] space-y-0.5 pt-0.5 border-t border-slate-100">
          <div className="text-purple-800 font-semibold truncate">
            {ap.direccion_ip ? `IP: ${ap.direccion_ip}` : 'Sin IP'}
          </div>
          <div className="text-slate-500 text-[9px] truncate" title={ap.ubicacion_especifica || ap.pisoNombre || ''}>
            {ap.pisoNombre ? `${ap.pisoNombre}` : ''}
            {ap.ubicacion_especifica ? ` · ${ap.ubicacion_especifica}` : ''}
            {!ap.pisoNombre && !ap.ubicacion_especifica && (isConnected ? 'Conectado a Switch' : 'Sin Asignar')}
          </div>
        </div>
      </div>
    </div>
  );
});

ApNode.displayName = 'ApNode';
