import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  ReactFlow,
  MiniMap,
  Controls,
  Background,
  BackgroundVariant,
  useNodesState,
  useEdgesState,
  Node,
  Edge,
  useReactFlow,
  ReactFlowProvider
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import {
  Server,
  Zap,
  Shield,
  Layers,
  Radio,
  MapPin,
  ExternalLink,
  Unlink,
  X,
  Maximize2,
  RefreshCw,
  Eye,
  Calendar,
  AlertTriangle,
  HelpCircle,
  Edit2,
  Check,
  ChevronRight,
  List,
  Building2,
  Wifi,
  Download,
  SlidersHorizontal,
  Network
} from 'lucide-react';
import { toPng, toBlob } from 'html-to-image';
import dagre from 'dagre';

import { TopologiaSwitchVista, EnlaceTroncalVista } from '../types/database';
import { SwitchNode, SwitchNodeData } from './SwitchNode';
import { ApNode, ApNodeData } from './ApNode';
import { BuildingGroupNode, BuildingGroupNodeData } from './BuildingGroupNode';
import { TrunkEdge } from './TrunkEdge';
import { supabase } from '../lib/supabase';

// Custom node and edge types registration for React Flow
const nodeTypes = {
  switchNode: SwitchNode,
  apNode: ApNode,
  buildingGroup: BuildingGroupNode
};

const edgeTypes = {
  trunkEdge: TrunkEdge
};

export interface TopologiaApVista {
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
  posicion_x?: number | null;
  posicion_y?: number | null;
  pisoNombre?: string;
  edificioNombre?: string;
  switchCodigo?: string;
}

interface TopologyDiagramProps {
  switches: TopologiaSwitchVista[];
  enlaces: EnlaceTroncalVista[];
  aps?: TopologiaApVista[];
  selectedEnlaceIdFromList?: string | null;
  onClearSelectedEnlaceFromList?: () => void;
  onDisconnectEnlace: (enlace: EnlaceTroncalVista) => void;
  onOpenSwitchFicha?: (switchObj: TopologiaSwitchVista) => void;
  onSwitchRoleUpdated?: () => void;
  onNavigateToListadoWithEnlace?: (enlaceId: string) => void;
  filtroAps: 'todos' | 'conectados' | 'desconectados' | 'ninguno';
  setFiltroAps: (valor: 'todos' | 'conectados' | 'desconectados' | 'ninguno') => void;
  showBuildingGroups: boolean;
  setShowBuildingGroups: React.Dispatch<React.SetStateAction<boolean>> | ((val: boolean | ((prev: boolean) => boolean)) => void);
  onOpenApFicha?: (apId: string) => void;
}

// Hierarchical ranks
const ROLE_RANK: Record<string, number> = {
  core: 0,
  distribucion: 1,
  acceso: 2,
  sin_rol: 3
};

const normalizeRole = (role?: string | null): 'core' | 'distribucion' | 'acceso' | 'sin_rol' => {
  if (!role) return 'sin_rol';
  const clean = role.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (clean === 'core') return 'core';
  if (clean === 'distribucion') return 'distribucion';
  if (clean === 'acceso') return 'acceso';
  return 'sin_rol';
};

const renderRoleBadge = (rol?: string | null) => {
  const norm = normalizeRole(rol);
  let bg = 'bg-slate-100 text-slate-700 border-slate-300';
  let label = 'Sin rol';
  if (norm === 'core') {
    bg = 'bg-purple-100 text-purple-800 border-purple-300';
    label = 'Core';
  } else if (norm === 'distribucion') {
    bg = 'bg-blue-100 text-blue-800 border-blue-300';
    label = 'Distribución';
  } else if (norm === 'acceso') {
    bg = 'bg-emerald-100 text-emerald-800 border-emerald-300';
    label = 'Acceso';
  }
  return (
    <span className={`inline-flex items-center text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${bg}`}>
      {label}
    </span>
  );
};

// Building color themes helper
const BUILDING_THEMES: Array<'indigo' | 'emerald' | 'amber' | 'purple' | 'teal' | 'slate'> = [
  'indigo',
  'emerald',
  'amber',
  'purple',
  'teal'
];

export const normalizeBuildingName = (name?: string | null): string => {
  if (!name) return '';
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  if (
    trimmed === '' ||
    lower === 'sin edificio' ||
    lower === 'edificio sin asignar' ||
    lower === 'sin asignar' ||
    lower === 'no asignado' ||
    lower === 'desconocido'
  ) {
    return '';
  }
  return trimmed;
};

const getBuildingTheme = (buildingName: string, index: number) => {
  const lower = (buildingName || '').toLowerCase();
  if (lower.includes('sin') || lower.includes('no asignado') || lower.includes('desconocido')) {
    return 'slate';
  }
  return BUILDING_THEMES[index % BUILDING_THEMES.length];
};

