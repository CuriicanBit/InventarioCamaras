import React, { useState, useEffect, useMemo } from 'react';
import { 
  Search, 
  Download, 
  Plus, 
  Edit3, 
  Trash2, 
  X, 
  Camera, 
  Server, 
  RefreshCw,
  Eye,
  Layers,
  Network,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Cpu,
  Cable,
  HardDrive,
  Wifi,
  Zap,
  Boxes,
  LayoutGrid,
  LayoutList,
  Filter,
  ChevronDown,
  ChevronUp,
  MapPin,
  Archive,
  ShieldCheck,
  CheckSquare,
  Square,
  MinusSquare,
  ExternalLink,
  Wrench,
  Tag,
  Info
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { cleanupDeviceConnectionsOnRetire, fetchAllRows, checkUniqueDeviceCodigo, LifecycleItemRef } from '../utils/dataIntegrity';
import { 
  Camara, 
  Equipo, 
  Rack, 
  Piso, 
  Edificio, 
  Campus, 
  Sede, 
  Proveedor, 
  PuntoRed, 
  EstadoCicloVida,
  formatSwitchPorts 
} from '../types/database';
import { calculateEquipmentOccupancy, EquipmentOccupancyInfo } from '../utils/occupancyAlerts';
import { DeleteConfirmModal, DeleteItemInfo } from './DeleteConfirmModal';

export interface UnifiedInventoryItem {
  id: string;
  sourceType: 'camara' | 'equipo' | 'punto_red';
  codigo: string;
  categoria: string;
  tipoLabel: string;
  tipoIconName: 'camara' | 'switch' | 'patch_panel' | 'nvr' | 'ups' | 'wifi' | 'punto_red' | 'otro';
  marca: string;
  modelo: string;
  numeroSerie: string;
  mac: string;
  ip: string;
  estadoCicloVida: EstadoCicloVida | string;
  ubicacionFisica: string;
  rackId?: string | null;
  rackCodigo: string;
  posicionU: string;
  conexion: string;
  fechaCompra: string;
  proveedorNombre: string;
  proveedorContacto: string;
  sedeNombre: string;
  edificioNombre: string;
  pisoNombre: string;
  ubicacionEspecifica: string;
  rawItem?: Camara | Equipo | PuntoRed;
}

interface InventoryListProps {
  onSelectCamera: (cam: Camara) => void;
  onSelectRack: (rackId: string) => void;
  onNavigateToRegistration: () => void;
  onNavigateToMaintenance: (target: any, type?: any) => void;
}

export const InventoryList: React.FC<InventoryListProps> = ({
  onSelectCamera,
  onSelectRack,
  onNavigateToRegistration,
  onNavigateToMaintenance,
}) => {
  // 1. Selector de Vista Persistente ('tabla' | 'tarjetas')
  const [viewMode, setViewMode] = useState<'tabla' | 'tarjetas'>('tabla');

  useEffect(() => {
    try {
      const savedMode = localStorage.getItem('nodoua_inventory_view_mode');
      if (savedMode === 'tabla' || savedMode === 'tarjetas') {
        setViewMode(savedMode);
      }
    } catch (e) {
      console.error('Error reading localStorage for viewMode:', e);
    }
  }, []);

  const handleToggleViewMode = (mode: 'tabla' | 'tarjetas') => {
    setViewMode(mode);
    try {
      localStorage.setItem('nodoua_inventory_view_mode', mode);
    } catch (e) {
      console.error('Error saving localStorage viewMode:', e);
    }
  };

  // Base state
  const [loading, setLoading] = useState(true);
  const [globalData, setGlobalData] = useState<any[]>([]);
  const [camaras, setCamaras] = useState<Camara[]>([]);
  const [equipos, setEquipos] = useState<Equipo[]>([]);
  const [puntosRed, setPuntosRed] = useState<PuntoRed[]>([]);
  const [switchPortsOccupancy, setSwitchPortsOccupancy] = useState<any[]>([]);
  const [racks, setRacks] = useState<Rack[]>([]);
  const [pisos, setPisos] = useState<Piso[]>([]);
  const [edificios, setEdificios] = useState<Edificio[]>([]);
  const [campusList, setCampusList] = useState<Campus[]>([]);
  const [sedes, setSedes] = useState<Sede[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);

  // Search and Collapsible Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [isFiltersExpanded, setIsFiltersExpanded] = useState(false);
  const [filterSede, setFilterSede] = useState('all');
  const [filterEdificio, setFilterEdificio] = useState('all');
  const [filterTipo, setFilterTipo] = useState('all');
  const [filterEstado, setFilterEstado] = useState('all');
  const [filterProveedor, setFilterProveedor] = useState('all');

  // Multi-selection state for Bulk Actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkActionLoading, setIsBulkActionLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Modals state
  const [selectedConnectedEquipo, setSelectedConnectedEquipo] = useState<Equipo | null>(null);
  const [selectedDetailItem, setSelectedDetailItem] = useState<UnifiedInventoryItem | null>(null);
  const [quickEditItem, setQuickEditItem] = useState<UnifiedInventoryItem | null>(null);
  const [quickEditForm, setQuickEditForm] = useState({
    codigo: '',
    marca: '',
    modelo: '',
    direccion_ip: '',
    direccion_mac: '',
    estado_ciclo_vida: 'instalado',
    ubicacion_especifica: ''
  });
  const [quickEditError, setQuickEditError] = useState<string | null>(null);
  const [isSavingQuickEdit, setIsSavingQuickEdit] = useState(false);

  // Deletion modals state
  const [itemToDelete, setItemToDelete] = useState<DeleteItemInfo | null>(null);
  const [bulkItemsToDelete, setBulkItemsToDelete] = useState<DeleteItemInfo[]>([]);

  // NVR uplinks cache
  const [nvrUplinks, setNvrUplinks] = useState<Record<string, any>>({});
  useEffect(() => {
    try {
      const saved = localStorage.getItem('cctv_nvr_uplinks');
      if (saved) setNvrUplinks(JSON.parse(saved));
    } catch (e) {
      console.error(e);
    }
  }, []);

  // Toast feedback auto-dismiss
  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = viewMode === 'tarjetas' ? 12 : 15;

  // 6. Consultas Dinámicas usando la vista `v_inventario_global`
  const loadInventory = async () => {
    try {
      setLoading(true);
      const [
        globalViewData,
        camData,
        eqData,
        puntosData,
        spData,
        { data: rData },
        { data: pData },
        { data: edData },
        { data: cData },
        { data: sData },
        { data: provData }
      ] = await Promise.all([
        fetchAllRows('v_inventario_global', '*', { orderBy: { col: 'codigo' } }).catch(err => {
          console.warn('Advertencia al consultar v_inventario_global:', err);
          return [];
        }),
        fetchAllRows('camaras', '*', { orderBy: { col: 'codigo' } }),
        fetchAllRows('equipos', '*', { orderBy: { col: 'codigo' } }),
        fetchAllRows('puntos_red', '*', { orderBy: { col: 'codigo' } }),
        fetchAllRows('v_puertos_switch_ocupacion', '*'),
        supabase.from('racks').select('*'),
        supabase.from('pisos').select('*'),
        supabase.from('edificios').select('*'),
        supabase.from('campus').select('*'),
        supabase.from('sedes').select('*'),
        supabase.from('proveedores').select('*'),
      ]);

      setGlobalData(globalViewData || []);
      setCamaras(camData || []);
      setEquipos(eqData || []);
      setPuntosRed(puntosData || []);
      setSwitchPortsOccupancy(spData || []);
      setRacks(rData || []);
      setPisos(pData || []);
      setEdificios(edData || []);
      setCampusList(cData || []);
      setSedes(sData || []);
      setProveedores(provData || []);
    } catch (err) {
      console.error('Error loading inventory list:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInventory();
  }, []);

  // Fast relation lookup maps
  const racksMap = useMemo(() => new Map(racks.map(r => [r.id, r])), [racks]);
  const pisosMap = useMemo(() => new Map(pisos.map(p => [p.id, p])), [pisos]);
  const edificiosMap = useMemo(() => new Map(edificios.map(e => [e.id, e])), [edificios]);
  const campusMap = useMemo(() => new Map(campusList.map(c => [c.id, c])), [campusList]);
  const sedesMap = useMemo(() => new Map(sedes.map(s => [s.id, s])), [sedes]);
  const provMap = useMemo(() => new Map(proveedores.map(p => [p.id, p])), [proveedores]);

  const camarasMap = useMemo(() => new Map(camaras.map(c => [c.id, c])), [camaras]);
  const equiposMap = useMemo(() => new Map(equipos.map(e => [e.id, e])), [equipos]);
  const puntosRedMap = useMemo(() => new Map(puntosRed.map(p => [p.id, p])), [puntosRed]);

  // Reactive occupancy mapping for switches / patch panels
  const equipmentOccupancyMap = useMemo(() => {
    const map: Record<string, EquipmentOccupancyInfo> = {};
    equipos.forEach(eq => {
      map[eq.id] = calculateEquipmentOccupancy(
        eq, 
        camaras, 
        nvrUplinks, 
        puntosRed, 
        switchPortsOccupancy
      );
    });
    return map;
  }, [equipos, camaras, nvrUplinks, puntosRed, switchPortsOccupancy]);

  // Transform v_inventario_global entries with full relationships into UnifiedInventoryItem[]
  const unifiedInventory: UnifiedInventoryItem[] = useMemo(() => {
    // If v_inventario_global is empty or errored, fallback gracefully
    if (!globalData || globalData.length === 0) {
      return [];
    }

    return globalData.map((gItem: any) => {
      const id = gItem.id;
      const origen = (gItem.origen || 'equipo') as 'camara' | 'equipo' | 'punto_red';
      const categoria = (gItem.categoria || '').toLowerCase();
      const codigo = gItem.codigo || 'S/C';

      let rawItem: Camara | Equipo | PuntoRed | undefined;
      let locStr = 'No asignada';
      let rackCodigo = '-';
      let posicionU = '-';
      let conexion = '-';
      let fechaCompra = '-';
      let proveedorNombre = '-';
      let proveedorContacto = '-';
      let sedeNombre = '-';
      let edificioNombre = '-';
      let pisoNombre = '-';
      let ubicacionEspecifica = gItem.ubicacion_especifica || '';
      let tipoLabel = 'Dispositivo';
      let tipoIconName: UnifiedInventoryItem['tipoIconName'] = 'otro';

      if (origen === 'camara') {
        const cam = camarasMap.get(id);
        rawItem = cam;
        const piso = cam?.piso_id ? pisosMap.get(cam.piso_id) : undefined;
        const edificio = piso?.edificio_id ? edificiosMap.get(piso.edificio_id) : undefined;
        const campus = edificio?.campus_id ? campusMap.get(edificio.campus_id) : undefined;
        const sede = campus?.sede_id ? sedesMap.get(campus.sede_id) : undefined;
        const rack = cam?.rack_id ? racksMap.get(cam.rack_id) : undefined;
        const prov = cam?.proveedor_compra_id ? provMap.get(cam.proveedor_compra_id) : undefined;

        sedeNombre = sede?.nombre || '';
        edificioNombre = edificio?.nombre || '';
        pisoNombre = piso?.nombre || '';
        ubicacionEspecifica = cam?.ubicacion_especifica || '';

        const locParts: string[] = [];
        if (sede) locParts.push(sede.nombre.replace('Sede ', ''));
        if (edificio) locParts.push(edificio.nombre.replace('Edificio ', 'Edif '));
        if (piso) locParts.push(piso.nombre.replace('Piso ', 'P'));
        if (cam?.ubicacion_especifica) locParts.push(cam.ubicacion_especifica);
        locStr = locParts.length > 0 ? locParts.join(' > ') : (cam?.ubicacion_especifica || 'Sin Ubicación');

        rackCodigo = rack ? rack.codigo : '-';
        conexion = cam?.puerto_patch ? `PP-01 (Pto ${String(cam.puerto_patch).padStart(2, '0')})` : 'Sin parchear';
        fechaCompra = cam?.fecha_compra || '-';
        proveedorNombre = prov?.nombre || '-';
        proveedorContacto = prov?.contacto || '-';

        const camType = (cam?.tipo_camara || cam?.tipo_dispositivo || 'domo').toLowerCase();
        tipoIconName = 'camara';
        if (camType.includes('bullet')) tipoLabel = 'Cámara Bullet';
        else if (camType.includes('ptz')) tipoLabel = 'Cámara PTZ';
        else if (camType.includes('fisheye')) tipoLabel = 'Cámara Fisheye';
        else if (camType.includes('multisensor')) tipoLabel = 'Cámara Multisensor';
        else tipoLabel = 'Cámara Domo';

      } else if (origen === 'equipo') {
        const eq = equiposMap.get(id);
        rawItem = eq;
        const rack = eq?.rack_id ? racksMap.get(eq.rack_id) : (gItem.rack_id ? racksMap.get(gItem.rack_id) : undefined);
        const piso = rack?.piso_id ? pisosMap.get(rack.piso_id) : undefined;
        const edificio = piso?.edificio_id ? edificiosMap.get(piso.edificio_id) : undefined;
        const campus = edificio?.campus_id ? campusMap.get(edificio.campus_id) : undefined;
        const sede = campus?.sede_id ? sedesMap.get(campus.sede_id) : undefined;
        const prov = eq?.proveedor_compra_id ? provMap.get(eq.proveedor_compra_id) : undefined;
        const occ = equipmentOccupancyMap[id];

        sedeNombre = sede?.nombre || '';
        edificioNombre = edificio?.nombre || '';
        pisoNombre = piso?.nombre || '';
        ubicacionEspecifica = (eq as any)?.ubicacion_especifica || rack?.ubicacion_especifica || '';

        const locParts: string[] = [];
        if (sede) locParts.push(sede.nombre.replace('Sede ', ''));
        if (edificio) locParts.push(edificio.nombre.replace('Edificio ', 'Edif '));
        if (piso) locParts.push(piso.nombre.replace('Piso ', 'P'));
        if (rack) locParts.push(rack.codigo);
        locStr = locParts.length > 0 ? locParts.join(' > ') : (ubicacionEspecifica || 'Rack sin asignar');

        const uStart = eq?.posicion_u_inicio;
        const uStr = uStart && uStart > 0 ? `U${uStart}` : eq?.rack_id ? 'Piso Shaft' : '-';
        posicionU = uStr;
        rackCodigo = rack ? `${rack.codigo} (${uStr})` : '-';
        fechaCompra = eq?.fecha_compra || '-';
        proveedorNombre = prov?.nombre || '-';
        proveedorContacto = prov?.contacto || '-';

        if (categoria === 'switch' || eq?.tipo === 'switch') {
          tipoIconName = 'switch';
          const portCountStr = formatSwitchPorts(eq?.puertos_totales, eq?.puertos_sfp_totales);
          tipoLabel = `Switch ${portCountStr}`;
          if (eq?.puertos_totales === 0) {
            conexion = 'No aplica';
          } else {
            conexion = occ && occ.totalCapacity > 0 && !occ.noAplica
              ? `${occ.occupiedCount}/${occ.totalCapacity} puertos (${occ.percentage}%)` 
              : portCountStr;
          }
        } else if (categoria === 'patch_panel' || eq?.tipo === 'patch_panel') {
          tipoIconName = 'patch_panel';
          tipoLabel = `Patch Panel ${eq?.puertos_totales || 24}P`;
          conexion = occ && occ.totalCapacity > 0 
            ? `${occ.occupiedCount}/${occ.totalCapacity} puertos (${occ.percentage}%)` 
            : `${eq?.puertos_totales || 24} Puertos`;
        } else if (categoria === 'nvr' || eq?.tipo === 'nvr') {
          tipoIconName = 'nvr';
          tipoLabel = 'Grabador NVR';
          conexion = occ && occ.totalCapacity > 0 
            ? `${occ.occupiedCount}/${occ.totalCapacity} canales (${occ.percentage}%)` 
            : (eq?.canales_totales ? `${eq.canales_totales} Canales` : 'NVR');
        } else if (categoria === 'ups' || eq?.tipo === 'ups') {
          tipoIconName = 'ups';
          tipoLabel = 'Sistema UPS';
          conexion = eq?.capacidad_va ? `${eq.capacidad_va} VA` : 'Respaldo Eléctrico';
        } else if (categoria === 'mufa' || eq?.tipo === 'mufa') {
          tipoIconName = 'otro';
          tipoLabel = 'Mufa Óptica';
          conexion = 'Fibra Óptica';
        } else if (categoria === 'organizador' || eq?.tipo === 'organizador') {
          tipoIconName = 'otro';
          tipoLabel = 'Organizador de Cables';
          conexion = 'Pasivo';
        } else {
          tipoIconName = 'otro';
          tipoLabel = eq?.tipo ? eq.tipo.toUpperCase() : 'Equipo Activo';
        }

      } else if (origen === 'punto_red') {
        const pr = puntosRedMap.get(id);
        rawItem = pr;
        const piso = pr?.piso_id ? pisosMap.get(pr.piso_id) : undefined;
        const edificio = piso?.edificio_id ? edificiosMap.get(piso.edificio_id) : undefined;
        const campus = edificio?.campus_id ? campusMap.get(edificio.campus_id) : undefined;
        const sede = campus?.sede_id ? sedesMap.get(campus.sede_id) : undefined;

        sedeNombre = sede?.nombre || '';
        edificioNombre = edificio?.nombre || '';
        pisoNombre = piso?.nombre || '';
        ubicacionEspecifica = pr?.ubicacion_especifica || '';

        const locParts: string[] = [];
        if (sede) locParts.push(sede.nombre.replace('Sede ', ''));
        if (edificio) locParts.push(edificio.nombre.replace('Edificio ', 'Edif '));
        if (piso) locParts.push(piso.nombre.replace('Piso ', 'P'));
        if (pr?.ubicacion_especifica) locParts.push(pr.ubicacion_especifica);
        locStr = locParts.length > 0 ? locParts.join(' > ') : (pr?.ubicacion_especifica || 'Punto de Red');

        if (categoria === 'wifi_ap' || categoria.includes('wifi')) {
          tipoIconName = 'wifi';
          tipoLabel = 'Access Point WiFi';
        } else {
          tipoIconName = 'punto_red';
          tipoLabel = categoria.replace('_', ' ').toUpperCase() || 'Punto de Red';
        }

        conexion = pr?.patch_panel_id ? `PP (Pto ${pr.puerto_patch || '-'})` : 'Punto Físico';
      }

      return {
        id,
        sourceType: origen,
        codigo,
        categoria,
        tipoLabel,
        tipoIconName,
        marca: gItem.marca || '-',
        modelo: gItem.modelo || '-',
        numeroSerie: (rawItem as any)?.numero_serie || '-',
        mac: gItem.direccion_mac || '-',
        ip: gItem.direccion_ip || '-',
        estadoCicloVida: gItem.estado_ciclo_vida || 'instalado',
        ubicacionFisica: locStr,
        rackId: gItem.rack_id || (rawItem as any)?.rack_id || null,
        rackCodigo,
        posicionU,
        conexion,
        fechaCompra,
        proveedorNombre,
        proveedorContacto,
        sedeNombre,
        edificioNombre,
        pisoNombre,
        ubicacionEspecifica,
        rawItem,
      };
    });
  }, [globalData, camarasMap, equiposMap, puntosRedMap, racksMap, pisosMap, edificiosMap, campusMap, sedesMap, provMap, equipmentOccupancyMap]);

  // Apply search query and filters
  const filteredInventory = useMemo(() => {
    return unifiedInventory.filter(item => {
      // Query search (Código, Marca, Modelo, Serie, IP, MAC, Ubicación)
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesQ = 
          item.codigo.toLowerCase().includes(q) ||
          item.marca.toLowerCase().includes(q) ||
          item.modelo.toLowerCase().includes(q) ||
          item.numeroSerie.toLowerCase().includes(q) ||
          item.ip.toLowerCase().includes(q) ||
          item.mac.toLowerCase().includes(q) ||
          item.tipoLabel.toLowerCase().includes(q) ||
          item.ubicacionFisica.toLowerCase().includes(q) ||
          item.rackCodigo.toLowerCase().includes(q);
        if (!matchesQ) return false;
      }

      // Sede filter
      if (filterSede !== 'all') {
        if (!item.sedeNombre.toLowerCase().includes(filterSede.toLowerCase())) return false;
      }

      // Edificio filter
      if (filterEdificio !== 'all') {
        if (!item.edificioNombre.toLowerCase().includes(filterEdificio.toLowerCase())) return false;
      }

      // Tipo Hardware filter
      if (filterTipo !== 'all') {
        if (filterTipo === 'camara' && item.sourceType !== 'camara') return false;
        if (filterTipo === 'switch' && item.categoria !== 'switch') return false;
        if (filterTipo === 'patch_panel' && item.categoria !== 'patch_panel') return false;
        if (filterTipo === 'wifi' && !item.categoria.includes('wifi') && item.tipoIconName !== 'wifi') return false;
        if (filterTipo === 'nvr' && item.categoria !== 'nvr') return false;
        if (filterTipo === 'ups' && item.categoria !== 'ups') return false;
        if (filterTipo === 'punto_red' && item.sourceType !== 'punto_red') return false;
      }

      // Estado filter
      if (filterEstado !== 'all') {
        if (item.estadoCicloVida !== filterEstado) return false;
      }

      // Proveedor filter
      if (filterProveedor !== 'all') {
        if (!item.proveedorNombre.toLowerCase().includes(filterProveedor.toLowerCase())) return false;
      }

      return true;
    });
  }, [unifiedInventory, searchQuery, filterSede, filterEdificio, filterTipo, filterEstado, filterProveedor]);

  // Pagination calculation
  const totalPages = Math.ceil(filteredInventory.length / pageSize) || 1;
  const paginatedItems = useMemo(() => {
    return filteredInventory.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  }, [filteredInventory, currentPage, pageSize]);

  // Reset filters
  const resetFilters = () => {
    setSearchQuery('');
    setFilterSede('all');
    setFilterEdificio('all');
    setFilterTipo('all');
    setFilterEstado('all');
    setFilterProveedor('all');
    setCurrentPage(1);
  };

  const hasActiveFilters = Boolean(
    searchQuery || 
    filterSede !== 'all' || 
    filterEdificio !== 'all' || 
    filterTipo !== 'all' || 
    filterEstado !== 'all' || 
    filterProveedor !== 'all'
  );

  const activeFiltersCount = [
    filterSede !== 'all',
    filterEdificio !== 'all',
    filterTipo !== 'all',
    filterEstado !== 'all',
    filterProveedor !== 'all',
  ].filter(Boolean).length;

  // Selection helpers
  const handleSelectAllCurrentPage = () => {
    const pageIds = paginatedItems.map(i => i.id);
    const allSelected = pageIds.every(id => selectedIds.includes(id));
    if (allSelected) {
      // Unselect page items
      setSelectedIds(prev => prev.filter(id => !pageIds.includes(id)));
    } else {
      // Add all page items
      const newIds = Array.from(new Set([...selectedIds, ...pageIds]));
      setSelectedIds(newIds);
    }
  };

  const handleToggleSelectItem = (id: string) => {
    setSelectedIds(prev => 
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const isAllCurrentPageSelected = paginatedItems.length > 0 && paginatedItems.every(i => selectedIds.includes(i.id));
  const isSomeCurrentPageSelected = paginatedItems.some(i => selectedIds.includes(i.id)) && !isAllCurrentPageSelected;

  // Export utility
  const exportItemsToCSV = (items: UnifiedInventoryItem[], filename: string) => {
    const headers = [
      'Codigo', 
      'Origen', 
      'Tipo / Categoria', 
      'Marca', 
      'Modelo', 
      'Numero Serie', 
      'Direccion IP', 
      'Direccion MAC', 
      'Estado Ciclo Vida', 
      'Ubicacion Fisica', 
      'Rack Asignado', 
      'Conexion', 
      'Fecha Compra', 
      'Proveedor'
    ];
    const rows = items.map(item => [
      `"${item.codigo}"`,
      `"${item.sourceType}"`,
      `"${item.tipoLabel}"`,
      `"${item.marca}"`,
      `"${item.modelo}"`,
      `"${item.numeroSerie}"`,
      `"${item.ip}"`,
      `"${item.mac}"`,
      `"${item.estadoCicloVida}"`,
      `"${item.ubicacionFisica}"`,
      `"${item.rackCodigo}"`,
      `"${item.conexion}"`,
      `"${item.fechaCompra}"`,
      `"${item.proveedorNombre}"`,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // 4. Bulk Actions Handlers
  const handleExportSelectedCSV = () => {
    const selected = unifiedInventory.filter(i => selectedIds.includes(i.id));
    exportItemsToCSV(selected, `inventario_seleccionados_${selected.length}.csv`);
  };

  const handleBulkMoveToBodega = async () => {
    if (selectedIds.length === 0) return;
    try {
      setIsBulkActionLoading(true);
      const selected = unifiedInventory.filter(i => selectedIds.includes(i.id));
      const camIds = selected.filter(i => i.sourceType === 'camara').map(i => i.id);
      const eqIds = selected.filter(i => i.sourceType === 'equipo').map(i => i.id);
      const prIds = selected.filter(i => i.sourceType === 'punto_red').map(i => i.id);

      const promises = [];
      if (camIds.length > 0) {
        promises.push(supabase.from('camaras').update({
          estado_ciclo_vida: 'en_bodega',
          rack_id: null,
          patch_panel_id: null,
          puerto_patch: null,
          switch_id: null,
          puerto_switch: null,
          nvr_id: null,
          canal_nvr: null,
        }).in('id', camIds));
      }
      if (eqIds.length > 0) {
        promises.push(supabase.from('equipos').update({
          estado_ciclo_vida: 'en_bodega',
          rack_id: null,
          posicion_u_inicio: null,
          posicion_u_fin: null,
        }).in('id', eqIds));
      }
      if (prIds.length > 0) {
        promises.push(supabase.from('puntos_red').update({
          estado_ciclo_vida: 'en_bodega',
          rack_id: null,
          patch_panel_id: null,
          puerto_patch: null,
          switch_id: null,
          puerto_switch_id: null,
        }).in('id', prIds));
      }

      await Promise.all(promises);
      const refs: LifecycleItemRef[] = selected.map(i => ({
        id: i.id,
        itemType: i.sourceType,
      }));
      await cleanupDeviceConnectionsOnRetire(refs);
      setSelectedIds([]);
      await loadInventory();
      setToastMessage(`${selected.length} dispositivo(s) movido(s) a Bodega correctamente`);
    } catch (err: any) {
      console.error('Error al mover a bodega:', err);
      alert('Error al mover a bodega: ' + (err.message || err));
    } finally {
      setIsBulkActionLoading(false);
    }
  };

  const handleTriggerBulkDelete = () => {
    const itemsToDelete: DeleteItemInfo[] = unifiedInventory
      .filter(i => selectedIds.includes(i.id))
      .map(i => ({
        id: i.id,
        itemCode: i.codigo,
        itemType: i.sourceType
      }));

    if (itemsToDelete.length > 0) {
      setBulkItemsToDelete(itemsToDelete);
    }
  };

  // Quick edit modal handler
  const handleOpenQuickEdit = (item: UnifiedInventoryItem) => {
    setQuickEditItem(item);
    setQuickEditError(null);
    setQuickEditForm({
      codigo: item.codigo !== 'S/C' ? item.codigo : '',
      marca: item.marca !== '-' ? item.marca : '',
      modelo: item.modelo !== '-' ? item.modelo : '',
      direccion_ip: item.ip !== '-' ? item.ip : '',
      direccion_mac: item.mac !== '-' ? item.mac : '',
      estado_ciclo_vida: item.estadoCicloVida || 'instalado',
      ubicacion_especifica: item.ubicacionEspecifica || ''
    });
  };

  const handleSaveQuickEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickEditItem) return;

    const cleanCodigo = quickEditForm.codigo.trim();
    if (!cleanCodigo) {
      setQuickEditError('El código identificador es obligatorio.');
      return;
    }

    try {
      setIsSavingQuickEdit(true);
      setQuickEditError(null);
      const table = quickEditItem.sourceType === 'camara' 
        ? 'camaras' 
        : quickEditItem.sourceType === 'punto_red'
        ? 'puntos_red'
        : 'equipos';

      const { isUnique } = await checkUniqueDeviceCodigo(table, cleanCodigo, quickEditItem.id);
      if (!isUnique) {
        setQuickEditError(`El código "${cleanCodigo}" ya existe en otro registro. Ingresa un código único.`);
        setIsSavingQuickEdit(false);
        return;
      }

      const updatePayload: Record<string, any> = {
        codigo: cleanCodigo,
        estado_ciclo_vida: quickEditForm.estado_ciclo_vida,
      };

      if (table === 'equipos') {
        updatePayload.marca = quickEditForm.marca.trim() || null;
        updatePayload.modelo = quickEditForm.modelo.trim() || null;
        updatePayload.ip_gestion = quickEditForm.direccion_ip.trim() || null;
      } else {
        updatePayload.direccion_ip = quickEditForm.direccion_ip.trim() || null;
        updatePayload.direccion_mac = quickEditForm.direccion_mac.trim() || null;
        updatePayload.ubicacion_especifica = quickEditForm.ubicacion_especifica.trim() || null;
        if (table === 'camaras') {
          updatePayload.marca = quickEditForm.marca.trim() || null;
          updatePayload.modelo = quickEditForm.modelo.trim() || null;
        }
      }

      const { error } = await supabase
        .from(table)
        .update(updatePayload)
        .eq('id', quickEditItem.id);

      if (error) throw error;

      setQuickEditItem(null);
      await loadInventory();
      setToastMessage(`Dispositivo ${cleanCodigo} actualizado correctamente`);
    } catch (err: any) {
      console.error('Error al guardar edición rápida:', err);
      const errMsg = err?.message || '';
      if (err?.code === '23505' || errMsg.toLowerCase().includes('duplicate key') || errMsg.toLowerCase().includes('unique')) {
        setQuickEditError(`El código "${cleanCodigo}" ya está asignado a otro dispositivo.`);
      } else {
        setQuickEditError('Error al actualizar: ' + (errMsg || 'Verifique los datos'));
      }
    } finally {
      setIsSavingQuickEdit(false);
    }
  };

  // Helper for Device Type Icon rendering
  const renderDeviceIcon = (iconName: UnifiedInventoryItem['tipoIconName'], className: string = 'w-4 h-4') => {
    switch (iconName) {
      case 'camara':
        return <Camera className={className} />;
      case 'switch':
        return <Cpu className={className} />;
      case 'patch_panel':
        return <Cable className={className} />;
      case 'nvr':
        return <HardDrive className={className} />;
      case 'ups':
        return <Zap className={className} />;
      case 'wifi':
        return <Wifi className={className} />;
      case 'punto_red':
        return <Network className={className} />;
      default:
        return <Server className={className} />;
    }
  };

  // Helper for Status Badge styling
  const renderStatusBadge = (estado: string) => {
    const norm = (estado || 'instalado').toLowerCase();
    if (norm === 'instalado') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          <span>Instalado</span>
        </span>
      );
    } else if (norm === 'en_bodega') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
          <Archive className="w-2.5 h-2.5 text-sky-600" />
          <span>En Bodega</span>
        </span>
      );
    } else if (norm === 'retirado_pendiente_bodega') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
          <AlertCircle className="w-2.5 h-2.5 text-amber-600" />
          <span>Por Bodega</span>
        </span>
      );
    } else if (norm === 'dado_de_baja') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
          <span>De Baja</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
        {estado}
      </span>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-lg shadow-xl border border-slate-700 flex items-center gap-2 text-xs font-mono animate-in fade-in slide-in-from-top-3">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
          <button onClick={() => setToastMessage(null)} className="ml-2 text-slate-400 hover:text-white">✕</button>
        </div>
      )}

      {/* Top Banner Info */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono border-b border-slate-200 pb-2 text-slate-500">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
          <span>INVENTARIO GLOBAL DE INFRAESTRUCTURA • AUDITORÍA FÍSICA</span>
        </div>
        <div className="flex items-center gap-3">
          <span>{filteredInventory.length} dispositivos mostrados</span>
          <span className="text-slate-300">|</span>
          <span>{selectedIds.length} seleccionados</span>
        </div>
      </div>

      {/* Main Header & View Controls Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-50 border border-blue-200 rounded-lg text-blue-600">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold font-mono text-slate-900 tracking-tight">
                  Inventario Físico de Equipamiento
                </h1>
                <span className="text-xs font-mono bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-0.5 rounded font-bold">
                  {unifiedInventory.length} Global
                </span>
              </div>
              <p className="text-xs text-slate-500 font-sans mt-0.5">
                Gestión unificada de switches PoE, patch panels, APs WiFi, cámaras CCTV, NVRs y sistemas de respaldo.
              </p>
            </div>
          </div>
        </div>

        {/* View Switcher & Action Buttons */}
        <div className="flex items-center flex-wrap gap-2.5">
          {/* 1. Selector de Vista Persistente */}
          <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => handleToggleViewMode('tabla')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                viewMode === 'tabla'
                  ? 'bg-white text-blue-700 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Cambiar a Vista Tabla"
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span>Vista Tabla</span>
            </button>
            <button
              type="button"
              onClick={() => handleToggleViewMode('tarjetas')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                viewMode === 'tarjetas'
                  ? 'bg-white text-blue-700 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Cambiar a Vista Tarjetas"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Vista Tarjetas</span>
            </button>
          </div>

          {/* Export full filtered CSV */}
          <button
            type="button"
            onClick={() => exportItemsToCSV(filteredInventory, 'inventario_cctv_infraestructura.csv')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-slate-700 transition-colors shadow-2xs cursor-pointer"
            title="Exportar todos los dispositivos filtrados"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            <span className="hidden sm:inline">Exportar CSV</span>
          </button>

          {/* Register new device button */}
          <button
            type="button"
            onClick={onNavigateToRegistration}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ Registrar Dispositivo</span>
          </button>
        </div>
      </div>

      {/* 5. Filtros Colapsables & Barra de Búsqueda Rápida */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs space-y-3 font-mono text-xs">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          {/* Main Search Input */}
          <div className="relative w-full sm:flex-1">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Buscar por código, marca, modelo, IP, MAC, rack o ubicación..."
              className="w-full pl-9 pr-8 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 text-xs font-mono placeholder:text-slate-400"
            />
            {searchQuery && (
              <button 
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Toggle Collapsible Filters Button */}
          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={() => setIsFiltersExpanded(!isFiltersExpanded)}
              className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                isFiltersExpanded || activeFiltersCount > 0
                  ? 'bg-blue-50 border-blue-200 text-blue-700 font-bold'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Filter className="w-3.5 h-3.5 text-blue-600" />
              <span>Filtros Avanzados</span>
              {activeFiltersCount > 0 && (
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] flex items-center justify-center font-bold">
                  {activeFiltersCount}
                </span>
              )}
              {isFiltersExpanded ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Filters Container */}
        {isFiltersExpanded && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 animate-in fade-in slide-in-from-top-2 duration-150">
            {/* Sede Dropdown */}
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1 font-bold">Sede Campus</label>
              <select
                value={filterSede}
                onChange={(e) => {
                  setFilterSede(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs bg-white focus:border-blue-600"
              >
                <option value="all">Todas las Sedes</option>
                {sedes.map(s => (
                  <option key={s.id} value={s.nombre}>{s.nombre}</option>
                ))}
              </select>
            </div>

            {/* Edificio Dropdown */}
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1 font-bold">Edificio / Pabellón</label>
              <select
                value={filterEdificio}
                onChange={(e) => {
                  setFilterEdificio(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs bg-white focus:border-blue-600"
              >
                <option value="all">Todos los Edificios</option>
                {edificios.map(e => (
                  <option key={e.id} value={e.nombre}>{e.nombre}</option>
                ))}
              </select>
            </div>

            {/* Tipo Hardware Dropdown */}
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1 font-bold">Tipo Hardware</label>
              <select
                value={filterTipo}
                onChange={(e) => {
                  setFilterTipo(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs bg-white focus:border-blue-600 font-medium"
              >
                <option value="all">Todos los Tipos</option>
                <option value="camara">Cámaras CCTV</option>
                <option value="switch">Switches PoE</option>
                <option value="patch_panel">Patch Panels</option>
                <option value="wifi">Puntos de Acceso WiFi (AP)</option>
                <option value="punto_red">Otros Puntos de Red</option>
                <option value="nvr">Grabadores NVR</option>
                <option value="ups">Sistemas UPS</option>
              </select>
            </div>

            {/* Estado Ciclo de Vida Dropdown */}
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1 font-bold">Estado</label>
              <select
                value={filterEstado}
                onChange={(e) => {
                  setFilterEstado(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs bg-white focus:border-blue-600"
              >
                <option value="all">Todos los Estados</option>
                <option value="instalado">Instalado</option>
                <option value="en_bodega">En Bodega</option>
                <option value="retirado_pendiente_bodega">Retirado / Por Ingresar</option>
                <option value="dado_de_baja">Dado de Baja</option>
              </select>
            </div>

            {/* Proveedor Dropdown */}
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1 font-bold">Proveedor</label>
              <select
                value={filterProveedor}
                onChange={(e) => {
                  setFilterProveedor(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-xs bg-white focus:border-blue-600 truncate"
              >
                <option value="all">Todos los Proveedores</option>
                {proveedores.map(p => (
                  <option key={p.id} value={p.nombre}>{p.nombre}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Applied filters tags & reset */}
        {hasActiveFilters && (
          <div className="flex items-center gap-2 pt-2 border-t border-slate-100 flex-wrap text-[11px]">
            <span className="text-slate-500 font-bold">Filtros Activos:</span>
            {searchQuery && (
              <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded border border-blue-200 flex items-center gap-1 font-medium">
                Búsqueda: {searchQuery}
                <button onClick={() => setSearchQuery('')}><X className="w-3 h-3" /></button>
              </span>
            )}
            {filterSede !== 'all' && (
              <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200 flex items-center gap-1 font-medium">
                Sede: {filterSede}
                <button onClick={() => setFilterSede('all')}><X className="w-3 h-3" /></button>
              </span>
            )}
            {filterEdificio !== 'all' && (
              <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200 flex items-center gap-1 font-medium">
                Edificio: {filterEdificio}
                <button onClick={() => setFilterEdificio('all')}><X className="w-3 h-3" /></button>
              </span>
            )}
            {filterTipo !== 'all' && (
              <span className="bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded border border-indigo-200 flex items-center gap-1 font-medium">
                Tipo: {filterTipo.toUpperCase()}
                <button onClick={() => setFilterTipo('all')}><X className="w-3 h-3" /></button>
              </span>
            )}
            {filterEstado !== 'all' && (
              <span className="bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded border border-emerald-200 flex items-center gap-1 font-medium">
                Estado: {filterEstado}
                <button onClick={() => setFilterEstado('all')}><X className="w-3 h-3" /></button>
              </span>
            )}
            {filterProveedor !== 'all' && (
              <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200 flex items-center gap-1 font-medium">
                Proveedor: {filterProveedor}
                <button onClick={() => setFilterProveedor('all')}><X className="w-3 h-3" /></button>
              </span>
            )}
            <button
              onClick={resetFilters}
              className="text-blue-600 hover:text-blue-800 underline ml-2 font-bold cursor-pointer"
            >
              Restablecer filtros
            </button>
          </div>
        )}
      </div>

      {/* Main Content: 2. Vista Tabla Mejorada OR 3. Vista Tarjetas */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-16 text-center text-slate-400 font-mono">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-3 text-blue-600" />
          <p className="text-sm font-semibold text-slate-700">Cargando inventario general desde Supabase...</p>
          <p className="text-xs text-slate-400 font-sans mt-1">Consultando vista global y relaciones de infraestructura</p>
        </div>
      ) : unifiedInventory.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-16 text-center text-slate-500 font-mono">
          <Layers className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="font-bold text-slate-800 text-base">No hay dispositivos registrados en el inventario</p>
          <p className="text-slate-400 text-xs mt-1 max-w-md mx-auto font-sans">
            Comienza registrando equipos de red en racks o dispositivos en terreno.
          </p>
          <button
            onClick={onNavigateToRegistration}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Registrar Primer Dispositivo</span>
          </button>
        </div>
      ) : paginatedItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-400 font-mono">
          <Search className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-700">No se encontraron dispositivos con los filtros seleccionados</p>
          <button
            onClick={resetFilters}
            className="mt-3 text-xs text-blue-600 hover:underline font-bold"
          >
            Limpiar todos los filtros
          </button>
        </div>
      ) : viewMode === 'tabla' ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="w-full">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-slate-50/90 border-b border-slate-200 text-slate-500 text-[10px] uppercase font-bold tracking-wider">
                <tr>
                  <th className="py-3 px-3.5 w-10 text-center">
                    <button
                      type="button"
                      onClick={handleSelectAllCurrentPage}
                      className="text-slate-400 hover:text-blue-600 transition-colors"
                      title={isAllCurrentPageSelected ? 'Deseleccionar página' : 'Seleccionar página'}
                    >
                      {isAllCurrentPageSelected ? (
                        <CheckSquare className="w-4 h-4 text-blue-600" />
                      ) : isSomeCurrentPageSelected ? (
                        <MinusSquare className="w-4 h-4 text-blue-600" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400" />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-3 w-40">Código</th>
                  <th className="py-3 px-3 w-36">Tipo</th>
                  <th className="py-3 px-3">Marca / Modelo</th>
                  <th className="py-3 px-3">Ubicación</th>
                  <th className="py-3 px-3 w-28">Estado</th>
                  <th className="py-3 px-3 w-32 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedItems.map((item) => {
                  const isSelected = selectedIds.includes(item.id);
                  return (
                    <tr 
                      key={`${item.sourceType}-${item.id}`}
                      className={`transition-colors ${
                        isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-2.5 px-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleSelectItem(item.id)}
                          className="text-slate-400 hover:text-blue-600 transition-colors"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-300 hover:text-slate-500" />
                          )}
                        </button>
                      </td>

                      {/* Código */}
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        <div className="flex items-center gap-2">
                          <span className="p-1 rounded bg-slate-100 text-slate-600 border border-slate-200">
                            {renderDeviceIcon(item.tipoIconName, 'w-3.5 h-3.5')}
                          </span>
                          <span 
                            onClick={() => setSelectedDetailItem(item)}
                            className="text-blue-700 hover:underline cursor-pointer font-bold tracking-tight truncate max-w-[130px]"
                            title={item.codigo}
                          >
                            {item.codigo}
                          </span>
                        </div>
                      </td>

                      {/* Tipo */}
                      <td className="py-2.5 px-3">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 truncate inline-block max-w-[130px]" title={item.tipoLabel}>
                          {item.tipoLabel}
                        </span>
                      </td>

                      {/* Marca / Modelo (Secondary data like IP presented compactly without extra wide columns) */}
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 truncate max-w-[200px]" title={`${item.marca} ${item.modelo}`}>
                          {item.marca} {item.modelo}
                        </div>
                        {item.ip !== '-' ? (
                          <span className="text-[10px] text-slate-400 font-mono block">IP: {item.ip}</span>
                        ) : item.mac !== '-' ? (
                          <span className="text-[10px] text-slate-400 font-mono block">MAC: {item.mac}</span>
                        ) : null}
                      </td>

                      {/* Ubicación (Hierarchical or specific with tooltip) */}
                      <td className="py-2.5 px-3 text-slate-600 text-[11px]">
                        <div className="truncate max-w-[240px]" title={item.ubicacionFisica}>
                          {item.ubicacionFisica}
                        </div>
                        {item.rackCodigo !== '-' && (
                          <span className="text-[10px] text-indigo-700 font-semibold block">
                            Rack {item.rackCodigo}
                          </span>
                        )}
                      </td>

                      {/* Estado */}
                      <td className="py-2.5 px-3">
                        {renderStatusBadge(item.estadoCicloVida)}
                      </td>

                      {/* Acciones: Editar, Eliminar y Ver Detalle con íconos */}
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {/* Ver Detalle */}
                          <button
                            type="button"
                            onClick={() => setSelectedDetailItem(item)}
                            className="p-1 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                            title="Ver Detalle Completo"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {/* Editar */}
                          <button
                            type="button"
                            onClick={() => handleOpenQuickEdit(item)}
                            className="p-1 text-slate-500 hover:text-amber-600 hover:bg-amber-50 rounded transition-colors cursor-pointer"
                            title="Editar Dispositivo"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {/* Eliminar */}
                          <button
                            type="button"
                            onClick={() => setItemToDelete({
                              id: item.id,
                              itemCode: item.codigo,
                              itemType: item.sourceType
                            })}
                            className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            title="Eliminar Registro"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs font-mono text-slate-600">
            <div>
              Mostrando <span className="font-bold text-slate-900">{Math.min(filteredInventory.length, (currentPage - 1) * pageSize + 1)}</span> - <span className="font-bold text-slate-900">{Math.min(filteredInventory.length, currentPage * pageSize)}</span> de <span className="font-bold text-slate-900">{filteredInventory.length}</span> dispositivos
            </div>

            <div className="flex items-center gap-1">
              <button
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                className="px-2.5 py-1 border border-slate-300 rounded bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 cursor-pointer"
              >
                Anterior
              </button>

              {Array.from({ length: totalPages }, (_, i) => i + 1).slice(0, 7).map(p => (
                <button
                  key={p}
                  onClick={() => setCurrentPage(p)}
                  className={`w-7 h-7 rounded text-xs font-semibold cursor-pointer ${
                    currentPage === p
                      ? 'bg-blue-600 text-white'
                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {p}
                </button>
              ))}

              <button
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                className="px-2.5 py-1 border border-slate-300 rounded bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 cursor-pointer"
              >
                Siguiente
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {paginatedItems.map((item) => {
              const isSelected = selectedIds.includes(item.id);
              const occ = item.sourceType === 'equipo' ? equipmentOccupancyMap[item.id] : undefined;

              return (
                <div 
                  key={`card-${item.sourceType}-${item.id}`}
                  className={`bg-white border rounded-xl p-4 shadow-2xs hover:shadow-md transition-all flex flex-col justify-between ${
                    isSelected ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/20' : 'border-slate-200'
                  }`}
                >
                  {/* Card Header: Checkbox + Icon + Code + Status */}
                  <div>
                    <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleToggleSelectItem(item.id)}
                          className="text-slate-400 hover:text-blue-600 transition-colors shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-300 hover:text-slate-500" />
                          )}
                        </button>
                        <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
                          {renderDeviceIcon(item.tipoIconName, 'w-4 h-4')}
                        </div>
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setSelectedDetailItem(item)}
                            className="font-mono font-bold text-slate-900 hover:text-blue-600 text-sm truncate block text-left"
                            title={item.codigo}
                          >
                            {item.codigo}
                          </button>
                          <span className="text-[10px] text-slate-500 font-mono block truncate">
                            {item.tipoLabel}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {renderStatusBadge(item.estadoCicloVida)}
                      </div>
                    </div>

                    {/* Card Body: Brand, Model, Location, Tech Specs */}
                    <div className="py-3 space-y-2 text-xs font-mono">
                      <div>
                        <span className="text-slate-900 font-bold block truncate" title={`${item.marca} ${item.modelo}`}>
                          {item.marca} {item.modelo}
                        </span>
                        {item.numeroSerie !== '-' && (
                          <span className="text-[10px] text-slate-400 block truncate">
                            S/N: {item.numeroSerie}
                          </span>
                        )}
                      </div>

                      {/* Location with Pin Icon */}
                      <div className="flex items-start gap-1.5 text-slate-600 text-[11px]">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span className="truncate" title={item.ubicacionFisica}>
                          {item.ubicacionFisica}
                        </span>
                      </div>

                      {/* Rack / Port / Technical Information */}
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5 text-[10px]">
                        {item.ip !== '-' && (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                            IP: {item.ip}
                          </span>
                        )}
                        {item.rackCodigo !== '-' && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
                            {item.rackCodigo}
                          </span>
                        )}
                        {occ && occ.totalCapacity > 0 && !occ.noAplica && (
                          <span className={`px-2 py-0.5 rounded font-bold border ${
                            occ.status === 'critico' 
                              ? 'bg-rose-50 text-rose-700 border-rose-200' 
                              : occ.status === 'alerta' 
                              ? 'bg-amber-50 text-amber-700 border-amber-200' 
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}>
                            {occ.occupiedCount}/{occ.totalCapacity} ptos ({occ.percentage}%)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer: Action Buttons (Ver Detalle, Editar, Eliminar) */}
                  <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedDetailItem(item)}
                      className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-600 text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-blue-600" />
                      <span>Detalle</span>
                    </button>

                    <div className="flex items-center gap-1">
                      {/* Connected equipment shortcut for switches/patches */}
                      {(item.categoria === 'switch' || item.categoria === 'patch_panel' || item.categoria === 'nvr') && (
                        <button
                          type="button"
                          onClick={() => setSelectedConnectedEquipo(item.rawItem as Equipo)}
                          className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                          title="Ver Dispositivos Conectados"
                        >
                          <Network className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* Editar */}
                      <button
                        type="button"
                        onClick={() => handleOpenQuickEdit(item)}
                        className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-amber-50 rounded transition-colors cursor-pointer"
                        title="Editar"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      {/* Eliminar */}
                      <button
                        type="button"
                        onClick={() => setItemToDelete({
                          id: item.id,
                          itemCode: item.codigo,
                          itemType: item.sourceType
                        })}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                        title="Eliminar Definitivamente"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination for Card Grid */}
          <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col sm:flex-row items-center justify-between gap-2 text-xs font-mono text-slate-600">
            <div>
              Mostrando <span className="font-bold text-slate-900">{Math.min(filteredInventory.length, (currentPage - 1) * pageSize + 1)}</span> - <span className="font-bold text-slate-900">{Math.min(filteredInventory.length, currentPage * pageSize)}</span> de <span className="font-bold text-slate-900">{filteredInventory.length}</span> dispositivos
            </div>

            <div className="flex items-center gap-1">
              <button
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                className="px-2.5 py-1 border border-slate-300 rounded bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 cursor-pointer"
              >
                Anterior
              </button>

              {Array.from({ length: totalPages }, (_, i) => i + 1).slice(0, 7).map(p => (
                <button
                  key={p}
                  onClick={() => setCurrentPage(p)}
                  className={`w-7 h-7 rounded text-xs font-semibold cursor-pointer ${
                    currentPage === p
                      ? 'bg-blue-600 text-white'
                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {p}
                </button>
              ))}

              <button
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                className="px-2.5 py-1 border border-slate-300 rounded bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 cursor-pointer"
              >
                Siguiente
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. BARRA FLOTANTE DE ACCIONES MASIVAS */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-slate-900/95 backdrop-blur-md text-white px-5 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-3 sm:gap-4 animate-in fade-in slide-in-from-bottom-5 duration-200">
          <div className="flex items-center gap-2 border-r border-slate-700 pr-3 font-mono text-xs">
            <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">
              {selectedIds.length}
            </span>
            <span className="hidden sm:inline font-bold">Seleccionados</span>
          </div>

          {/* Exportar Seleccionados (CSV) */}
          <button
            type="button"
            onClick={handleExportSelectedCSV}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold border border-slate-600 transition-colors cursor-pointer"
            title="Exportar registros seleccionados a CSV"
          >
            <Download className="w-3.5 h-3.5 text-blue-400" />
            <span>Exportar CSV</span>
          </button>

          {/* Mover a Bodega */}
          <button
            type="button"
            disabled={isBulkActionLoading}
            onClick={handleBulkMoveToBodega}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-sky-700 hover:bg-sky-600 text-white rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
            title="Cambiar estado a 'En Bodega'"
          >
            <Archive className="w-3.5 h-3.5 text-sky-200" />
            <span>{isBulkActionLoading ? 'Moviendo...' : 'Mover a Bodega'}</span>
          </button>

          {/* Eliminar (Abre DeleteConfirmModal) */}
          <button
            type="button"
            onClick={handleTriggerBulkDelete}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer shadow-xs"
            title="Eliminar permanentemente registros seleccionados"
          >
            <Trash2 className="w-3.5 h-3.5 text-white" />
            <span>Eliminar</span>
          </button>

          {/* Deseleccionar todo */}
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="p-1 text-slate-400 hover:text-white rounded transition-colors ml-1"
            title="Cancelar selección"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* MODAL: VER DETALLE COMPLETO */}
      {selectedDetailItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-slate-800 rounded-xl border border-slate-700 text-blue-400">
                  {renderDeviceIcon(selectedDetailItem.tipoIconName, 'w-6 h-6')}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-lg text-white">
                      {selectedDetailItem.codigo}
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase bg-slate-800 text-slate-300 border border-slate-700">
                      {selectedDetailItem.tipoLabel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 font-mono mt-0.5">
                    {selectedDetailItem.marca} {selectedDetailItem.modelo} · Origen: {selectedDetailItem.sourceType}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedDetailItem(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 font-mono text-xs">
              {/* Status Banner */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-slate-500 font-bold uppercase text-[11px]">Estado del Ciclo de Vida:</span>
                <div>{renderStatusBadge(selectedDetailItem.estadoCicloVida)}</div>
              </div>

              {/* Technical Specifications Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg border border-slate-200 space-y-1">
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Dirección IP</span>
                  <span className="font-bold text-slate-900 text-sm">{selectedDetailItem.ip}</span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 space-y-1">
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Dirección MAC</span>
                  <span className="font-bold text-slate-900 text-sm">{selectedDetailItem.mac}</span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 space-y-1">
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Número de Serie</span>
                  <span className="font-semibold text-slate-800">{selectedDetailItem.numeroSerie}</span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 space-y-1">
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Conexión / Enlace</span>
                  <span className="font-semibold text-slate-800">{selectedDetailItem.conexion}</span>
                </div>
              </div>

              {/* Location Details */}
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                <span className="text-[10px] uppercase text-slate-500 font-bold flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" />
                  <span>Ubicación Física Completa</span>
                </span>
                <p className="text-slate-800 font-semibold">{selectedDetailItem.ubicacionFisica}</p>
                {selectedDetailItem.rackCodigo !== '-' && (
                  <p className="text-[11px] text-indigo-700 font-bold">
                    Rack Asignado: {selectedDetailItem.rackCodigo} {selectedDetailItem.posicionU !== '-' ? `(Posición: ${selectedDetailItem.posicionU})` : ''}
                  </p>
                )}
              </div>

              {/* Secondary Details: Purchase & Vendor */}
              <div className="p-3.5 rounded-lg border border-slate-200 space-y-2">
                <span className="text-[10px] uppercase text-slate-500 font-bold flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-slate-400" />
                  <span>Información de Adquisición</span>
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-400 block text-[10px]">Fecha de Compra:</span>
                    <span className="font-bold text-slate-800">{selectedDetailItem.fechaCompra}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Proveedor:</span>
                    <span className="font-bold text-slate-800">{selectedDetailItem.proveedorNombre}</span>
                    {selectedDetailItem.proveedorContacto !== '-' && (
                      <span className="text-[10px] text-slate-500 block">Contacto: {selectedDetailItem.proveedorContacto}</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer with Direct Actions */}
            <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                {/* Camera Sheet Button */}
                {selectedDetailItem.sourceType === 'camara' && selectedDetailItem.rawItem && (
                  <button
                    type="button"
                    onClick={() => {
                      const cam = selectedDetailItem.rawItem as Camara;
                      setSelectedDetailItem(null);
                      onSelectCamera(cam);
                    }}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold text-xs transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Abrir Ficha de Cámara</span>
                  </button>
                )}

                {/* Rack Elevation Button */}
                {selectedDetailItem.rackId && (
                  <button
                    type="button"
                    onClick={() => {
                      const rkId = selectedDetailItem.rackId;
                      setSelectedDetailItem(null);
                      if (rkId) onSelectRack(rkId);
                    }}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold text-xs transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Server className="w-3.5 h-3.5" />
                    <span>Ver en Rack</span>
                  </button>
                )}

                {/* Maintenance Button */}
                {selectedDetailItem.rawItem && (
                  <button
                    type="button"
                    onClick={() => {
                      const raw = selectedDetailItem.rawItem;
                      const sType = selectedDetailItem.sourceType;
                      setSelectedDetailItem(null);
                      onNavigateToMaintenance(raw, sType);
                    }}
                    className="px-3 py-1.5 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg font-semibold text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5 text-slate-500" />
                    <span>Bitácora</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedDetailItem(null)}
                className="px-4 py-1.5 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg font-semibold text-xs transition-colors cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDICIÓN RÁPIDA DE DISPOSITIVO */}
      {quickEditItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-amber-400" />
                <span className="font-mono font-bold text-sm">Editar {quickEditItem.codigo}</span>
              </div>
              <button
                type="button"
                onClick={() => setQuickEditItem(null)}
                className="text-slate-400 hover:text-white text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveQuickEdit} className="p-5 space-y-3 font-mono text-xs">
              <div>
                <label className="block text-[10px] uppercase text-slate-500 font-bold mb-1">Código Identificador *</label>
                <input
                  type="text"
                  required
                  value={quickEditForm.codigo}
                  onChange={(e) => {
                    setQuickEditForm(prev => ({ ...prev, codigo: e.target.value }));
                    if (quickEditError) setQuickEditError(null);
                  }}
                  className={`w-full px-3 py-1.5 border rounded text-xs font-mono font-bold ${
                    quickEditError
                      ? 'border-rose-500 text-rose-700 bg-rose-50/40 focus:border-rose-500'
                      : 'border-slate-300 text-blue-700 focus:border-blue-600'
                  }`}
                  placeholder="Ej. SW-01, PP-01, CAM-01"
                />
                {quickEditError && (
                  <p className="mt-1 text-[10px] text-rose-600 font-sans font-semibold flex items-center gap-1">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>{quickEditError}</span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[10px] uppercase text-slate-500 font-bold mb-1">Marca</label>
                <input
                  type="text"
                  value={quickEditForm.marca}
                  onChange={(e) => setQuickEditForm(prev => ({ ...prev, marca: e.target.value }))}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:border-blue-600 text-xs font-mono"
                  placeholder="Ej. Cisco, Hikvision, Ubiquiti"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase text-slate-500 font-bold mb-1">Modelo</label>
                <input
                  type="text"
                  value={quickEditForm.modelo}
                  onChange={(e) => setQuickEditForm(prev => ({ ...prev, modelo: e.target.value }))}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:border-blue-600 text-xs font-mono"
                  placeholder="Ej. Catalyst 2960, U6-Pro"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] uppercase text-slate-500 font-bold mb-1">Dirección IP</label>
                  <input
                    type="text"
                    value={quickEditForm.direccion_ip}
                    onChange={(e) => setQuickEditForm(prev => ({ ...prev, direccion_ip: e.target.value }))}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded focus:border-blue-600 text-xs font-mono"
                    placeholder="192.168.1.50"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-slate-500 font-bold mb-1">Dirección MAC</label>
                  <input
                    type="text"
                    value={quickEditForm.direccion_mac}
                    onChange={(e) => setQuickEditForm(prev => ({ ...prev, direccion_mac: e.target.value }))}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded focus:border-blue-600 text-xs font-mono"
                    placeholder="AA:BB:CC:11:22:33"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] uppercase text-slate-500 font-bold mb-1">Estado Ciclo de Vida</label>
                <select
                  value={quickEditForm.estado_ciclo_vida}
                  onChange={(e) => setQuickEditForm(prev => ({ ...prev, estado_ciclo_vida: e.target.value }))}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs bg-white focus:border-blue-600 font-bold"
                >
                  <option value="instalado">Instalado en Terreno</option>
                  <option value="en_bodega">En Bodega</option>
                  <option value="retirado_pendiente_bodega">Retirado / Por Ingresar a Bodega</option>
                  <option value="dado_de_baja">Dado de Baja</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] uppercase text-slate-500 font-bold mb-1">Ubicación Específica</label>
                <input
                  type="text"
                  value={quickEditForm.ubicacion_especifica}
                  onChange={(e) => setQuickEditForm(prev => ({ ...prev, ubicacion_especifica: e.target.value }))}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded focus:border-blue-600 text-xs font-mono"
                  placeholder="Ej. Pasillo Central, Techo Norte"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuickEditItem(null)}
                  className="px-3 py-1.5 border border-slate-300 text-slate-600 hover:bg-slate-100 rounded text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingQuickEdit}
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded font-bold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSavingQuickEdit ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DISPOSITIVOS CONECTADOS Y ESTÁNDAR 75% */}
      {selectedConnectedEquipo && (() => {
        const occ = equipmentOccupancyMap[selectedConnectedEquipo.id];
        const rack = selectedConnectedEquipo.rack_id ? racksMap.get(selectedConnectedEquipo.rack_id) : undefined;
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-slate-800 rounded-lg border border-slate-700">
                    {selectedConnectedEquipo.tipo === 'switch' ? (
                      <Cpu className="w-5 h-5 text-emerald-400" />
                    ) : selectedConnectedEquipo.tipo === 'patch_panel' ? (
                      <Cable className="w-5 h-5 text-blue-400" />
                    ) : (
                      <HardDrive className="w-5 h-5 text-amber-400" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-base text-white">
                        {selectedConnectedEquipo.codigo}
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase bg-slate-800 text-slate-300 border border-slate-700">
                        {selectedConnectedEquipo.tipo === 'switch' ? 'SWITCH POE' : selectedConnectedEquipo.tipo === 'patch_panel' ? 'PATCH PANEL' : 'NVR CCTV'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 font-mono mt-0.5">
                      {selectedConnectedEquipo.marca || ''} {selectedConnectedEquipo.modelo || ''} {rack ? `· Rack ${rack.codigo}` : '· Sin Rack'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedConnectedEquipo(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4 font-mono text-xs">
                {occ && occ.totalCapacity > 0 && !occ.noAplica && (
                  <div className={`p-3.5 rounded-lg border ${
                    occ.status === 'critico'
                      ? 'bg-rose-50/90 border-rose-300 text-rose-950'
                      : occ.status === 'alerta'
                      ? 'bg-amber-50/90 border-amber-300 text-amber-950'
                      : 'bg-emerald-50/90 border-emerald-300 text-emerald-950'
                  }`}>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 font-bold">
                        {occ.status === 'critico' ? (
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                        ) : occ.status === 'alerta' ? (
                          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                        <span className="text-xs uppercase font-bold tracking-wide">
                          Estándar de Ocupación: {occ.percentage}%
                        </span>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded border bg-white/80">
                        {occ.status === 'critico' ? '>=78% SATURADO' : occ.status === 'alerta' ? '74-77% UMBRAL 75%' : '<73% DISPONIBLE'}
                      </span>
                    </div>

                    <div className="space-y-1 my-2">
                      <div className="relative w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                        <div 
                          className={`h-full transition-all duration-300 ${
                            occ.status === 'critico' ? 'bg-rose-600' : occ.status === 'alerta' ? 'bg-amber-500' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${Math.min(100, occ.percentage)}%` }}
                        />
                        <div 
                          className="absolute top-0 bottom-0 w-0.5 bg-slate-900 z-10" 
                          style={{ left: '75%' }} 
                          title="Estándar Objetivo: 75%"
                        />
                      </div>
                      <div className="flex justify-between items-center text-[10px] text-slate-500">
                        <span>{occ.occupiedCount} ocupados ({occ.availableCount} libres)</span>
                        <span className="font-semibold text-slate-800">Objetivo: 75% | Capacidad: {occ.totalCapacity}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Connected Devices List */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                    <span className="font-bold text-slate-800 uppercase flex items-center gap-1.5 text-xs">
                      <Network className="w-4 h-4 text-blue-600" />
                      Dispositivos Conectados ({occ ? occ.connectedCameras.length + occ.connectedUplinks.length : 0})
                    </span>
                  </div>

                  {(!occ || (occ.connectedCameras.length === 0 && occ.connectedUplinks.length === 0)) ? (
                    <div className="py-6 text-center text-slate-400">
                      <p className="text-xs">No hay cámaras ni enlaces conectados a este equipo actualmente.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 max-h-60 overflow-y-auto pr-1 scrollbar-thin">
                      {occ.connectedCameras.map((conn, idx) => (
                        <div key={`modal-cam-${conn.camera.id}-${idx}`} className="py-2 flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-bold text-blue-800 bg-blue-100 px-2 py-0.5 rounded text-[10px] border border-blue-200 shrink-0">
                              {conn.portOrChannel}
                            </span>
                            <div className="min-w-0">
                              <span className="font-bold text-slate-900 block truncate">
                                {conn.camera.codigo}
                              </span>
                              <span className="text-[10px] text-slate-500 font-sans block truncate">
                                {conn.camera.modelo || conn.camera.tipo_dispositivo || 'CCTV'} {conn.camera.direccion_ip ? `· IP ${conn.camera.direccion_ip}` : ''}
                              </span>
                            </div>
                          </div>

                          {conn.camera?.tipo_dispositivo !== 'punto_red' && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedConnectedEquipo(null);
                                onSelectCamera(conn.camera);
                              }}
                              className="px-2.5 py-1 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded text-[10px] font-semibold flex items-center gap-1 transition-colors shrink-0 ml-2 cursor-pointer"
                            >
                              <Camera className="w-3 h-3 text-blue-600" />
                              <span>Ver Ficha</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
                {selectedConnectedEquipo.rack_id ? (
                  <button
                    type="button"
                    onClick={() => {
                      const rId = selectedConnectedEquipo.rack_id;
                      setSelectedConnectedEquipo(null);
                      if (rId) onSelectRack(rId);
                    }}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded font-semibold text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5" />
                    <span>Ver en Elevación de Rack</span>
                  </button>
                ) : <div />}

                <button
                  type="button"
                  onClick={() => setSelectedConnectedEquipo(null)}
                  className="px-4 py-1.5 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded font-semibold text-xs transition-colors cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: CONFIRMAR ELIMINACIÓN */}
      {(itemToDelete || bulkItemsToDelete.length > 0) && (
        <DeleteConfirmModal
          isOpen={Boolean(itemToDelete || bulkItemsToDelete.length > 0)}
          onClose={() => {
            setItemToDelete(null);
            setBulkItemsToDelete([]);
          }}
          itemId={itemToDelete?.id}
          itemCode={itemToDelete?.itemCode}
          itemType={itemToDelete?.itemType}
          bulkItems={bulkItemsToDelete.length > 0 ? bulkItemsToDelete : undefined}
          onSuccess={async () => {
            setItemToDelete(null);
            setBulkItemsToDelete([]);
            setSelectedIds([]);
            await loadInventory();
            setToastMessage('Registro(s) eliminado(s) permanentemente.');
          }}
        />
      )}
    </div>
  );
};