// Internal diagram component wrapped by ReactFlowProvider
const DiagramInner: React.FC<TopologyDiagramProps> = ({
  switches,
  enlaces,
  aps = [],
  filtroAps,
  showBuildingGroups,
  setFiltroAps,
  setShowBuildingGroups,
  selectedEnlaceIdFromList,
  onClearSelectedEnlaceFromList,
  onDisconnectEnlace,
  onOpenSwitchFicha,
  onSwitchRoleUpdated,
  onNavigateToListadoWithEnlace,
  onOpenApFicha
}) => {
  const reactFlowInstance = useReactFlow();
  const flowWrapperRef = useRef<HTMLDivElement>(null);

  // Visible Level Selector state: 'core' | 'core_dist' | 'all'
  const [levelFilter, setLevelFilter] = useState<'core' | 'core_dist' | 'all'>('all');

  // Right-hand side panel open/collapse state (NMS Properties & Control Panel)
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);

  // Toggle for WiFi Access Points visibility
  const [showAps, setShowAps] = useState<boolean>(true);

  // Exporting state
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Collapsed branches state (set of switch IDs whose children are hidden)
  const [collapsedNodes, setCollapsedNodes] = useState<Set<string>>(new Set());

  // Selected item in sidebar
  const [selectedSwitchId, setSelectedSwitchId] = useState<string | null>(null);
  const [selectedEnlaceId, setSelectedEnlaceId] = useState<string | null>(null);
  const [selectedApId, setSelectedApId] = useState<string | null>(null);

  // Role editing state in sidebar
  const [editingRole, setEditingRole] = useState<boolean>(false);
  const [newRoleValue, setNewRoleValue] = useState<string>('');
  const [savingRole, setSavingRole] = useState<boolean>(false);

  // Node & Edge state for React Flow
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  // Toggle collapse callback
  const handleToggleCollapse = useCallback((nodeId: string) => {
    setCollapsedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  // Selection callback for switch node
  const handleSelectSwitch = useCallback((nodeId: string) => {
    setSelectedSwitchId(nodeId);
    setSelectedEnlaceId(null);
    setSelectedApId(null);
    setEditingRole(false);
    setSidebarOpen(true);
  }, []);

  // Selection callback for AP node
  const handleSelectAp = useCallback((apId: string) => {
    setSelectedApId(apId);
    setSelectedSwitchId(null);
    setSelectedEnlaceId(null);
    setEditingRole(false);
    setSidebarOpen(true);
  }, []);

  // Adjacency graph computation for parent/child hierarchies and paths to Core
  const graphData = useMemo(() => {
    const parentMap: Map<string, Set<string>> = new Map();
    const childrenMap: Map<string, Set<string>> = new Map();
    const neighborsMap: Map<string, Set<string>> = new Map();
    const nodeRoleMap: Map<string, 'core' | 'distribucion' | 'acceso' | 'sin_rol'> = new Map();

    switches.forEach((s) => {
      parentMap.set(s.id, new Set());
      childrenMap.set(s.id, new Set());
      neighborsMap.set(s.id, new Set());
      nodeRoleMap.set(s.id, normalizeRole(s.rol_red));
    });

    // Enlaces analysis: hierarchy is governed exclusively by switch role (ROLE_RANK)
    enlaces.forEach((e) => {
      const u = e.superior_id;
      const v = e.inferior_id;
      if (!nodeRoleMap.has(u) || !nodeRoleMap.has(v)) return;

      neighborsMap.get(u)?.add(v);
      neighborsMap.get(v)?.add(u);

      const rankU = ROLE_RANK[nodeRoleMap.get(u)!];
      const rankV = ROLE_RANK[nodeRoleMap.get(v)!];

      if (rankU < rankV) {
        parentMap.get(v)?.add(u);
        childrenMap.get(u)?.add(v);
      } else if (rankV < rankU) {
        parentMap.get(u)?.add(v);
        childrenMap.get(v)?.add(u);
      }
    });

    return { parentMap, childrenMap, neighborsMap, nodeRoleMap };
  }, [switches, enlaces]);

  // Compute hidden nodes due to collapse
  const hiddenByCollapse = useMemo(() => {
    const hidden = new Set<string>();
    if (collapsedNodes.size === 0) return hidden;

    const roleMap = graphData.nodeRoleMap;
    const parentMap = graphData.parentMap;

    const sorted = [...switches].sort(
      (a, b) => ROLE_RANK[roleMap.get(a.id)!] - ROLE_RANK[roleMap.get(b.id)!]
    );

    sorted.forEach((sw) => {
      const parents = parentMap.get(sw.id) || new Set();
      if (parents.size > 0) {
        const hasVisibleActiveParent = Array.from(parents).some(
          (parentId) => !hidden.has(parentId) && !collapsedNodes.has(parentId)
        );
        if (!hasVisibleActiveParent) {
          hidden.add(sw.id);
        }
      }
    });

    return hidden;
  }, [collapsedNodes, graphData, switches]);

  // Determine path to Core for selected switch (Highlight path to Core)
  const highlightedElements = useMemo(() => {
    if (!selectedSwitchId && !selectedEnlaceId && !selectedApId) {
      return { nodeIds: new Set<string>(), edgeIds: new Set<string>() };
    }

    const nodeIds = new Set<string>();
    const edgeIds = new Set<string>();

    if (selectedEnlaceId) {
      edgeIds.add(selectedEnlaceId);
      const en = enlaces.find((e) => e.enlace_id === selectedEnlaceId);
      if (en) {
        nodeIds.add(en.superior_id);
        nodeIds.add(en.inferior_id);
      }
      return { nodeIds, edgeIds };
    }

    if (selectedApId) {
      nodeIds.add(selectedApId);
      const ap = aps.find(a => a.id === selectedApId);
      if (ap && ap.switch_id) {
        nodeIds.add(ap.switch_id);
        edgeIds.add(`edge-ap-${ap.id}`);
        // Also trace upwards from that switch to core
        const queue = [ap.switch_id];
        const visited = new Set<string>([ap.switch_id]);
        while (queue.length > 0) {
          const curr = queue.shift()!;
          const parents = graphData.parentMap.get(curr) || new Set();
          parents.forEach((pId) => {
            nodeIds.add(pId);
            enlaces.forEach((e) => {
              if (
                (e.superior_id === curr && e.inferior_id === pId) ||
                (e.superior_id === pId && e.inferior_id === curr)
              ) {
                edgeIds.add(e.enlace_id);
              }
            });
            if (!visited.has(pId)) {
              visited.add(pId);
              queue.push(pId);
            }
          });
        }
      }
      return { nodeIds, edgeIds };
    }

    if (selectedSwitchId) {
      nodeIds.add(selectedSwitchId);

      const queue = [selectedSwitchId];
      const visited = new Set<string>([selectedSwitchId]);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        const parents = graphData.parentMap.get(curr) || new Set();

        parents.forEach((pId) => {
          nodeIds.add(pId);

          enlaces.forEach((e) => {
            if (
              (e.superior_id === curr && e.inferior_id === pId) ||
              (e.superior_id === pId && e.inferior_id === curr)
            ) {
              edgeIds.add(e.enlace_id);
            }
          });

          if (!visited.has(pId)) {
            visited.add(pId);
            queue.push(pId);
          }
        });
      }
    }

    return { nodeIds, edgeIds };
  }, [selectedSwitchId, selectedEnlaceId, selectedApId, graphData, enlaces, aps]);

  // Node positions map: id -> { x, y }
  const [nodePositions, setNodePositions] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [positionsLoaded, setPositionsLoaded] = useState<boolean>(false);

  // Debounced DB persistence queue
  const saveTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  const pendingSavesRef = React.useRef<Map<string, { x: number; y: number }>>(new Map());

  // Sets of IDs to differentiate switches from APs
  const switchIdsSet = useMemo(() => new Set(switches.map((s) => s.id)), [switches]);
  const apIdsSet = useMemo(() => new Set(aps.map((a) => a.id)), [aps]);

  // Debounced flush to topologia_posiciones table (for switches) and puntos_red (for APs)
  const queueSavePosition = useCallback((entityId: string, x: number, y: number) => {
    pendingSavesRef.current.set(entityId, { x, y });
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = setTimeout(async () => {
      const entriesToSave: Array<[string, { x: number; y: number }]> = Array.from(pendingSavesRef.current.entries());
      pendingSavesRef.current.clear();
      if (entriesToSave.length === 0) return;

      const switchRows: Array<{ vista: string; equipo_id: string; x: number; y: number; updated_at: string }> = [];
      const apUpdates: Array<{ id: string; x: number; y: number }> = [];

      entriesToSave.forEach(([id, pos]) => {
        if (switchIdsSet.has(id)) {
          switchRows.push({
            vista: 'general',
            equipo_id: id,
            x: Math.round(pos.x),
            y: Math.round(pos.y),
            updated_at: new Date().toISOString()
          });
        } else {
          // Guaranteed to be an AP, avoiding foreign key violation in topologia_posiciones
          apUpdates.push({
            id,
            x: Math.round(pos.x),
            y: Math.round(pos.y)
          });
        }
      });

      try {
        if (switchRows.length > 0) {
          const { error } = await supabase
            .from('topologia_posiciones')
            .upsert(switchRows, { onConflict: 'vista,equipo_id' });

          if (error) {
            console.error('Error al guardar posiciones en topologia_posiciones:', error);
          }
        }

        if (apUpdates.length > 0) {
          await Promise.all(
            apUpdates.map(({ id, x, y }) =>
              supabase
                .from('puntos_red')
                .update({ posicion_x: x, posicion_y: y })
                .eq('id', id)
            )
          );
        }
      } catch (err) {
        console.error('Error inesperado al persistir posiciones:', err);
      }
    }, 400);
  }, [switchIdsSet]);

  // Compute Auto-Layout positions for switches AND APs using Dagre (anti-superposición jerárquico)
  // Compute Auto-Layout positions using Dagre for Switches ONLY, followed by manual AP placement
  const computeAutoLayout = useCallback(
    (swList: TopologiaSwitchVista[], apList: TopologiaApVista[]): Map<string, { x: number; y: number }> => {
      const g = new dagre.graphlib.Graph();
      g.setGraph({
        rankdir: 'TB',
        nodesep: 150, // Distancia horizontal amplia entre switches
        ranksep: 200, // Distancia vertical amplia entre niveles jerárquicos
        marginx: 100,
        marginy: 100
      });
      g.setDefaultEdgeLabel(() => ({}));

      const { nodeRoleMap } = graphData;

      const SWITCH_WIDTH = 270;
      const SWITCH_HEIGHT = 165;
      const AP_WIDTH = 180;
      const AP_HEIGHT = 76;
      const AP_GAP_X = 24;
      const AP_MARGIN_TOP = 50;

      const coreSwitches: TopologiaSwitchVista[] = [];
      const distSwitches: TopologiaSwitchVista[] = [];
      const accesoSwitches: TopologiaSwitchVista[] = [];
      const sinRolSwitches: TopologiaSwitchVista[] = [];

      // 1. Registrar ÚNICAMENTE switches en Dagre con sus dimensiones exactas
      swList.forEach((s) => {
        const r = nodeRoleMap.get(s.id) || 'sin_rol';
        if (r === 'core') coreSwitches.push(s);
        else if (r === 'distribucion') distSwitches.push(s);
        else if (r === 'acceso') accesoSwitches.push(s);
        else sinRolSwitches.push(s);

        g.setNode(s.id, { width: SWITCH_WIDTH, height: SWITCH_HEIGHT });
      });

      const hasParentEdge = new Set<string>();

      // 2. Agregar enlaces troncales entre switches en Dagre respetando la jerarquía de roles
      enlaces.forEach((e) => {
        const u = e.superior_id;
        const v = e.inferior_id;
        if (!g.hasNode(u) || !g.hasNode(v)) return;

        const roleU = nodeRoleMap.get(u) || 'sin_rol';
        const roleV = nodeRoleMap.get(v) || 'sin_rol';
        const rankU = ROLE_RANK[roleU];
        const rankV = ROLE_RANK[roleV];

        if (rankU < rankV) {
          g.setEdge(u, v, { minlen: 1, weight: 2 });
          hasParentEdge.add(v);
        } else if (rankV < rankU) {
          g.setEdge(v, u, { minlen: 1, weight: 2 });
          hasParentEdge.add(u);
        }
      });

      // 3. Anclar switches aislados a su nivel jerárquico correspondiente para orden visual
      if (coreSwitches.length > 0) {
        distSwitches.forEach((ds) => {
          if (!hasParentEdge.has(ds.id)) {
            g.setEdge(coreSwitches[0].id, ds.id, { minlen: 1, weight: 1 });
            hasParentEdge.add(ds.id);
          }
        });
      }

      const parentForAcceso = distSwitches.length > 0 ? distSwitches[0] : coreSwitches[0];
      if (parentForAcceso) {
        accesoSwitches.forEach((asw) => {
          if (!hasParentEdge.has(asw.id)) {
            g.setEdge(parentForAcceso.id, asw.id, { minlen: 1, weight: 1 });
            hasParentEdge.add(asw.id);
          }
        });
      }

      const parentForSinRol = accesoSwitches.length > 0
        ? accesoSwitches[0]
        : (distSwitches.length > 0 ? distSwitches[0] : coreSwitches[0]);
      if (parentForSinRol) {
        sinRolSwitches.forEach((sr) => {
          if (!hasParentEdge.has(sr.id)) {
            g.setEdge(parentForSinRol.id, sr.id, { minlen: 1, weight: 1 });
            hasParentEdge.add(sr.id);
          }
        });
      }

      // 4. Ejecutar layout de Dagre solo para switches
      dagre.layout(g);

      // 5. Convertir coordenadas del centro a esquinas superiores izquierdas de los switches
      const resultMap = new Map<string, { x: number; y: number }>();
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      g.nodes().forEach((swId) => {
        const node = g.node(swId);
        if (node && node.x !== undefined && node.y !== undefined) {
          const leftX = Math.round(node.x - SWITCH_WIDTH / 2);
          const topY = Math.round(node.y - SWITCH_HEIGHT / 2);
          resultMap.set(swId, { x: leftX, y: topY });

          if (leftX < minX) minX = leftX;
          if (leftX + SWITCH_WIDTH > maxX) maxX = leftX + SWITCH_WIDTH;
          if (topY < minY) minY = topY;
          if (topY + SWITCH_HEIGHT > maxY) maxY = topY + SWITCH_HEIGHT;
        }
      });

      // Valores de respaldo si no hay switches
      if (minX === Infinity) {
        minX = 100;
        maxX = 600;
        minY = 100;
        maxY = 600;
      }

      // 6. Clasificar APs: asignados a un switch existente vs desconectados
      const apsBySwitch = new Map<string, TopologiaApVista[]>();
      const disconnectedAps: TopologiaApVista[] = [];

      apList.forEach((ap) => {
        if (ap.switch_id && resultMap.has(ap.switch_id)) {
          const list = apsBySwitch.get(ap.switch_id) || [];
          list.push(ap);
          apsBySwitch.set(ap.switch_id, list);
        } else {
          disconnectedAps.push(ap);
        }
      });

      // 7. Posicionar APs conectados manualmente justo debajo de su switch padre en línea horizontal
      apsBySwitch.forEach((switchAps, swId) => {
        const swPos = resultMap.get(swId)!;
        const count = switchAps.length;
        const totalApsWidth = count * AP_WIDTH + (count - 1) * AP_GAP_X;
        const switchCenterX = swPos.x + SWITCH_WIDTH / 2;
        const startX = Math.round(switchCenterX - totalApsWidth / 2);
        const apY = Math.round(swPos.y + SWITCH_HEIGHT + AP_MARGIN_TOP);

        switchAps.forEach((ap, idx) => {
          const apX = Math.round(startX + idx * (AP_WIDTH + AP_GAP_X));
          resultMap.set(ap.id, { x: apX, y: apY });

          if (apX < minX) minX = apX;
          if (apX + AP_WIDTH > maxX) maxX = apX + AP_WIDTH;
          if (apY + AP_HEIGHT > maxY) maxY = apY + AP_HEIGHT;
        });
      });

      // 8. Calcular el área / bounding box de los switches de cada edificio
      const buildingSwitchesBounds = new Map<string, { minX: number; maxX: number; maxY: number }>();

      swList.forEach((sw) => {
        const bKey = normalizeBuildingName(sw.edificio);
        if (bKey && resultMap.has(sw.id)) {
          const pos = resultMap.get(sw.id)!;
          const k = bKey.toLowerCase();
          const cur = buildingSwitchesBounds.get(k) || {
            minX: Infinity,
            maxX: -Infinity,
            maxY: -Infinity
          };
          cur.minX = Math.min(cur.minX, pos.x);
          cur.maxX = Math.max(cur.maxX, pos.x + SWITCH_WIDTH);
          cur.maxY = Math.max(cur.maxY, pos.y + SWITCH_HEIGHT);
          buildingSwitchesBounds.set(k, cur);
        }
      });

      // Incluir también APs ya conectados a los switches del edificio en caso de extenderse más abajo
      apsBySwitch.forEach((switchAps, swId) => {
        const sw = swList.find((s) => s.id === swId);
        if (sw) {
          const bKey = normalizeBuildingName(sw.edificio);
          if (bKey) {
            const k = bKey.toLowerCase();
            const cur = buildingSwitchesBounds.get(k);
            if (cur) {
              switchAps.forEach((ap) => {
                const apPos = resultMap.get(ap.id);
                if (apPos) {
                  cur.minX = Math.min(cur.minX, apPos.x);
                  cur.maxX = Math.max(cur.maxX, apPos.x + AP_WIDTH);
                  cur.maxY = Math.max(cur.maxY, apPos.y + AP_HEIGHT);
                }
              });
            }
          }
        }
      });

      // 9. Agrupar APs desconectados por edificioNombre y separar los que no tienen edificio asignado
      const disconnectedByBuilding = new Map<string, TopologiaApVista[]>();
      const unassignedAps: TopologiaApVista[] = [];

      disconnectedAps.forEach((ap) => {
        const bKey = normalizeBuildingName(ap.edificioNombre);
        if (!bKey || bKey.toLowerCase() === 'sin edificio' || bKey.toLowerCase() === 'sin asignar') {
          unassignedAps.push(ap);
        } else {
          const list = disconnectedByBuilding.get(bKey) || [];
          list.push(ap);
          disconnectedByBuilding.set(bKey, list);
        }
      });

      // 10. Posicionar APs desconectados de cada edificio a 80px debajo del grupo de switches de ese mismo edificio
      disconnectedByBuilding.forEach((bAps, bKey) => {
        const bounds = buildingSwitchesBounds.get(bKey.toLowerCase());
        const count = bAps.length;
        const totalApsWidth = count * AP_WIDTH + (count - 1) * AP_GAP_X;

        if (bounds && bounds.maxY > -Infinity) {
          // Edificio con switches: colocar fila horizontal centrada a 80px debajo de los switches/APs existentes (maxY + 80px)
          const buildingCenterX = (bounds.minX + bounds.maxX) / 2;
          const startX = Math.round(buildingCenterX - totalApsWidth / 2);
          const apY = Math.round(bounds.maxY + 80);

          bAps.forEach((ap, idx) => {
            const apX = Math.round(startX + idx * (AP_WIDTH + AP_GAP_X));
            resultMap.set(ap.id, { x: apX, y: apY });

            // Actualizar límites para el cálculo de los recuadros de edificio
            bounds.minX = Math.min(bounds.minX, apX);
            bounds.maxX = Math.max(bounds.maxX, apX + AP_WIDTH);
            bounds.maxY = Math.max(bounds.maxY, apY + AP_HEIGHT);

            if (apX < minX) minX = apX;
            if (apX + AP_WIDTH > maxX) maxX = apX + AP_WIDTH;
            if (apY + AP_HEIGHT > maxY) maxY = apY + AP_HEIGHT;
          });
        } else {
          // Edificio sin switches en el lienzo actual: colocar ordenadamente debajo de la topología general
          const topologyCenterX = (minX + maxX) / 2;
          const startX = Math.round(topologyCenterX - totalApsWidth / 2);
          const apY = Math.round(maxY + 120);

          bAps.forEach((ap, idx) => {
            const apX = Math.round(startX + idx * (AP_WIDTH + AP_GAP_X));
            resultMap.set(ap.id, { x: apX, y: apY });

            if (apX < minX) minX = apX;
            if (apX + AP_WIDTH > maxX) maxX = apX + AP_WIDTH;
            if (apY + AP_HEIGHT > maxY) maxY = apY + AP_HEIGHT;
          });
        }
      });

      // 11. Posicionar APs desconectados sin edificio en la zona lateral derecha de "Sin Asignar" / "Pendientes"
      if (unassignedAps.length > 0) {
        const disconnectStartX = maxX + 220;
        const disconnectStartY = Math.max(100, minY);
        const itemsPerRow = 2;

        unassignedAps.forEach((ap, idx) => {
          const col = idx % itemsPerRow;
          const row = Math.floor(idx / itemsPerRow);
          const apX = Math.round(disconnectStartX + col * (AP_WIDTH + AP_GAP_X));
          const apY = Math.round(disconnectStartY + row * (AP_HEIGHT + 30));
          resultMap.set(ap.id, { x: apX, y: apY });
        });
      }

      return resultMap;
    },
    [graphData, enlaces]
  );

  // Initial Load: fetch saved positions from topologia_posiciones and puntos_red
  useEffect(() => {
    let isCancelled = false;
    const loadSavedPositions = async () => {
      try {
        const [
          { data: switchPosData, error: swError },
          { data: apPosData, error: apError }
        ] = await Promise.all([
          supabase
            .from('topologia_posiciones')
            .select('equipo_id, x, y')
            .eq('vista', 'general'),
          supabase
            .from('puntos_red')
            .select('id, posicion_x, posicion_y')
            .eq('tipo_punto', 'wifi_ap')
        ]);

        if (swError) {
          console.error('Error fetching topologia_posiciones:', swError);
        }
        if (apError) {
          console.error('Error fetching puntos_red positions:', apError);
        }

        if (isCancelled) return;

        const savedSwitchMap = new Map<string, { x: number; y: number }>();
        (switchPosData || []).forEach((row) => {
          if (row.equipo_id && row.x !== null && row.y !== null) {
            savedSwitchMap.set(row.equipo_id, { x: Number(row.x), y: Number(row.y) });
          }
        });

        const savedApMap = new Map<string, { x: number; y: number }>();
        (apPosData || []).forEach((row) => {
          if (row.id && row.posicion_x !== null && row.posicion_y !== null) {
            savedApMap.set(row.id, { x: Number(row.posicion_x), y: Number(row.posicion_y) });
          }
        });

        const autoMap = computeAutoLayout(switches, aps);
        const mergedMap = new Map<string, { x: number; y: number }>();

        switches.forEach((sw) => {
          if (savedSwitchMap.has(sw.id)) {
            mergedMap.set(sw.id, savedSwitchMap.get(sw.id)!);
          } else if (autoMap.has(sw.id)) {
            mergedMap.set(sw.id, autoMap.get(sw.id)!);
          }
        });

        aps.forEach((ap) => {
          if (savedApMap.has(ap.id)) {
            mergedMap.set(ap.id, savedApMap.get(ap.id)!);
          } else if (
            ap.posicion_x !== null &&
            ap.posicion_x !== undefined &&
            ap.posicion_y !== null &&
            ap.posicion_y !== undefined
          ) {
            mergedMap.set(ap.id, { x: Number(ap.posicion_x), y: Number(ap.posicion_y) });
          } else if (autoMap.has(ap.id)) {
            mergedMap.set(ap.id, autoMap.get(ap.id)!);
          }
        });

        setNodePositions((prev) => {
          const next = new Map(prev); // Conservamos las posiciones anteriores
          mergedMap.forEach((pos, id) => {
            if (!next.has(id)) {
              next.set(id, pos); // Solo agregamos las que no existían
            }
          });
          return next;
        });
        setPositionsLoaded(true);
      } catch (err) {
        console.error('Error loading positions:', err);
        if (!isCancelled) {
          const autoMap = computeAutoLayout(switches, aps);
          setNodePositions(autoMap);
          setPositionsLoaded(true);
        }
      }
    };

    loadSavedPositions();

    return () => {
      isCancelled = true;
    };
  }, [switches, aps, computeAutoLayout]);

  // Handle new switches or APs without saved positions
  useEffect(() => {
    if (!positionsLoaded) return;
    setNodePositions((prev) => {
      let changed = false;
      const next = new Map(prev);
      const auto = computeAutoLayout(switches, aps);

      switches.forEach((sw) => {
        if (!next.has(sw.id)) {
          if (auto.has(sw.id)) {
            next.set(sw.id, auto.get(sw.id)!);
            changed = true;
          }
        }
      });

      aps.forEach((ap) => {
        if (!next.has(ap.id)) {
          if (auto.has(ap.id)) {
            next.set(ap.id, auto.get(ap.id)!);
            changed = true;
          }
        }
      });

      return changed ? next : prev;
    });
  }, [switches, aps, positionsLoaded, computeAutoLayout]);

  // Compute visible switches based on levelFilter & collapse
  const visibleSwitches = useMemo(() => {
    const isLevelVisible = (role: string) => {
      if (levelFilter === 'core') return role === 'core';
      if (levelFilter === 'core_dist') return role === 'core' || role === 'distribucion';
      return true;
    };

    return switches.filter((s) => {
      const r = graphData.nodeRoleMap.get(s.id) || 'sin_rol';
      if (!isLevelVisible(r)) return false;
      if (hiddenByCollapse.has(s.id)) return false;
      return true;
    });
  }, [switches, levelFilter, hiddenByCollapse, graphData.nodeRoleMap]);

  // Compute visible APs
  const visibleAps = useMemo(() => {
    if (filtroAps === 'ninguno') return [];
    const visibleSwitchIds = new Set(visibleSwitches.map((s) => s.id));

    return aps.filter((ap) => {
      if (ap.switch_id) {
        // Connected AP is visible only if its parent switch is visible
        return visibleSwitchIds.has(ap.switch_id);
      }
      // Floating / unassigned AP is visible if all levels are shown
      return levelFilter === 'all';
    });
  }, [aps, filtroAps, visibleSwitches, levelFilter]);

  // 1. Dynamic Building Group calculation from active nodes
  const computeBuildingGroups = useCallback((activeNodes: Node[]): Node[] => {
    if (!showBuildingGroups) return [];

    // Collect switch and AP nodes
    const contentNodes = activeNodes.filter(n => n.type === 'switchNode' || n.type === 'apNode');
    if (contentNodes.length === 0) return [];

    // Group nodes by building name
    const buildingMap: Map<string, Node[]> = new Map();

    contentNodes.forEach((node) => {
      let rawBuilding = '';
      if (node.type === 'switchNode') {
        const sw = (node.data as SwitchNodeData)?.switchData;
        rawBuilding = sw?.edificio || '';
      } else if (node.type === 'apNode') {
        const ap = (node.data as ApNodeData)?.apData;
        rawBuilding = ap?.edificioNombre || '';
      }

      const buildingName = normalizeBuildingName(rawBuilding);
      if (!buildingName) return; // No dibujar contenedor de edificio para equipos sin asignar

      const list = buildingMap.get(buildingName) || [];
      list.push(node);
      buildingMap.set(buildingName, list);
    });

    const groupNodes: Node[] = [];
    let buildingIdx = 0;

    buildingMap.forEach((bNodes, bName) => {
      if (bNodes.length === 0) return;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      bNodes.forEach((node) => {
        const isAp = node.type === 'apNode';
        const w = isAp ? 176 : 264;
        const h = isAp ? 76 : 165;
        const x = node.position.x;
        const y = node.position.y;

        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x + w > maxX) maxX = x + w;
        if (y + h > maxY) maxY = y + h;
      });

      const padX = 32;
      const padTop = 40;
      const padBottom = 26;

      const groupData: BuildingGroupNodeData = {
        buildingName: bName,
        nodeCount: bNodes.length,
        width: (maxX - minX) + padX * 2,
        height: (maxY - minY) + padTop + padBottom,
        colorTheme: getBuildingTheme(bName, buildingIdx++)
      };

      groupNodes.push({
        id: `building-group-${bName.replace(/\s+/g, '-').toLowerCase()}`,
        type: 'buildingGroup',
        position: {
          x: minX - padX,
          y: minY - padTop
        },
        data: groupData,
        zIndex: -10,
        selectable: false,
        draggable: false,
        deletable: false,
        focusable: false
      });
    });

    return groupNodes;
  }, [showBuildingGroups]);

  // Synchronize React Flow nodes & edges
  useEffect(() => {
    if (!positionsLoaded) return;

    const visibleSwitchIds = new Set(visibleSwitches.map((s) => s.id));
    const { childrenMap } = graphData;

    setNodes((prevNodes) => {
      const prevNodeMap = new Map(prevNodes.map((n) => [n.id, n]));

      // 1. Build switch nodes
      const swNodes: Node[] = visibleSwitches.map((sw) => {
        const existingNode = prevNodeMap.get(sw.id);
        const pos = existingNode?.position ?? nodePositions.get(sw.id) ?? { x: 100, y: 100 };

        const children = childrenMap.get(sw.id) || new Set();
        const hasChildren = children.size > 0;
        const isCollapsed = collapsedNodes.has(sw.id);

        const isHighlighted = highlightedElements.nodeIds.has(sw.id);
        const isSelected = selectedSwitchId === sw.id;
        const isDimmed =
          (selectedSwitchId !== null || selectedEnlaceId !== null || selectedApId !== null) &&
          !isHighlighted &&
          !isSelected;

        const nodeData: SwitchNodeData = {
          switchData: sw,
          isHighlighted,
          isDimmed,
          isSelected,
          hasChildren,
          isCollapsed,
          onToggleCollapse: handleToggleCollapse,
          onSelectNode: handleSelectSwitch
        };

        return {
          id: sw.id,
          type: 'switchNode',
          position: pos,
          data: nodeData
        };
      });

      // 2. Build AP nodes
      const apNodesList: Node[] = visibleAps.map((ap) => {
        const existingNode = prevNodeMap.get(ap.id);
        const pos = existingNode?.position ?? nodePositions.get(ap.id) ?? { x: 100, y: 400 };

        const isHighlighted = highlightedElements.nodeIds.has(ap.id);
        const isSelected = selectedApId === ap.id;
        const isDimmed =
          (selectedSwitchId !== null || selectedEnlaceId !== null || selectedApId !== null) &&
          !isHighlighted &&
          !isSelected;

        const nodeData: ApNodeData = {
          apData: ap,
          isHighlighted,
          isDimmed,
          isSelected,
          onSelectNode: handleSelectAp
        };

        return {
          id: ap.id,
          type: 'apNode',
          position: pos,
          data: nodeData
        };
      });

      // 3. Compute dynamic building groups behind content nodes
      const allContentNodes = [...swNodes, ...apNodesList];
      const buildingGroupNodes = computeBuildingGroups(allContentNodes);

      // Return group nodes first (rendered behind) followed by switches and APs
      return [...buildingGroupNodes, ...allContentNodes];
    });

    // Synchronize Edges (Trunk Links + AP Links)
    const pairCountMap: Map<string, number> = new Map();
    const pairTotalMap: Map<string, number> = new Map();

    enlaces.forEach((e) => {
      if (!visibleSwitchIds.has(e.superior_id) || !visibleSwitchIds.has(e.inferior_id)) return;
      const pairKey = [e.superior_id, e.inferior_id].sort().join('___');
      pairTotalMap.set(pairKey, (pairTotalMap.get(pairKey) || 0) + 1);
    });

    const rfEdges: Edge[] = [];

    // A. Trunk edges between switches
    enlaces.forEach((e) => {
      if (!visibleSwitchIds.has(e.superior_id) || !visibleSwitchIds.has(e.inferior_id)) return;

      const pairKey = [e.superior_id, e.inferior_id].sort().join('___');
      const totalPairs = pairTotalMap.get(pairKey) || 1;
      const currentIdx = pairCountMap.get(pairKey) || 0;
      pairCountMap.set(pairKey, currentIdx + 1);

      const rolSup = normalizeRole(e.superior_rol);
      const rolInf = normalizeRole(e.inferior_rol);
      const isHorizontal = rolSup === 'sin_rol' || rolInf === 'sin_rol' || rolSup === rolInf;

      const sourceId = e.superior_id;
      const targetId = e.inferior_id;

      let sourceHandle = 'bottom';
      let targetHandle = 'top';

      if (isHorizontal) {
        const posSup = nodePositions.get(e.superior_id);
        const posInf = nodePositions.get(e.inferior_id);
        const xSup = posSup?.x ?? 0;
        const xInf = posInf?.x ?? 0;

        if (xSup <= xInf) {
          sourceHandle = 'right-source';
          targetHandle = 'left-target';
        } else {
          sourceHandle = 'left-source';
          targetHandle = 'right-target';
        }
      } else {
        sourceHandle = 'bottom';
        targetHandle = 'top';
      }

      let curveOffset = 0;
      if (totalPairs > 1) {
        curveOffset = currentIdx === 0 ? -45 : 45;
      }

      const isHighlighted = highlightedElements.edgeIds.has(e.enlace_id);
      const isDimmed =
        (selectedSwitchId !== null || selectedEnlaceId !== null || selectedApId !== null) && !isHighlighted;

      rfEdges.push({
        id: e.enlace_id,
        type: 'trunkEdge',
        source: sourceId,
        target: targetId,
        sourceHandle,
        targetHandle,
        data: {
          enlaceId: e.enlace_id,
          esPrincipal: e.es_principal,
          saltaJerarquia: Boolean(e.salta_jerarquia),
          superiorPuerto: e.superior_puerto,
          inferiorPuerto: e.inferior_puerto,
          curveOffset,
          isHighlighted,
          isDimmed
        }
      });
    });

    // B. AP edges from Switch to AP (dashed light purple / violet line)
    visibleAps.forEach((ap) => {
      if (!ap.switch_id || !visibleSwitchIds.has(ap.switch_id)) return;

      const edgeId = `edge-ap-${ap.id}`;
      const isHighlighted = highlightedElements.edgeIds.has(edgeId) || highlightedElements.nodeIds.has(ap.id);
      const isDimmed =
        (selectedSwitchId !== null || selectedEnlaceId !== null || selectedApId !== null) && !isHighlighted;

      rfEdges.push({
        id: edgeId,
        source: ap.switch_id,
        target: ap.id,
        sourceHandle: 'bottom',
        targetHandle: 'top',
        type: 'smoothstep',
        animated: true,
        style: {
          stroke: isHighlighted ? '#9333ea' : '#c084fc',
          strokeWidth: isHighlighted ? 2.5 : 2,
          strokeDasharray: '4,4',
          opacity: isDimmed ? 0.25 : 1
        },
        data: {
          isApEdge: true,
          apCode: ap.codigo,
          puerto: ap.puerto_switch_id
        }
      });
    });

    setEdges(rfEdges);
  }, [
    positionsLoaded,
    visibleSwitches,
    visibleAps,
    nodePositions,
    enlaces,
    graphData,
    highlightedElements,
    selectedSwitchId,
    selectedEnlaceId,
    selectedApId,
    collapsedNodes,
    computeBuildingGroups,
    handleToggleCollapse,
    handleSelectSwitch,
    handleSelectAp,
    setNodes,
    setEdges
  ]);

  // Live node drag handler: Solo actualiza la posición visual sin recalcular grupos
  const handleNodeDrag = useCallback(
    (_: any, draggedNode: Node) => {
      setNodes((prevNodes) =>
        prevNodes.map((n) =>
          n.id === draggedNode.id ? { ...n, position: draggedNode.position } : n
        )
      );
    },
    [setNodes]
  );

  // Handle Drag Stop: persist to state, queue DB upsert, and finalize building groups
  const handleNodeDragStop = useCallback(
    (_: any, node: Node) => {
      const { id, position } = node;
      
      // 1. Guardar en el mapa de posiciones
      setNodePositions((prev) => {
        const next = new Map(prev);
        next.set(id, { x: position.x, y: position.y });
        return next;
      });
      
      // 2. Guardar en base de datos
      queueSavePosition(id, position.x, position.y);

      // 3. Actualizar nodo y recalcular edificios
      setNodes((prevNodes) => {
        // Primero actualizamos el nodo arrastrado en el arreglo
        const updatedNodes = prevNodes.map((n) =>
          n.id === id ? { ...n, position: position } : n
        );
        
        // Recalculamos los grupos usando las posiciones actualizadas
        const updatedGroups = computeBuildingGroups(updatedNodes);
        const nonGroupNodes = updatedNodes.filter((n) => n.type !== 'buildingGroup');

        return [...updatedGroups, ...nonGroupNodes];
      });
    },
    [queueSavePosition, computeBuildingGroups, setNodes]
  );

  // If selectedEnlaceIdFromList is passed from Listado, select it
  useEffect(() => {
    if (selectedEnlaceIdFromList) {
      setSelectedEnlaceId(selectedEnlaceIdFromList);
      setSelectedSwitchId(null);
      setSelectedApId(null);
      setSidebarOpen(true);
      onClearSelectedEnlaceFromList?.();
    }
  }, [selectedEnlaceIdFromList, onClearSelectedEnlaceFromList]);

  // Handler for Edge Click
  const handleEdgeClick = useCallback((_: React.MouseEvent, edge: Edge) => {
    if (edge.data?.isApEdge) {
      // If AP edge, select that AP
      const apId = edge.target;
      setSelectedApId(apId);
      setSelectedSwitchId(null);
      setSelectedEnlaceId(null);
    } else {
      setSelectedEnlaceId(edge.id);
      setSelectedSwitchId(null);
      setSelectedApId(null);
    }
    setEditingRole(false);
    setSidebarOpen(true);
  }, []);

  // Handler for clicking empty canvas
  const handlePaneClick = useCallback(() => {
    setSelectedSwitchId(null);
    setSelectedEnlaceId(null);
    setSelectedApId(null);
    setEditingRole(false);
  }, []);

  // Reset / Reorganize: delete saved positions from DB and reset to auto-layout
  const handleReorganize = useCallback(async () => {
    try {
      const { error } = await supabase
        .from('topologia_posiciones')
        .delete()
        .eq('vista', 'general');

      if (error) {
        console.error('Error al limpiar topologia_posiciones:', error);
      }

      // Reset AP coordinates in puntos_red
      const apIds = aps.map((a) => a.id);
      if (apIds.length > 0) {
        await supabase
          .from('puntos_red')
          .update({ posicion_x: null, posicion_y: null })
          .in('id', apIds);
      }

      const autoMap = computeAutoLayout(switches, aps);
      setNodePositions(autoMap);

      setNodes((prevNodes) => {
        const updated = prevNodes.map((n) => {
          const autoPos = autoMap.get(n.id) ?? n.position;
          return {
            ...n,
            position: autoPos
          };
        });

        const updatedGroups = computeBuildingGroups(updated);
        const nonGroupNodes = updated.filter((n) => n.type !== 'buildingGroup');
        return [...updatedGroups, ...nonGroupNodes];
      });

      setTimeout(() => {
        reactFlowInstance.fitView({ padding: 0.2, duration: 400 });
      }, 50);
    } catch (err) {
      console.error('Error during reorganize:', err);
    }
  }, [computeAutoLayout, switches, aps, computeBuildingGroups, setNodes, reactFlowInstance]);

  // Fit view button handler
  const handleFitView = useCallback(() => {
    reactFlowInstance.fitView({ padding: 0.15, duration: 300 });
  }, [reactFlowInstance]);

  // 3. Export Topology to PNG (supports modern Tailwind v4 oklch colors via html-to-image)
  const handleExportTopology = useCallback(async () => {
    console.log('[handleExportTopology] Clic en Exportar Topología detectado. Iniciando captura...');
    const flowContainer = flowWrapperRef.current;
    if (!flowContainer) {
      console.error('[handleExportTopology] Error: flowWrapperRef.current es nulo');
      return;
    }

    try {
      setIsExporting(true);
      console.log('[handleExportTopology] Contenedor principal:', flowContainer);

      // Capturar el contenedor de React Flow (.react-flow) o el contenedor del diagrama
      const captureTarget = (flowContainer.querySelector('.react-flow') as HTMLElement) || flowContainer;
      console.log('[handleExportTopology] Elemento objetivo para captura:', captureTarget);

      const filterFn = (node: HTMLElement) => {
        if (!node || !node.classList) return true;
        const cl = node.classList;
        return !(
          cl.contains('react-flow__controls') ||
          cl.contains('react-flow__minimap') ||
          cl.contains('react-flow__panel') ||
          cl.contains('no-export') ||
          Boolean(node.closest && node.closest('.no-export'))
        );
      };

      const dateStr = new Date().toISOString().slice(0, 10);
      const fileName = `topologia_red_${levelFilter}_${dateStr}.png`;

      // Intentar primero con toBlob (más eficiente y confiable en iframes)
      const blob = await toBlob(captureTarget, {
        backgroundColor: '#f8fafc',
        pixelRatio: 2,
        filter: filterFn,
        skipFonts: true,
        cacheBust: true
      });

      if (blob) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.download = fileName;
        link.href = url;
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
        }, 400);
        console.log('[handleExportTopology] Descarga completada via Blob ObjectURL:', fileName);
      } else {
        const dataUrl = await toPng(captureTarget, {
          backgroundColor: '#f8fafc',
          pixelRatio: 2,
          filter: filterFn,
          skipFonts: true,
          cacheBust: true
        });
        const link = document.createElement('a');
        link.download = fileName;
        link.href = dataUrl;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        console.log('[handleExportTopology] Descarga completada via DataURL:', fileName);
      }
    } catch (err) {
      console.error('[handleExportTopology] Error durante la exportación de topología:', err);
    } finally {
      setIsExporting(false);
    }
  }, [levelFilter]);

  // Selected Switch Object
  const selectedSwitchObj = useMemo(() => {
    if (!selectedSwitchId) return null;
    return switches.find((s) => s.id === selectedSwitchId) || null;
  }, [selectedSwitchId, switches]);

  // Selected Enlace Object
  const selectedEnlaceObj = useMemo(() => {
    if (!selectedEnlaceId) return null;
    return enlaces.find((e) => e.enlace_id === selectedEnlaceId) || null;
  }, [selectedEnlaceId, enlaces]);

  // Selected AP Object
  const selectedApObj = useMemo(() => {
    if (!selectedApId) return null;
    return aps.find((a) => a.id === selectedApId) || null;
  }, [selectedApId, aps]);

  // Switch Links list for sidebar
  const selectedSwitchEnlaces = useMemo(() => {
    if (!selectedSwitchId) return [];
    return enlaces.filter(
      (e) => e.superior_id === selectedSwitchId || e.inferior_id === selectedSwitchId
    );
  }, [selectedSwitchId, enlaces]);

  // Switch APs list for sidebar
  const selectedSwitchAps = useMemo(() => {
    if (!selectedSwitchId) return [];
    return aps.filter((a) => a.switch_id === selectedSwitchId);
  }, [selectedSwitchId, aps]);

  // Role update handler for switch
  const handleSaveRole = async () => {
    if (!selectedSwitchObj || !newRoleValue) return;
    try {
      setSavingRole(true);
      const roleToSave = newRoleValue === 'sin_rol' ? null : newRoleValue;
      const { error } = await supabase
        .from('equipos')
        .update({ rol_red: roleToSave })
        .eq('id', selectedSwitchObj.id);

      if (error) throw error;

      setEditingRole(false);
      onSwitchRoleUpdated?.();
    } catch (err: any) {
      console.error('Error al actualizar rol de red:', err);
      alert('Error al actualizar rol de red: ' + (err.message || String(err)));
    } finally {
      setSavingRole(false);
    }
  };

  return (
    <div
      ref={flowWrapperRef}
      className="relative w-full h-[calc(100vh-200px)] min-h-[720px] bg-slate-50 rounded-2xl border border-slate-200 overflow-hidden shadow-xs select-none"
    >
      {/* Floating button to reopen sidebar when collapsed */}
      {!sidebarOpen && (
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className="absolute top-4 right-4 z-20 flex items-center gap-2 px-3.5 py-2 bg-white/95 backdrop-blur-md rounded-xl border border-slate-200 shadow-lg hover:bg-slate-50 text-slate-700 font-mono text-xs font-bold transition-all hover:shadow-xl cursor-pointer no-export"
          title="Abrir panel de control NMS, filtros y leyenda"
        >
          <SlidersHorizontal className="w-4 h-4 text-blue-600" />
          <span>Panel NMS</span>
        </button>
      )}

      {/* React Flow Canvas: fills 100% width and height behind floating panels */}
      <div className="w-full h-full absolute inset-0">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onEdgeClick={handleEdgeClick}
          onPaneClick={handlePaneClick}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          minZoom={0.2}
          maxZoom={1.8}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1.2} color="#cbd5e1" />
          <Controls showInteractive={false} position="bottom-left" className="!ml-3 !mb-3 no-export" />
          <MiniMap
            position="bottom-right"
            className="!mb-3 !mr-3 !border !border-slate-200 !rounded-xl !overflow-hidden !shadow-md no-export"
            nodeColor={(n) => {
              if (n.type === 'buildingGroup') return 'rgba(224, 231, 255, 0.3)';
              if (n.type === 'apNode') return '#c084fc';
              const sw = (n.data as SwitchNodeData)?.switchData;
              const r = normalizeRole(sw?.rol_red);
              if (r === 'core') return '#9333ea';
              if (r === 'distribucion') return '#2563eb';
              if (r === 'acceso') return '#10b981';
              return '#94a3b8';
            }}
            maskColor="rgba(241, 245, 249, 0.7)"
          />
        </ReactFlow>
      </div>

      {/* FLOATING RIGHT-HAND SIDE PANEL (NMS Controls, Legend & Technical Details) */}
      {sidebarOpen && (
        <aside className="absolute right-4 top-4 bottom-4 z-30 w-80 md:w-88 xl:w-96 bg-white/95 backdrop-blur-md rounded-2xl border border-slate-200/90 shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-right duration-200 font-mono text-xs no-export">
          {/* Header */}
          <div className="p-3.5 border-b border-slate-200/80 flex items-center justify-between bg-slate-50/90 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {selectedSwitchObj ? (
                <>
                  <div className="p-1.5 rounded-lg bg-blue-100 text-blue-800 shrink-0">
                    <Server className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 text-sm truncate">
                      {selectedSwitchObj.codigo}
                    </h3>
                    <span className="text-[10px] text-slate-500 font-sans block truncate">
                      Conmutador de Red
                    </span>
                  </div>
                </>
              ) : selectedApObj ? (
                <>
                  <div className="p-1.5 rounded-lg bg-purple-100 text-purple-800 shrink-0">
                    <Wifi className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 text-sm truncate">
                      {selectedApObj.codigo}
                    </h3>
                    <span className="text-[10px] text-purple-700 font-semibold block truncate">
                      Punto de Acceso WiFi (AP)
                    </span>
                  </div>
                </>
              ) : selectedEnlaceObj ? (
                <>
                  <div className="p-1.5 rounded-lg bg-amber-100 text-amber-800 shrink-0">
                    <Zap className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 pr-1">
                    <h3
                      className="font-bold text-slate-900 text-sm flex items-center gap-1.5 truncate"
                      title={`${selectedEnlaceObj?.superior_codigo || 'Superior'} → ${selectedEnlaceObj?.inferior_codigo || 'Inferior'}`}
                    >
                      <span className="truncate">{selectedEnlaceObj?.superior_codigo}</span>
                      <span className="text-slate-400 font-normal shrink-0">→</span>
                      <span className="truncate">{selectedEnlaceObj?.inferior_codigo}</span>
                    </h3>
                    <span className="text-[10px] text-slate-500 font-sans block truncate">
                      Troncal {selectedEnlaceObj?.es_principal ? 'Principal' : 'Respaldo'}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="p-1.5 rounded-lg bg-indigo-100 text-indigo-700 shrink-0">
                    <SlidersHorizontal className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 text-sm">Controles NMS</h3>
                    <span className="text-[10px] text-slate-500 font-sans block">
                      Filtros y configuración de red
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {(selectedSwitchObj || selectedEnlaceObj || selectedApObj) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSwitchId(null);
                    setSelectedEnlaceId(null);
                    setSelectedApId(null);
                    setEditingRole(false);
                  }}
                  className="px-2 py-1 text-[10px] font-sans font-semibold text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                  title="Volver a los controles generales"
                >
                  Controles
                </button>
              )}
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                title="Colapsar panel (dejar mapa 100% visible)"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="overflow-y-auto flex-1">
            {/* If NO element is selected, show general NMS controls, legend and summary */}
            {!selectedSwitchObj && !selectedEnlaceObj && !selectedApObj && (
              <div className="p-4 space-y-4">
                {/* 1. Nivel Visible */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-slate-700 font-bold text-[11px]">
                    <Layers className="w-3.5 h-3.5 text-slate-500" />
                    <span>NIVEL VISIBLE (SWITCHES)</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-[11px] font-semibold text-center">
                    <button
                      type="button"
                      onClick={() => setLevelFilter('core')}
                      className={`py-1.5 px-1 rounded-lg transition-all cursor-pointer ${
                        levelFilter === 'core'
                          ? 'bg-purple-600 text-white font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                      title="Mostrar conmutadores Core"
                    >
                      Solo Core
                    </button>
                    <button
                      type="button"
                      onClick={() => setLevelFilter('core_dist')}
                      className={`py-1.5 px-1 rounded-lg transition-all cursor-pointer ${
                        levelFilter === 'core_dist'
                          ? 'bg-blue-600 text-white font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                      title="Mostrar conmutadores Core y Distribución"
                    >
                      Core + Dist
                    </button>
                    <button
                      type="button"
                      onClick={() => setLevelFilter('all')}
                      className={`py-1.5 px-1 rounded-lg transition-all cursor-pointer ${
                        levelFilter === 'all'
                          ? 'bg-slate-800 text-white font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                      title="Mostrar todos los conmutadores"
                    >
                      Todos ({switches.length})
                    </button>
                  </div>
                </div>

                {/* 2. Filtro APs */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-slate-700 font-bold text-[11px]">
                    <Wifi className="w-3.5 h-3.5 text-purple-600" />
                    <span>PUNTOS DE ACCESO (APS)</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-[11px] font-semibold text-center">
                    <button
                      type="button"
                      onClick={() => setFiltroAps('todos')}
                      className={`py-1.5 px-1 rounded-lg transition-all cursor-pointer ${
                        filtroAps === 'todos'
                          ? 'bg-purple-600 text-white font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                      title="Mostrar todos los APs"
                    >
                      Todos ({aps.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFiltroAps('conectados')}
                      className={`py-1.5 px-1 rounded-lg transition-all cursor-pointer ${
                        filtroAps === 'conectados'
                          ? 'bg-emerald-600 text-white font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                      title="Mostrar solo APs conectados"
                    >
                      Conectados
                    </button>
                    <button
                      type="button"
                      onClick={() => setFiltroAps('desconectados')}
                      className={`py-1.5 px-1 rounded-lg transition-all cursor-pointer ${
                        filtroAps === 'desconectados'
                          ? 'bg-amber-600 text-white font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                      title="Mostrar solo APs desconectados"
                    >
                      Desconectados
                    </button>
                    <button
                      type="button"
                      onClick={() => setFiltroAps('ninguno')}
                      className={`py-1.5 px-1 rounded-lg transition-all cursor-pointer ${
                        filtroAps === 'ninguno'
                          ? 'bg-slate-700 text-white font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                      title="Ocultar puntos de acceso"
                    >
                      Ninguno
                    </button>
                  </div>
                </div>

                {/* 3. Agrupación por Edificios */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-slate-700 font-bold text-[11px]">
                    <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                    <span>CAPAS Y AGRUPACIÓN</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowBuildingGroups((prev) => !prev)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-xl border transition-all cursor-pointer text-left ${
                      showBuildingGroups
                        ? 'bg-indigo-50/80 border-indigo-200 text-indigo-900'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Building2 className={`w-4 h-4 ${showBuildingGroups ? 'text-indigo-600' : 'text-slate-400'}`} />
                      <div>
                        <div className="font-bold text-[11px]">Agrupar por Edificio</div>
                        <div className="text-[10px] text-slate-500 font-sans">
                          {showBuildingGroups ? 'Contenedores dinámicos activos' : 'Sin contenedores de edificio'}
                        </div>
                      </div>
                    </div>
                    <div className={`w-8 h-4.5 rounded-full transition-colors p-0.5 relative flex items-center ${
                      showBuildingGroups ? 'bg-indigo-600' : 'bg-slate-300'
                    }`}>
                      <div className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                        showBuildingGroups ? 'translate-x-3.5' : 'translate-x-0'
                      }`} />
                    </div>
                  </button>
                </div>

                {/* 4. Acciones del Lienzo */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-slate-700 font-bold text-[11px]">
                    <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
                    <span>ACCIONES DEL LIENZO</span>
                  </div>
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={handleReorganize}
                      className="w-full py-2 px-3 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl font-bold text-[11px] transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
                      title="Reorganizar switches y APs jerárquicamente con algoritmo Dagre sin superposición"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
                      <span>Reorganizar (Dagre)</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleFitView}
                      className="w-full py-2 px-3 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl font-bold text-[11px] transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
                      title="Ajustar zoom y centrar todos los nodos visibles"
                    >
                      <Maximize2 className="w-3.5 h-3.5 text-slate-600" />
                      <span>Ajustar a Pantalla</span>
                    </button>

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={handleExportTopology}
                      className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-[11px] transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      title="Descargar captura PNG de alta resolución de la topología activa"
                    >
                      {isExporting ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Generando PNG...</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" />
                          <span>Exportar Topología (PNG)</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* 5. Leyenda del Esquema */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Leyenda del Esquema
                  </span>
                  <div className="grid grid-cols-2 gap-2 text-[10px]">
                    <div className="flex items-center gap-1.5">
                      <span className="w-3.5 h-1.5 bg-purple-600 rounded"></span>
                      <span className="text-purple-900 font-bold">Core</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-3.5 h-1.5 bg-blue-600 rounded"></span>
                      <span className="text-blue-900 font-bold">Distribución</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-3.5 h-1.5 bg-emerald-600 rounded"></span>
                      <span className="text-emerald-900 font-bold">Acceso</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-3.5 h-1.5 bg-slate-400 rounded"></span>
                      <span className="text-slate-600">Sin Rol</span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-1.5 text-[10px]">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-0.5 bg-blue-600"></span>
                      <span className="text-slate-700 font-medium">Troncal SFP (Fibra)</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-5 border-b-2 border-dashed border-amber-600"></span>
                      <span className="text-amber-800 font-medium">Troncal Respaldo</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-5 border-b-2 border-dashed border-purple-400"></span>
                      <span className="text-purple-800 font-medium flex items-center gap-1">
                        <Wifi className="w-3 h-3 text-purple-600" />
                        <span>Enlace AP WiFi</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-4 h-2 rounded border border-dashed border-indigo-400 bg-indigo-50/50"></div>
                      <span className="text-indigo-800 font-medium flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-indigo-600" />
                        <span>Grupo por Edificio</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* 6. Resumen de Inventario NMS */}
                <div className="p-3 bg-white rounded-xl border border-slate-200 text-[10px] space-y-1.5">
                  <span className="font-bold text-slate-700 uppercase tracking-wide block">
                    Resumen de Topología
                  </span>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Switches en lienzo:</span>
                    <span className="font-bold text-slate-900">{nodes.filter((n) => n.type === 'switchNode').length} / {switches.length}</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Puntos de Acceso:</span>
                    <span className="font-bold text-purple-800">{nodes.filter((n) => n.type === 'apNode').length} / {aps.length}</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Troncales activas:</span>
                    <span className="font-bold text-blue-800">{edges.filter((e) => !e.data?.isApEdge).length}</span>
                  </div>
                </div>
              </div>
            )}

          {/* Panel Content for Selected AP */}
          {selectedApObj && (
            <div className="p-4 space-y-4">
              <div className="bg-purple-50/50 p-3.5 rounded-xl border border-purple-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Dirección IP:</span>
                  <span className="font-bold text-purple-900 font-mono text-sm">
                    {selectedApObj.direccion_ip || 'Sin IP asignada'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Dirección MAC:</span>
                  <span className="font-semibold text-slate-800 font-mono">
                    {selectedApObj.direccion_mac || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Número de Serie:</span>
                  <span className="font-semibold text-slate-800">
                    {selectedApObj.numero_serie || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Estado:</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>{selectedApObj.estado_ciclo_vida || 'instalado'}</span>
                  </span>
                </div>
              </div>

              {/* Ubicación del AP */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                <span className="font-bold text-slate-800 text-[11px] uppercase tracking-wide block flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Ubicación Física</span>
                </span>
                <div className="space-y-1 text-slate-700">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Edificio:</span>
                    <span className="font-bold text-slate-900">{selectedApObj.edificioNombre || 'Sin asignar'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Piso / Sector:</span>
                    <span className="font-semibold text-slate-800">{selectedApObj.pisoNombre || '—'}</span>
                  </div>
                  {selectedApObj.ubicacion_especifica && (
                    <div className="pt-1 border-t border-slate-200 text-[11px] text-slate-600">
                      {selectedApObj.ubicacion_especifica}
                    </div>
                  )}
                </div>
              </div>

              {/* Conexión a Switch */}
              <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
                <span className="font-bold text-slate-800 text-[11px] uppercase tracking-wide block">
                  Conexión a Conmutador
                </span>
                {selectedApObj.switch_id ? (
                  <div
                    onClick={() => {
                      if (selectedApObj.switch_id) {
                        handleSelectSwitch(selectedApObj.switch_id);
                      }
                    }}
                    className="p-2.5 bg-blue-50/70 hover:bg-blue-100/70 rounded-lg border border-blue-200 transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2">
                      <Server className="w-4 h-4 text-blue-600" />
                      <div>
                        <span className="font-bold text-blue-900 block">
                          {selectedApObj.switchCodigo || selectedApObj.switch_id}
                        </span>
                        <span className="text-[10px] text-blue-700">
                          {selectedApObj.puerto_switch_id ? `Puerto: ${selectedApObj.puerto_switch_id}` : 'Puerto asignado'}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-blue-500" />
                  </div>
                ) : (
                  <div className="p-2.5 bg-amber-50 text-amber-800 rounded-lg border border-amber-200 text-xs">
                    Este AP está registrado pero no tiene switch asignado (nodo flotante).
                  </div>
                )}
              </div>

              {/* Botón Abrir Ficha / Editar AP */}
              <div className="pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => onOpenApFicha?.(selectedApObj.id)}
                  className="w-full py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold font-mono text-xs transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
                  title="Abrir ficha técnica o editar detalles del Access Point"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Abrir Ficha / Editar AP</span>
                </button>
              </div>
            </div>
          )}

          {/* Panel Content for Selected SWITCH */}
          {selectedSwitchObj && (
            <div className="p-4 space-y-4">
              {/* Resumen General */}
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Modelo:</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {selectedSwitchObj.marca ? `${selectedSwitchObj.marca} ` : ''}
                    {selectedSwitchObj.modelo || 'Sin modelo'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Edificio:</span>
                  <span className="font-semibold text-slate-800 text-right text-[11px]">
                    {selectedSwitchObj.edificio || 'Sin edificio'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Ubicación:</span>
                  <span className="font-semibold text-slate-800 text-right text-[11px] truncate max-w-[200px]" title={selectedSwitchObj.ubicacion || ''}>
                    {selectedSwitchObj.ubicacion || 'Sin ubicación'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Puertos SFP:</span>
                  <span className="font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded text-[11px]">
                    {selectedSwitchObj.sfp_conectados ?? 0} conectados / {selectedSwitchObj.puertos_sfp ?? 0} totales
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-[11px]">Puertos RJ45:</span>
                  <span className="font-semibold text-slate-700 text-[11px]">
                    {selectedSwitchObj.puertos_rj45 ?? 0} puertos
                  </span>
                </div>
              </div>

              {/* Selector Editable: Rol en la Red */}
              <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700 text-[11px] uppercase tracking-wide">
                    Rol en la Red:
                  </span>
                  {!editingRole && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRole(true);
                        setNewRoleValue(normalizeRole(selectedSwitchObj.rol_red));
                      }}
                      className="text-blue-600 hover:text-blue-800 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3" />
                      <span>Cambiar rol</span>
                    </button>
                  )}
                </div>

                {editingRole ? (
                  <div className="space-y-2 pt-1">
                    <select
                      value={newRoleValue}
                      onChange={(e) => setNewRoleValue(e.target.value)}
                      className="w-full py-1.5 px-2 border border-blue-400 rounded-lg text-xs bg-white font-mono focus:ring-1 focus:ring-blue-600 focus:outline-none"
                    >
                      <option value="core">Core (Troncal principal)</option>
                      <option value="distribucion">Distribución (Agregación)</option>
                      <option value="acceso">Acceso (Borde)</option>
                      <option value="sin_rol">Sin rol asignado</option>
                    </select>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingRole(false)}
                        disabled={savingRole}
                        className="px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100 rounded border border-slate-300 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveRole}
                        disabled={savingRole}
                        className="px-3 py-1 text-[11px] bg-blue-600 hover:bg-blue-700 text-white rounded font-bold transition-colors flex items-center gap-1 cursor-pointer shadow-2xs"
                      >
                        {savingRole ? (
                          <RefreshCw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3" />
                        )}
                        <span>Guardar</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900 capitalize">
                      {normalizeRole(selectedSwitchObj.rol_red)}
                    </span>
                    <span className="text-[10px] text-slate-400 font-sans">
                      (Nivel jerárquico actual)
                    </span>
                  </div>
                )}
              </div>

              {/* APs Conectados a este switch */}
              {selectedSwitchAps.length > 0 && (
                <div className="space-y-2">
                  <span className="font-bold text-purple-900 text-[11px] uppercase tracking-wide block flex items-center gap-1.5">
                    <Wifi className="w-3.5 h-3.5 text-purple-600" />
                    <span>Access Points Conectados ({selectedSwitchAps.length}):</span>
                  </span>
                  <div className="space-y-1.5">
                    {selectedSwitchAps.map((ap) => (
                      <div
                        key={ap.id}
                        onClick={() => handleSelectAp(ap.id)}
                        className="p-2 bg-purple-50/60 hover:bg-purple-100/70 border border-purple-200 rounded-lg flex items-center justify-between cursor-pointer transition-colors"
                      >
                        <div>
                          <span className="font-bold text-purple-950 block">{ap.codigo}</span>
                          <span className="text-[10px] text-purple-700">{ap.direccion_ip || 'Sin IP'}</span>
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 text-purple-500" />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Lista de Enlaces Troncales del Switch */}
              <div className="space-y-2">
                <span className="font-bold text-slate-800 text-[11px] uppercase tracking-wide block">
                  Troncales Conectados ({selectedSwitchEnlaces.length}):
                </span>

                {selectedSwitchEnlaces.length === 0 ? (
                  <div className="p-3 bg-amber-50 text-amber-800 rounded-xl border border-amber-200 text-xs">
                    Este switch no tiene enlaces troncales activos.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedSwitchEnlaces.map((e) => {
                      const isSuperior = e.superior_id === selectedSwitchObj.id;
                      const neighborCode = isSuperior ? e.inferior_codigo : e.superior_codigo;
                      const neighborPort = isSuperior ? e.inferior_puerto : e.superior_puerto;
                      const localPort = isSuperior ? e.superior_puerto : e.inferior_puerto;

                      return (
                        <div
                          key={e.enlace_id}
                          onClick={() => {
                            setSelectedEnlaceId(e.enlace_id);
                            setSelectedSwitchId(null);
                            setSelectedApId(null);
                          }}
                          className="p-2.5 bg-slate-50 hover:bg-blue-50/60 rounded-xl border border-slate-200 hover:border-blue-300 transition-all cursor-pointer space-y-1 group"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-blue-700 group-hover:underline">
                              ↔ {neighborCode}
                            </span>
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.2 rounded border ${
                                e.es_principal
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : 'bg-indigo-100 text-indigo-900 border-indigo-300'
                              }`}
                            >
                              {e.es_principal ? 'Principal' : 'Respaldo'}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            Local: SFP {localPort} ↔ Remoto: SFP {neighborPort}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Action: Abrir ficha del equipo */}
              <div className="pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => onOpenSwitchFicha?.(selectedSwitchObj)}
                  className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold font-mono text-xs transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir Ficha del Equipo</span>
                </button>
              </div>
            </div>
          )}

          {/* Panel Content for Selected ENLACE */}
          {selectedEnlaceObj && (
            <div className="p-4 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 text-[11px]">Tipo de Enlace:</span>
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                      selectedEnlaceObj.es_principal
                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                        : 'bg-indigo-100 text-indigo-900 border-indigo-300'
                    }`}
                  >
                    {selectedEnlaceObj.es_principal ? (
                      <Zap className="w-3 h-3 text-amber-700" />
                    ) : (
                      <Shield className="w-3 h-3 text-indigo-700" />
                    )}
                    <span>{selectedEnlaceObj.es_principal ? 'Principal' : 'Respaldo'}</span>
                  </span>
                  {selectedEnlaceObj.salta_jerarquia && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                      Salta Distribución
                    </span>
                  )}
                </div>
              </div>

              {/* Extremo Superior */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-slate-500">
                    Superior
                  </span>
                  <span className="font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded text-[11px] border border-amber-300">
                    SFP {selectedEnlaceObj.superior_puerto}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold text-slate-900 text-sm">
                    {selectedEnlaceObj.superior_codigo}
                  </span>
                  {renderRoleBadge(selectedEnlaceObj.superior_rol)}
                </div>
                {selectedEnlaceObj.superior_modelo && (
                  <div className="text-[11px] text-slate-500 font-sans">
                    {selectedEnlaceObj.superior_modelo}
                  </div>
                )}
                <div className="text-[10px] text-slate-600 font-mono bg-white p-1.5 rounded border border-slate-200 flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate">
                    {[
                      selectedEnlaceObj.superior_edificio,
                      selectedEnlaceObj.superior_piso,
                      selectedEnlaceObj.superior_rack
                    ].filter(Boolean).join(' · ') || selectedEnlaceObj.superior_ubicacion || 'Sin ubicación'}
                  </span>
                </div>
              </div>

              {/* Extremo Inferior */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-slate-500">
                    Inferior
                  </span>
                  <span className="font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded text-[11px] border border-amber-300">
                    SFP {selectedEnlaceObj.inferior_puerto}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold text-slate-900 text-sm">
                    {selectedEnlaceObj.inferior_codigo}
                  </span>
                  {renderRoleBadge(selectedEnlaceObj.inferior_rol)}
                </div>
                {selectedEnlaceObj.inferior_modelo && (
                  <div className="text-[11px] text-slate-500 font-sans">
                    {selectedEnlaceObj.inferior_modelo}
                  </div>
                )}
                <div className="text-[10px] text-slate-600 font-mono bg-white p-1.5 rounded border border-slate-200 flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate">
                    {[
                      selectedEnlaceObj.inferior_edificio,
                      selectedEnlaceObj.inferior_piso,
                      selectedEnlaceObj.inferior_rack
                    ].filter(Boolean).join(' · ') || selectedEnlaceObj.inferior_ubicacion || 'Sin ubicación'}
                  </span>
                </div>
              </div>

              {/* Fecha de Registro */}
              <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
                <span className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>Registrado:</span>
                </span>
                <span className="font-semibold text-slate-800">
                  {selectedEnlaceObj.created_at
                    ? new Date(selectedEnlaceObj.created_at).toLocaleDateString()
                    : '—'}
                </span>
              </div>

              {/* Botones de acción del enlace */}
              <div className="pt-2 border-t border-slate-200 space-y-2">
                <button
                  type="button"
                  onClick={() => onNavigateToListadoWithEnlace?.(selectedEnlaceObj.enlace_id)}
                  className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl font-bold font-mono text-xs transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <List className="w-3.5 h-3.5 text-slate-600" />
                  <span>Ver en Listado</span>
                </button>

                <button
                  type="button"
                  onClick={() => onDisconnectEnlace(selectedEnlaceObj)}
                  className="w-full py-2 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 hover:border-rose-600 rounded-xl font-bold font-mono text-xs transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>Desconectar Enlace</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>
    )}
  </div>
  );
};

// Export wrapper with ReactFlowProvider
export const TopologyDiagram: React.FC<TopologyDiagramProps> = (props) => {
  return (
    <ReactFlowProvider>
      <DiagramInner {...props} />
    </ReactFlowProvider>
  );
};
