import { supabase } from '../lib/supabase';

export interface LifecycleItemRef {
  id: string;
  itemType: 'equipo' | 'camara' | 'punto_red';
}

export type IntegritySeverity = 'critico' | 'advertencia' | 'info';

export type IntegrityCategory =
  | 'cross_connect_huerfano'
  | 'cross_connect_duplicado'
  | 'tramo_horizontal_huerfano'
  | 'tramo_horizontal_duplicado'
  | 'conexion_logica_huerfana'
  | 'conexion_logica_duplicada'
  | 'dispositivo_bodega_con_enlaces'
  | 'referencia_equipo_roto'
  | 'enlaces_troncales_huerfanos'
  | 'puertos_switch_faltantes';

export interface IntegrityIssueItem {
  id: string;
  label: string;
  detail: string;
}

export interface IntegrityIssue {
  id: string;
  category: IntegrityCategory;
  severity: IntegritySeverity;
  title: string;
  description: string;
  table: string;
  count: number;
  repairLabel: string;
  items: IntegrityIssueItem[];
  rawIds: string[];
  meta?: Record<string, any>;
}

export interface IntegrityAuditSummary {
  scannedAt: string;
  totalIssuesCount: number;
  criticalCount: number;
  warningCount: number;
  equiposChecked: number;
  camarasChecked: number;
  puntosChecked: number;
  tramosCrossChecked: number;
  tramosHorizChecked: number;
  conexionesChecked: number;
  issues: IntegrityIssue[];
}

const isValidUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));

/**
 * Pagina automáticamente consultas Supabase para superar el límite por defecto de 1000 filas.
 */
export async function fetchAllRows<T = any>(
  table: string,
  columns: string,
  eqFilterOrOpts?:
    | { col: string; val: string }
    | { eq?: { col: string; val: string }; orderBy?: { col: string; ascending?: boolean } }
): Promise<T[]> {
  const PAGE_SIZE = 1000;
  const all: T[] = [];
  let from = 0;

  const eqFilter =
    eqFilterOrOpts && 'col' in eqFilterOrOpts
      ? eqFilterOrOpts
      : eqFilterOrOpts?.eq;
  const orderBy =
    eqFilterOrOpts && !('col' in eqFilterOrOpts)
      ? eqFilterOrOpts.orderBy
      : undefined;

  while (true) {
    let query = supabase.from(table).select(columns).range(from, from + PAGE_SIZE - 1);
    if (eqFilter) {
      query = query.eq(eqFilter.col, eqFilter.val);
    }
    if (orderBy) {
      query = query.order(orderBy.col, { ascending: orderBy.ascending ?? true });
    }
    const { data, error } = await query;
    if (error) {
      console.error(`Error fetching ${table} [${from}..${from + PAGE_SIZE - 1}]:`, error);
      throw error;
    }
    const batch = (data || []) as T[];
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return all;
}

/**
 * Desactiva filas en tramo_cross_connect tolerando instancias sin columna fecha_desconexion.
 */
async function deactivateCrossConnects(
  filterType: 'ids' | 'swPorts' | 'ppPorts',
  ids: string[],
  nowIso: string
): Promise<void> {
  if (ids.length === 0) return;

  const runUpdate = async (withTimestamp: boolean) => {
    const payload = withTimestamp
      ? { estado: 'inactivo', fecha_desconexion: nowIso }
      : { estado: 'inactivo' };

    let query = supabase.from('tramo_cross_connect').update(payload);
    if (filterType === 'ids') {
      query = query.in('id', ids);
    } else if (filterType === 'swPorts') {
      query = query.in('puerto_switch_id', ids).eq('estado', 'activo');
    } else {
      query = query.in('puerto_patch_panel_id', ids).eq('estado', 'activo');
    }
    return query;
  };

  const { error } = await runUpdate(true);
  if (error) {
    const msg = error.message || '';
    if (msg.includes('fecha_desconexion') || error.code === 'PGRST204') {
      const retry = await runUpdate(false);
      if (retry.error) throw retry.error;
    } else {
      throw error;
    }
  }
}

/**
 * Cierra filas en conexiones_logicas usando únicamente columnas garantizadas (estado = 'inactiva').
 */
async function deactivateLogicalConnectionsByFilter(
  filterCol: 'id' | 'roseta_id' | 'dispositivo_id',
  ids: string[],
  onlyActive: boolean = true
): Promise<void> {
  if (ids.length === 0) return;

  let query = supabase.from('conexiones_logicas').update({ estado: 'inactiva' }).in(filterCol, ids);
  if (onlyActive) {
    query = query.eq('estado', 'activa');
  }
  const { error } = await query;

  if (error) {
    // Si existiera restricción única que impida pasar a 'inactiva' cuando ya hay historial inactivo, eliminar la fila conflictiva
    if (error.code === '23505') {
      let delQuery = supabase.from('conexiones_logicas').delete().in(filterCol, ids);
      if (onlyActive) {
        delQuery = delQuery.eq('estado', 'activa');
      }
      const { error: delErr } = await delQuery;
      if (delErr) throw delErr;
      return;
    }
    throw error;
  }
}

/**
 * Desconecta limpiamente enlaces físicos, troncales y conexiones lógicas
 * cuando uno o más dispositivos salen de operación ('en_bodega', 'retirado_pendiente_bodega', 'dado_de_baja').
 */
export async function cleanupDeviceConnectionsOnRetire(items: LifecycleItemRef[]): Promise<void> {
  if (!items || items.length === 0) return;
  const nowIso = new Date().toISOString();

  const equipoIds = Array.from(new Set(items.filter(i => i.itemType === 'equipo' && isValidUuid(i.id)).map(i => i.id)));
  const camaraIds = Array.from(new Set(items.filter(i => i.itemType === 'camara' && isValidUuid(i.id)).map(i => i.id)));
  const puntoIds = Array.from(new Set(items.filter(i => i.itemType === 'punto_red' && isValidUuid(i.id)).map(i => i.id)));

  // 1. Limpieza de Equipos (Switches, Patch Panels, NVRs)
  if (equipoIds.length > 0) {
    const [{ data: swPorts }, { data: ppPorts }] = await Promise.all([
      supabase.from('puertos_switch').select('id').in('switch_id', equipoIds),
      supabase.from('puertos_patch_panel').select('id').in('patch_panel_id', equipoIds),
    ]);

    const swPortIds = (swPorts || []).map(p => p.id);
    const ppPortIds = (ppPorts || []).map(p => p.id);

    // Desactivar tramo_cross_connect activos en los puertos del switch retirado
    if (swPortIds.length > 0) {
      await deactivateCrossConnects('swPorts', swPortIds, nowIso).catch(e =>
        console.warn('Error desactivando cross-connects de switch:', e)
      );
    }

    // Desactivar tramo_cross_connect, tramo_horizontal y conexiones_logicas de patch panels retirados
    if (ppPortIds.length > 0) {
      await deactivateCrossConnects('ppPorts', ppPortIds, nowIso).catch(e =>
        console.warn('Error desactivando cross-connects de patch panel:', e)
      );

      const { data: activeThs } = await supabase
        .from('tramo_horizontal')
        .select('id, roseta_id')
        .in('puerto_patch_panel_id', ppPortIds)
        .eq('estado', 'activo');

      if (activeThs && activeThs.length > 0) {
        const thIds = activeThs.map(t => t.id);
        const rosetaIds = Array.from(new Set(activeThs.map(t => t.roseta_id).filter(Boolean)));
        await supabase
          .from('tramo_horizontal')
          .update({ estado: 'inactivo' })
          .in('id', thIds);

        if (rosetaIds.length > 0) {
          await deactivateLogicalConnectionsByFilter('roseta_id', rosetaIds, true).catch(e =>
            console.warn('Error cerrando conexiones lógicas de rosetas:', e)
          );
        }
      }
    }

    // Eliminar enlaces troncales que involucren a estos switches
    for (const eqId of equipoIds) {
      await supabase
        .from('enlaces_switch')
        .delete()
        .or(`switch_origen_id.eq.${eqId},switch_destino_id.eq.${eqId}`);
    }

    // Limpiar referencias en cámaras y puntos_red hacia el switch / patch / nvr retirado
    await Promise.all([
      supabase.from('camaras').update({ switch_id: null, puerto_switch: null }).in('switch_id', equipoIds),
      supabase.from('camaras').update({ patch_panel_id: null, puerto_patch: null }).in('patch_panel_id', equipoIds),
      supabase.from('camaras').update({ nvr_id: null, canal_nvr: null }).in('nvr_id', equipoIds),
      supabase.from('puntos_red').update({ switch_id: null, puerto_switch_id: null }).in('switch_id', equipoIds),
      supabase.from('puntos_red').update({ patch_panel_id: null, puerto_patch: null }).in('patch_panel_id', equipoIds),
    ]);

    if (swPortIds.length > 0) {
      await supabase
        .from('puntos_red')
        .update({ puerto_switch_id: null })
        .in('puerto_switch_id', swPortIds);
    }
  }

  // 2. Limpieza de Cámaras y Puntos de Red retirados
  const endpointIds = [...camaraIds, ...puntoIds];
  if (endpointIds.length > 0) {
    await deactivateLogicalConnectionsByFilter('dispositivo_id', endpointIds, true).catch(e =>
      console.warn('Error cerrando conexiones lógicas de dispositivos retirados:', e)
    );
  }
}

/**
 * Desconecta conexiones lógicas activas previas de un dispositivo en otras rosetas
 * antes de re-conectarlo en una nueva roseta, evitando conflictos de restricción única.
 */
export async function deactivatePreviousLogicalConnections(
  dispositivoId: string,
  targetRosetaId?: string | null
): Promise<void> {
  if (!isValidUuid(dispositivoId)) return;

  try {
    const { data: activeConns } = await supabase
      .from('conexiones_logicas')
      .select('id, roseta_id')
      .eq('dispositivo_id', dispositivoId)
      .eq('estado', 'activa');

    const toDeactivate = (activeConns || []).filter(
      c => !targetRosetaId || c.roseta_id !== targetRosetaId
    );

    if (toDeactivate.length > 0) {
      await deactivateLogicalConnectionsByFilter('id', toDeactivate.map(c => c.id), false);
    }

    // Si otra conexión activa apuntaba a la misma roseta con otro dispositivo, también liberarla
    if (targetRosetaId && isValidUuid(targetRosetaId)) {
      const { data: rosetaConns } = await supabase
        .from('conexiones_logicas')
        .select('id, dispositivo_id')
        .eq('roseta_id', targetRosetaId)
        .eq('estado', 'activa');

      const conflictingRosetaConns = (rosetaConns || []).filter(
        c => c.dispositivo_id !== dispositivoId
      );
      if (conflictingRosetaConns.length > 0) {
        await deactivateLogicalConnectionsByFilter('id', conflictingRosetaConns.map(c => c.id), false);
      }
    }
  } catch (err) {
    console.warn('No se pudo limpiar conexiones lógicas previas:', err);
  }
}

/**
 * Elimina definitivamente registros y limpia TODAS sus referencias históricas o activas
 * (tramo_cross_connect, tramo_horizontal, enlaces_switch, puertos_switch, puertos_patch_panel, conexiones_logicas)
 * para evitar errores de Foreign Key como tramo_cross_connect_puerto_switch_id_fkey.
 */
export async function purgeDevicesPermanently(items: LifecycleItemRef[]): Promise<void> {
  if (!items || items.length === 0) return;

  // Primero desconectar y limpiar referencias activas
  await cleanupDeviceConnectionsOnRetire(items);

  const equipoIds = Array.from(new Set(items.filter(i => i.itemType === 'equipo' && isValidUuid(i.id)).map(i => i.id)));
  const camaraIds = Array.from(new Set(items.filter(i => i.itemType === 'camara' && isValidUuid(i.id)).map(i => i.id)));
  const puntoIds = Array.from(new Set(items.filter(i => i.itemType === 'punto_red' && isValidUuid(i.id)).map(i => i.id)));

  // 1. Eliminación en cascada segura de Equipos
  if (equipoIds.length > 0) {
    const [{ data: swPorts }, { data: ppPorts }] = await Promise.all([
      supabase.from('puertos_switch').select('id').in('switch_id', equipoIds),
      supabase.from('puertos_patch_panel').select('id').in('patch_panel_id', equipoIds),
    ]);

    const swPortIds = (swPorts || []).map(p => p.id);
    const ppPortIds = (ppPorts || []).map(p => p.id);

    // Borrar TODO historial físico (activo e inactivo) en tramo_cross_connect y tramo_horizontal
    if (swPortIds.length > 0) {
      const { error: tcSwErr } = await supabase
        .from('tramo_cross_connect')
        .delete()
        .in('puerto_switch_id', swPortIds);
      if (tcSwErr) throw tcSwErr;

      await supabase
        .from('puntos_red')
        .update({ puerto_switch_id: null })
        .in('puerto_switch_id', swPortIds);
    }

    if (ppPortIds.length > 0) {
      const { error: tcPpErr } = await supabase
        .from('tramo_cross_connect')
        .delete()
        .in('puerto_patch_panel_id', ppPortIds);
      if (tcPpErr) throw tcPpErr;

      const { error: thPpErr } = await supabase
        .from('tramo_horizontal')
        .delete()
        .in('puerto_patch_panel_id', ppPortIds);
      if (thPpErr) throw thPpErr;
    }

    // Borrar enlaces troncales que referencien al switch o sus puertos
    for (const eqId of equipoIds) {
      const { error: esErr } = await supabase
        .from('enlaces_switch')
        .delete()
        .or(`switch_origen_id.eq.${eqId},switch_destino_id.eq.${eqId}`);
      if (esErr) throw esErr;
    }
    if (swPortIds.length > 0) {
      await supabase.from('enlaces_switch').delete().in('puerto_origen_id', swPortIds);
      await supabase.from('enlaces_switch').delete().in('puerto_destino_id', swPortIds);
    }

    // Asegurar nulidad en cámaras y puntos_red
    await Promise.all([
      supabase.from('camaras').update({ switch_id: null, puerto_switch: null }).in('switch_id', equipoIds),
      supabase.from('camaras').update({ patch_panel_id: null, puerto_patch: null }).in('patch_panel_id', equipoIds),
      supabase.from('camaras').update({ nvr_id: null, canal_nvr: null }).in('nvr_id', equipoIds),
      supabase.from('puntos_red').update({ switch_id: null, puerto_switch_id: null }).in('switch_id', equipoIds),
      supabase.from('puntos_red').update({ patch_panel_id: null, puerto_patch: null }).in('patch_panel_id', equipoIds),
    ]);

    // Eliminar puertos físicos antes de eliminar el equipo
    if (swPortIds.length > 0) {
      const { error: delSwPortsErr } = await supabase
        .from('puertos_switch')
        .delete()
        .in('id', swPortIds);
      if (delSwPortsErr) throw delSwPortsErr;
    }

    if (ppPortIds.length > 0) {
      const { error: delPpPortsErr } = await supabase
        .from('puertos_patch_panel')
        .delete()
        .in('id', ppPortIds);
      if (delPpPortsErr) throw delPpPortsErr;
    }

    const { error: delEqErr } = await supabase
      .from('equipos')
      .delete()
      .in('id', equipoIds);
    if (delEqErr) throw delEqErr;
  }

  // 2. Eliminación segura de Cámaras y Puntos de Red
  const devIds = [...camaraIds, ...puntoIds];
  if (devIds.length > 0) {
    const { error: clErr } = await supabase
      .from('conexiones_logicas')
      .delete()
      .in('dispositivo_id', devIds);
    if (clErr) throw clErr;
  }

  if (camaraIds.length > 0) {
    const { error: delCamErr } = await supabase
      .from('camaras')
      .delete()
      .in('id', camaraIds);
    if (delCamErr) throw delCamErr;
  }

  if (puntoIds.length > 0) {
    const { error: delPtErr } = await supabase
      .from('puntos_red')
      .delete()
      .in('id', puntoIds);
    if (delPtErr) throw delPtErr;
  }
}

/**
 * Escanea todas las tablas relacionales de la base de datos en busca de inconsistencias,
 * enlaces huérfanos, duplicados activos o referencias rotas.
 */
export async function scanDatabaseIntegrity(): Promise<IntegrityAuditSummary> {
  const [
    racks,
    equipos,
    camaras,
    puntos,
    swPorts,
    ppPorts,
    cross,
    horiz,
    rosetas,
    conexiones,
    enlaces,
  ] = await Promise.all([
    fetchAllRows('racks', 'id, codigo'),
    fetchAllRows('equipos', 'id, codigo, tipo, rack_id, puertos_totales, puertos_sfp_totales, estado_ciclo_vida'),
    fetchAllRows('camaras', 'id, codigo, rack_id, patch_panel_id, puerto_patch, switch_id, puerto_switch, nvr_id, canal_nvr, estado_ciclo_vida'),
    fetchAllRows('puntos_red', 'id, codigo, rack_id, patch_panel_id, puerto_patch, switch_id, puerto_switch_id, estado_ciclo_vida'),
    fetchAllRows('puertos_switch', 'id, switch_id, numero_puerto, tipo_puerto'),
    fetchAllRows('puertos_patch_panel', 'id, patch_panel_id, numero_puerto'),
    fetchAllRows('tramo_cross_connect', 'id, puerto_switch_id, puerto_patch_panel_id, estado, created_at', { col: 'estado', val: 'activo' }),
    fetchAllRows('tramo_horizontal', 'id, puerto_patch_panel_id, roseta_id, estado, created_at', { col: 'estado', val: 'activo' }),
    fetchAllRows('rosetas', 'id, codigo'),
    fetchAllRows('conexiones_logicas', 'id, roseta_id, dispositivo_id, dispositivo_codigo, dispositivo_tipo, estado, created_at', { col: 'estado', val: 'activa' }),
    fetchAllRows('enlaces_switch', 'id, switch_origen_id, switch_destino_id, puerto_origen_id, puerto_destino_id'),
  ]);

  const rackMap = new Map(racks.map(r => [r.id, r]));
  const equipoMap = new Map(equipos.map(e => [e.id, e]));
  const camMap = new Map(camaras.map(c => [c.id, c]));
  const puntoMap = new Map(puntos.map(p => [p.id, p]));
  const swPortMap = new Map(swPorts.map(p => [p.id, p]));
  const ppPortMap = new Map(ppPorts.map(p => [p.id, p]));
  const rosetaMap = new Map(rosetas.map(r => [r.id, r]));

  const isEqInstalled = (eq?: any) =>
    Boolean(eq && eq.rack_id && rackMap.has(eq.rack_id) && (!eq.estado_ciclo_vida || eq.estado_ciclo_vida === 'instalado'));

  const isDevInstalled = (dev?: any) =>
    Boolean(dev && (!dev.estado_ciclo_vida || dev.estado_ciclo_vida === 'instalado'));

  const issues: IntegrityIssue[] = [];

  // 1. Cross-connects activos huérfanos (equipos en bodega/baja/sin rack o en distinto rack)
  const orphanCrossItems: IntegrityIssueItem[] = [];
  const orphanCrossIds: string[] = [];
  cross.forEach(tc => {
    const swp = swPortMap.get(tc.puerto_switch_id);
    const ppp = ppPortMap.get(tc.puerto_patch_panel_id);
    const swEq = swp ? equipoMap.get(swp.switch_id) : null;
    const ppEq = ppp ? equipoMap.get(ppp.patch_panel_id) : null;

    let reason: string | null = null;
    if (!swp || !swEq) reason = 'El puerto o switch ya no existe';
    else if (!ppp || !ppEq) reason = 'El puerto o patch panel ya no existe';
    else if (!isEqInstalled(swEq)) reason = `Switch ${swEq.codigo} está fuera de rack / ${swEq.estado_ciclo_vida || 'sin rack'}`;
    else if (!isEqInstalled(ppEq)) reason = `Patch Panel ${ppEq.codigo} está fuera de rack / ${ppEq.estado_ciclo_vida || 'sin rack'}`;
    else if (swEq.rack_id !== ppEq.rack_id) reason = `Switch ${swEq.codigo} y Patch ${ppEq.codigo} están en racks distintos`;

    if (reason) {
      orphanCrossIds.push(tc.id);
      orphanCrossItems.push({
        id: tc.id,
        label: `${ppEq?.codigo || 'PP?'} P${ppp?.numero_puerto ?? '?'} ↔ ${swEq?.codigo || 'SW?'} P${swp?.numero_puerto ?? '?'}`,
        detail: reason,
      });
    }
  });
  if (orphanCrossIds.length > 0) {
    issues.push({
      id: 'cross_connect_huerfano',
      category: 'cross_connect_huerfano',
      severity: 'critico',
      title: 'Cables Cross-Connect activos hacia equipos retirados o en bodega',
      description: 'Existen enlaces físicos activos en tramo_cross_connect apuntando a switches/patch panels en bodega o dados de baja, lo que bloquea los puertos del rack para nuevas conexiones.',
      table: 'tramo_cross_connect',
      count: orphanCrossIds.length,
      repairLabel: 'Desactivar enlaces huérfanos',
      items: orphanCrossItems,
      rawIds: orphanCrossIds,
    });
  }

  // 2. Duplicados activos en tramo_cross_connect (mismo puerto switch o mismo puerto patch panel)
  const validCross = cross.filter(tc => !orphanCrossIds.includes(tc.id));
  const dupCrossIds = new Set<string>();
  const dupCrossItems: IntegrityIssueItem[] = [];
  const bySwPort = new Map<string, any[]>();
  const byPpPort = new Map<string, any[]>();
  validCross.forEach(tc => {
    if (tc.puerto_switch_id) bySwPort.set(tc.puerto_switch_id, [...(bySwPort.get(tc.puerto_switch_id) || []), tc]);
    if (tc.puerto_patch_panel_id) byPpPort.set(tc.puerto_patch_panel_id, [...(byPpPort.get(tc.puerto_patch_panel_id) || []), tc]);
  });
  [...bySwPort.values(), ...byPpPort.values()].forEach(group => {
    if (group.length > 1) {
      const sorted = [...group].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      sorted.slice(1).forEach(extra => {
        if (!dupCrossIds.has(extra.id)) {
          dupCrossIds.add(extra.id);
          const swp = swPortMap.get(extra.puerto_switch_id);
          const ppp = ppPortMap.get(extra.puerto_patch_panel_id);
          dupCrossItems.push({
            id: extra.id,
            label: `Duplicado PP P${ppp?.numero_puerto ?? '?'} ↔ SW P${swp?.numero_puerto ?? '?'}`,
            detail: 'Más de un enlace activo compartiendo el mismo puerto físico',
          });
        }
      });
    }
  });
  if (dupCrossIds.size > 0) {
    issues.push({
      id: 'cross_connect_duplicado',
      category: 'cross_connect_duplicado',
      severity: 'critico',
      title: 'Cables Cross-Connect duplicados en un mismo puerto',
      description: 'Se detectaron puertos físicos de switch o patch panel con más de un tramo_cross_connect activo simultáneo.',
      table: 'tramo_cross_connect',
      count: dupCrossIds.size,
      repairLabel: 'Conservar más reciente y desactivar duplicados',
      items: dupCrossItems,
      rawIds: Array.from(dupCrossIds),
    });
  }

  // 3. Tramos horizontales huérfanos
  const orphanHorizIds: string[] = [];
  const orphanHorizItems: IntegrityIssueItem[] = [];
  horiz.forEach(th => {
    const ppp = ppPortMap.get(th.puerto_patch_panel_id);
    const ppEq = ppp ? equipoMap.get(ppp.patch_panel_id) : null;
    const ros = rosetaMap.get(th.roseta_id);

    let reason: string | null = null;
    if (!ppp || !ppEq) reason = 'El puerto o patch panel de origen no existe';
    else if (!isEqInstalled(ppEq)) reason = `Patch Panel ${ppEq.codigo} está fuera de rack / ${ppEq.estado_ciclo_vida || 'sin rack'}`;
    else if (!ros) reason = 'La roseta destino no existe';

    if (reason) {
      orphanHorizIds.push(th.id);
      orphanHorizItems.push({
        id: th.id,
        label: `${ppEq?.codigo || 'PP?'} P${ppp?.numero_puerto ?? '?'} → ${ros?.codigo || 'Roseta?'}`,
        detail: reason,
      });
    }
  });
  if (orphanHorizIds.length > 0) {
    issues.push({
      id: 'tramo_horizontal_huerfano',
      category: 'tramo_horizontal_huerfano',
      severity: 'advertencia',
      title: 'Tramos horizontales apuntando a patch panels o rosetas inexistentes',
      description: 'Existen registros activos en tramo_horizontal vinculados a patch panels dados de baja/bodega o rosetas eliminadas.',
      table: 'tramo_horizontal',
      count: orphanHorizIds.length,
      repairLabel: 'Desactivar tramos huérfanos',
      items: orphanHorizItems,
      rawIds: orphanHorizIds,
    });
  }

  // 4. Duplicados activos en tramo_horizontal (misma roseta o mismo puerto patch panel)
  const validHoriz = horiz.filter(th => !orphanHorizIds.includes(th.id));
  const dupHorizIds = new Set<string>();
  const dupHorizItems: IntegrityIssueItem[] = [];
  const byRosetaTh = new Map<string, any[]>();
  const byPpPortTh = new Map<string, any[]>();
  validHoriz.forEach(th => {
    if (th.roseta_id) byRosetaTh.set(th.roseta_id, [...(byRosetaTh.get(th.roseta_id) || []), th]);
    if (th.puerto_patch_panel_id) byPpPortTh.set(th.puerto_patch_panel_id, [...(byPpPortTh.get(th.puerto_patch_panel_id) || []), th]);
  });
  [...byRosetaTh.values(), ...byPpPortTh.values()].forEach(group => {
    if (group.length > 1) {
      const sorted = [...group].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      sorted.slice(1).forEach(extra => {
        if (!dupHorizIds.has(extra.id)) {
          dupHorizIds.add(extra.id);
          const ros = rosetaMap.get(extra.roseta_id);
          dupHorizItems.push({
            id: extra.id,
            label: `Roseta ${ros?.codigo || extra.roseta_id}`,
            detail: 'Conflicto con restricción idx_tramo_h_roseta_activo (múltiples tramos activos)',
          });
        }
      });
    }
  });
  if (dupHorizIds.size > 0) {
    issues.push({
      id: 'tramo_horizontal_duplicado',
      category: 'tramo_horizontal_duplicado',
      severity: 'critico',
      title: 'Tramos horizontales duplicados sobre misma roseta o puerto',
      description: 'Existen múltiples tramos horizontales activos para la misma roseta o puerto de patch panel.',
      table: 'tramo_horizontal',
      count: dupHorizIds.size,
      repairLabel: 'Limpiar duplicados horizontales',
      items: dupHorizItems,
      rawIds: Array.from(dupHorizIds),
    });
  }

  // 5. Conexiones lógicas huérfanas o de dispositivos en bodega/baja
  const orphanClIds: string[] = [];
  const orphanClItems: IntegrityIssueItem[] = [];
  conexiones.forEach(cl => {
    const dev = cl.dispositivo_tipo === 'camara'
      ? (camMap.get(cl.dispositivo_id) || camaras.find(c => c.codigo === cl.dispositivo_codigo))
      : (puntoMap.get(cl.dispositivo_id) || puntos.find(p => p.codigo === cl.dispositivo_codigo));
    const ros = rosetaMap.get(cl.roseta_id);

    let reason: string | null = null;
    if (!dev) reason = `El dispositivo "${cl.dispositivo_codigo || cl.dispositivo_id}" ya no existe`;
    else if (!isDevInstalled(dev)) reason = `Dispositivo ${dev.codigo} está en estado "${dev.estado_ciclo_vida}"`;
    else if (!ros) reason = 'La roseta asociada no existe';

    if (reason) {
      orphanClIds.push(cl.id);
      orphanClItems.push({
        id: cl.id,
        label: `${cl.dispositivo_codigo || cl.dispositivo_id} (${cl.dispositivo_tipo})`,
        detail: reason,
      });
    }
  });
  if (orphanClIds.length > 0) {
    issues.push({
      id: 'conexion_logica_huerfana',
      category: 'conexion_logica_huerfana',
      severity: 'critico',
      title: 'Conexiones lógicas activas de dispositivos eliminados o en bodega',
      description: 'Registros en conexiones_logicas que siguen activos pese a que la cámara o punto de red fue eliminado, retirado o dado de baja, bloqueando reasignaciones.',
      table: 'conexiones_logicas',
      count: orphanClIds.length,
      repairLabel: 'Cerrar conexiones huérfanas',
      items: orphanClItems,
      rawIds: orphanClIds,
    });
  }

  // 6. Conexiones lógicas duplicadas (un mismo dispositivo o una misma roseta con >1 conexión activa)
  const validCl = conexiones.filter(cl => !orphanClIds.includes(cl.id));
  const dupClIds = new Set<string>();
  const dupClItems: IntegrityIssueItem[] = [];
  const byDevCl = new Map<string, any[]>();
  const byRosCl = new Map<string, any[]>();
  validCl.forEach(cl => {
    if (cl.dispositivo_id) byDevCl.set(cl.dispositivo_id, [...(byDevCl.get(cl.dispositivo_id) || []), cl]);
    if (cl.roseta_id) byRosCl.set(cl.roseta_id, [...(byRosCl.get(cl.roseta_id) || []), cl]);
  });
  [...byDevCl.values(), ...byRosCl.values()].forEach(group => {
    if (group.length > 1) {
      const sorted = [...group].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      sorted.slice(1).forEach(extra => {
        if (!dupClIds.has(extra.id)) {
          dupClIds.add(extra.id);
          dupClItems.push({
            id: extra.id,
            label: `${extra.dispositivo_codigo || extra.dispositivo_id}`,
            detail: 'Múltiples conexiones lógicas activas simultáneas para el mismo dispositivo o roseta',
          });
        }
      });
    }
  });
  if (dupClIds.size > 0) {
    issues.push({
      id: 'conexion_logica_duplicada',
      category: 'conexion_logica_duplicada',
      severity: 'critico',
      title: 'Conexiones lógicas duplicadas',
      description: 'Un mismo dispositivo o roseta figura conectado más de una vez simultáneamente en conexiones_logicas.',
      table: 'conexiones_logicas',
      count: dupClIds.size,
      repairLabel: 'Conservar conexión vigente y cerrar duplicadas',
      items: dupClItems,
      rawIds: Array.from(dupClIds),
    });
  }

  // 7. Dispositivos en bodega/baja con campos de rack o puerto aún asignados
  const dirtyRetiredItems: IntegrityIssueItem[] = [];
  const dirtyCamIds: string[] = [];
  const dirtyPuntoIds: string[] = [];
  const dirtyEqIds: string[] = [];

  equipos.forEach(eq => {
    if (eq.estado_ciclo_vida && eq.estado_ciclo_vida !== 'instalado' && eq.estado_ciclo_vida !== 'limbo' && eq.rack_id) {
      dirtyEqIds.push(eq.id);
      dirtyRetiredItems.push({
        id: eq.id,
        label: `Equipo ${eq.codigo} (${eq.estado_ciclo_vida})`,
        detail: `Conserva rack_id asignado (${rackMap.get(eq.rack_id)?.codigo || eq.rack_id})`,
      });
    }
  });
  camaras.forEach(cam => {
    if (cam.estado_ciclo_vida && cam.estado_ciclo_vida !== 'instalado' && cam.estado_ciclo_vida !== 'limbo') {
      if (cam.rack_id || cam.patch_panel_id || cam.puerto_patch || cam.switch_id || cam.puerto_switch || cam.nvr_id) {
        dirtyCamIds.push(cam.id);
        dirtyRetiredItems.push({
          id: cam.id,
          label: `Cámara ${cam.codigo} (${cam.estado_ciclo_vida})`,
          detail: 'Conserva puertos o rack asignados estando fuera de servicio',
        });
      }
    }
  });
  puntos.forEach(pt => {
    if (pt.estado_ciclo_vida && pt.estado_ciclo_vida !== 'instalado' && pt.estado_ciclo_vida !== 'limbo') {
      if (pt.rack_id || pt.patch_panel_id || pt.puerto_patch || pt.switch_id || pt.puerto_switch_id) {
        dirtyPuntoIds.push(pt.id);
        dirtyRetiredItems.push({
          id: pt.id,
          label: `Punto ${pt.codigo} (${pt.estado_ciclo_vida})`,
          detail: 'Conserva puertos o rack asignados estando fuera de servicio',
        });
      }
    }
  });

  if (dirtyRetiredItems.length > 0) {
    issues.push({
      id: 'dispositivo_bodega_con_enlaces',
      category: 'dispositivo_bodega_con_enlaces',
      severity: 'advertencia',
      title: 'Equipos o cámaras en bodega/baja aún vinculados a rack o puertos',
      description: 'Dispositivos fuera de servicio que conservan referencias a racks, patch panels o switches en su ficha.',
      table: 'equipos / camaras / puntos_red',
      count: dirtyRetiredItems.length,
      repairLabel: 'Liberar puertos y racks de retirados',
      items: dirtyRetiredItems,
      rawIds: [...dirtyEqIds, ...dirtyCamIds, ...dirtyPuntoIds],
      meta: { dirtyEqIds, dirtyCamIds, dirtyPuntoIds },
    });
  }

  // 8. Dispositivos instalados apuntando a switches/patch panels/NVRs/racks inexistentes o en bodega
  const brokenCamFixIds: string[] = [];
  const brokenPuntoFixIds: string[] = [];
  const brokenRefItems: IntegrityIssueItem[] = [];

  camaras.forEach(cam => {
    if (!isDevInstalled(cam)) return;
    const probs: string[] = [];
    if (cam.rack_id && !rackMap.has(cam.rack_id)) probs.push('rack inexistente');
    if (cam.switch_id && !isEqInstalled(equipoMap.get(cam.switch_id))) probs.push('switch retirado o inexistente');
    if (cam.patch_panel_id && !isEqInstalled(equipoMap.get(cam.patch_panel_id))) probs.push('patch panel retirado o inexistente');
    if (cam.nvr_id && !isEqInstalled(equipoMap.get(cam.nvr_id))) probs.push('NVR retirado o inexistente');
    if (probs.length > 0) {
      brokenCamFixIds.push(cam.id);
      brokenRefItems.push({
        id: cam.id,
        label: `Cámara ${cam.codigo}`,
        detail: `Apunta a: ${probs.join(', ')}`,
      });
    }
  });

  puntos.forEach(pt => {
    if (!isDevInstalled(pt)) return;
    const probs: string[] = [];
    if (pt.rack_id && !rackMap.has(pt.rack_id)) probs.push('rack inexistente');
    if (pt.switch_id && !isEqInstalled(equipoMap.get(pt.switch_id))) probs.push('switch retirado o inexistente');
    if (pt.patch_panel_id && !isEqInstalled(equipoMap.get(pt.patch_panel_id))) probs.push('patch panel retirado o inexistente');
    if (pt.puerto_switch_id && !swPortMap.has(pt.puerto_switch_id)) probs.push('puerto_switch_id inexistente');
    if (probs.length > 0) {
      brokenPuntoFixIds.push(pt.id);
      brokenRefItems.push({
        id: pt.id,
        label: `Punto ${pt.codigo}`,
        detail: `Apunta a: ${probs.join(', ')}`,
      });
    }
  });

  if (brokenRefItems.length > 0) {
    issues.push({
      id: 'referencia_equipo_roto',
      category: 'referencia_equipo_roto',
      severity: 'critico',
      title: 'Cámaras y puntos apuntando a switches o equipos retirados/inexistentes',
      description: 'Dispositivos instalados cuya ficha todavía apunta a un switch, patch panel o NVR que fue enviado a bodega o eliminado.',
      table: 'camaras / puntos_red',
      count: brokenRefItems.length,
      repairLabel: 'Limpiar referencias rotas',
      items: brokenRefItems,
      rawIds: [...brokenCamFixIds, ...brokenPuntoFixIds],
      meta: { brokenCamFixIds, brokenPuntoFixIds },
    });
  }

  // 9. Enlaces troncales huérfanos (enlaces_switch)
  const orphanTrunkIds: string[] = [];
  const orphanTrunkItems: IntegrityIssueItem[] = [];
  enlaces.forEach(en => {
    const sw1 = equipoMap.get(en.switch_origen_id);
    const sw2 = equipoMap.get(en.switch_destino_id);
    if (!isEqInstalled(sw1) || !isEqInstalled(sw2)) {
      orphanTrunkIds.push(en.id);
      orphanTrunkItems.push({
        id: en.id,
        label: `${sw1?.codigo || 'Switch?'} ↔ ${sw2?.codigo || 'Switch?'}`,
        detail: 'Al menos uno de los switches del enlace troncal fue retirado o eliminado',
      });
    }
  });
  if (orphanTrunkIds.length > 0) {
    issues.push({
      id: 'enlaces_troncales_huerfanos',
      category: 'enlaces_troncales_huerfanos',
      severity: 'advertencia',
      title: 'Enlaces troncales hacia switches retirados o eliminados',
      description: 'Registros en enlaces_switch cuyo switch origen o destino ya no está instalado en un rack.',
      table: 'enlaces_switch',
      count: orphanTrunkIds.length,
      repairLabel: 'Eliminar enlaces troncales huérfanos',
      items: orphanTrunkItems,
      rawIds: orphanTrunkIds,
    });
  }

  // 10. Switches instalados sin filas suficientes en puertos_switch
  const missingSwPortsEqIds: string[] = [];
  const missingSwPortsItems: IntegrityIssueItem[] = [];
  equipos.forEach(eq => {
    if (eq.tipo !== 'switch' || !isEqInstalled(eq)) return;
    const totalRj45 =
      eq.puertos_totales !== null && eq.puertos_totales !== undefined
        ? Number(eq.puertos_totales)
        : 24;
    if (totalRj45 <= 0) return;

    const existingRj45Nums = new Set(
      swPorts
        .filter(p => p.switch_id === eq.id && p.tipo_puerto !== 'sfp')
        .map(p => p.numero_puerto)
    );
    let missing = 0;
    for (let n = 1; n <= totalRj45; n++) {
      if (!existingRj45Nums.has(n)) missing++;
    }
    if (missing > 0) {
      missingSwPortsEqIds.push(eq.id);
      missingSwPortsItems.push({
        id: eq.id,
        label: `Switch ${eq.codigo}`,
        detail: `Faltan ${missing} de ${totalRj45} puertos RJ45 en puertos_switch`,
      });
    }
  });
  if (missingSwPortsEqIds.length > 0) {
    issues.push({
      id: 'puertos_switch_faltantes',
      category: 'puertos_switch_faltantes',
      severity: 'critico',
      title: 'Switches sin puertos generados en tabla puertos_switch',
      description: 'Switches instalados a los que les faltan filas en puertos_switch, impidiendo conectar patch cords o asignar VLANs.',
      table: 'puertos_switch',
      count: missingSwPortsEqIds.length,
      repairLabel: 'Generar puertos faltantes',
      items: missingSwPortsItems,
      rawIds: missingSwPortsEqIds,
    });
  }

  const criticalCount = issues.filter(i => i.severity === 'critico').reduce((acc, i) => acc + i.count, 0);
  const warningCount = issues.filter(i => i.severity === 'advertencia').reduce((acc, i) => acc + i.count, 0);

  return {
    scannedAt: new Date().toISOString(),
    totalIssuesCount: issues.reduce((acc, i) => acc + i.count, 0),
    criticalCount,
    warningCount,
    equiposChecked: equipos.length,
    camarasChecked: camaras.length,
    puntosChecked: puntos.length,
    tramosCrossChecked: cross.length,
    tramosHorizChecked: horiz.length,
    conexionesChecked: conexiones.length,
    issues,
  };
}

/**
 * Repara automáticamente las inconsistencias detectadas de forma segura e idempotente.
 */
export async function repairIntegrityIssues(
  issuesToRepair: IntegrityIssue[]
): Promise<{ repairedCount: number; actions: string[]; errors: string[] }> {
  const nowIso = new Date().toISOString();
  let repairedCount = 0;
  const actions: string[] = [];
  const errors: string[] = [];

  for (const issue of issuesToRepair) {
    try {
      switch (issue.category) {
        case 'cross_connect_huerfano':
        case 'cross_connect_duplicado': {
          if (issue.rawIds.length > 0) {
            await deactivateCrossConnects('ids', issue.rawIds, nowIso);
            repairedCount += issue.rawIds.length;
            actions.push(`Desactivados ${issue.rawIds.length} registro(s) en tramo_cross_connect.`);
          }
          break;
        }

        case 'tramo_horizontal_huerfano':
        case 'tramo_horizontal_duplicado': {
          if (issue.rawIds.length > 0) {
            const { error } = await supabase
              .from('tramo_horizontal')
              .update({ estado: 'inactivo' })
              .in('id', issue.rawIds);
            if (error) throw error;
            repairedCount += issue.rawIds.length;
            actions.push(`Desactivados ${issue.rawIds.length} registro(s) en tramo_horizontal.`);
          }
          break;
        }

        case 'conexion_logica_huerfana':
        case 'conexion_logica_duplicada': {
          if (issue.rawIds.length > 0) {
            await deactivateLogicalConnectionsByFilter('id', issue.rawIds, false);
            repairedCount += issue.rawIds.length;
            actions.push(`Cerradas ${issue.rawIds.length} conexión(es) lógica(s) huérfana(s)/duplicada(s).`);
          }
          break;
        }

        case 'dispositivo_bodega_con_enlaces': {
          const { dirtyEqIds = [], dirtyCamIds = [], dirtyPuntoIds = [] } = issue.meta || {};
          if (dirtyEqIds.length > 0) {
            const { error } = await supabase
              .from('equipos')
              .update({ rack_id: null, posicion_u_inicio: null, posicion_u_fin: null })
              .in('id', dirtyEqIds);
            if (error) throw error;
            await cleanupDeviceConnectionsOnRetire(
              dirtyEqIds.map((id: string) => ({ id, itemType: 'equipo' as const }))
            );
          }
          if (dirtyCamIds.length > 0) {
            const { error } = await supabase
              .from('camaras')
              .update({
                rack_id: null,
                patch_panel_id: null,
                puerto_patch: null,
                switch_id: null,
                puerto_switch: null,
                nvr_id: null,
                canal_nvr: null,
              })
              .in('id', dirtyCamIds);
            if (error) throw error;
            await cleanupDeviceConnectionsOnRetire(
              dirtyCamIds.map((id: string) => ({ id, itemType: 'camara' as const }))
            );
          }
          if (dirtyPuntoIds.length > 0) {
            const { error } = await supabase
              .from('puntos_red')
              .update({
                rack_id: null,
                patch_panel_id: null,
                puerto_patch: null,
                switch_id: null,
                puerto_switch_id: null,
              })
              .in('id', dirtyPuntoIds);
            if (error) throw error;
            await cleanupDeviceConnectionsOnRetire(
              dirtyPuntoIds.map((id: string) => ({ id, itemType: 'punto_red' as const }))
            );
          }
          repairedCount += issue.count;
          actions.push(`Liberadas ${issue.count} ficha(s) en bodega/baja con enlaces antiguos.`);
          break;
        }

        case 'referencia_equipo_roto': {
          const [racksData, equiposData, swPortsData] = await Promise.all([
            fetchAllRows<{ id: string }>('racks', 'id'),
            fetchAllRows<{ id: string; rack_id: string | null; estado_ciclo_vida: string | null }>('equipos', 'id, rack_id, estado_ciclo_vida'),
            fetchAllRows<{ id: string }>('puertos_switch', 'id'),
          ]);
          const validRackIds = new Set(racksData.map(r => r.id));
          const validEqIds = new Set(
            equiposData
              .filter(e => e.rack_id && validRackIds.has(e.rack_id) && (!e.estado_ciclo_vida || e.estado_ciclo_vida === 'instalado'))
              .map(e => e.id)
          );
          const validSwPortIds = new Set(swPortsData.map(p => p.id));

          const { brokenCamFixIds = [], brokenPuntoFixIds = [] } = issue.meta || {};
          if (brokenCamFixIds.length > 0) {
            const { data: camsToFix } = await supabase
              .from('camaras')
              .select('id, rack_id, switch_id, patch_panel_id, nvr_id')
              .in('id', brokenCamFixIds);
            for (const cam of camsToFix || []) {
              const patch: Record<string, any> = {};
              if (cam.rack_id && !validRackIds.has(cam.rack_id)) patch.rack_id = null;
              if (cam.switch_id && !validEqIds.has(cam.switch_id)) {
                patch.switch_id = null;
                patch.puerto_switch = null;
              }
              if (cam.patch_panel_id && !validEqIds.has(cam.patch_panel_id)) {
                patch.patch_panel_id = null;
                patch.puerto_patch = null;
              }
              if (cam.nvr_id && !validEqIds.has(cam.nvr_id)) {
                patch.nvr_id = null;
                patch.canal_nvr = null;
              }
              if (Object.keys(patch).length > 0) {
                const { error } = await supabase.from('camaras').update(patch).eq('id', cam.id);
                if (error) throw error;
                repairedCount++;
              }
            }
          }

          if (brokenPuntoFixIds.length > 0) {
            const { data: ptsToFix } = await supabase
              .from('puntos_red')
              .select('id, rack_id, switch_id, patch_panel_id, puerto_switch_id')
              .in('id', brokenPuntoFixIds);
            for (const pt of ptsToFix || []) {
              const patch: Record<string, any> = {};
              if (pt.rack_id && !validRackIds.has(pt.rack_id)) patch.rack_id = null;
              if (pt.switch_id && !validEqIds.has(pt.switch_id)) {
                patch.switch_id = null;
                patch.puerto_switch_id = null;
              }
              if (pt.puerto_switch_id && !validSwPortIds.has(pt.puerto_switch_id)) {
                patch.puerto_switch_id = null;
              }
              if (pt.patch_panel_id && !validEqIds.has(pt.patch_panel_id)) {
                patch.patch_panel_id = null;
                patch.puerto_patch = null;
              }
              if (Object.keys(patch).length > 0) {
                const { error } = await supabase.from('puntos_red').update(patch).eq('id', pt.id);
                if (error) throw error;
                repairedCount++;
              }
            }
          }
          actions.push(`Limpiadas referencias rotas en cámaras/puntos.`);
          break;
        }

        case 'enlaces_troncales_huerfanos': {
          if (issue.rawIds.length > 0) {
            const { error } = await supabase
              .from('enlaces_switch')
              .delete()
              .in('id', issue.rawIds);
            if (error) throw error;
            repairedCount += issue.rawIds.length;
            actions.push(`Eliminados ${issue.rawIds.length} enlace(s) troncal(es) huérfano(s).`);
          }
          break;
        }

        case 'puertos_switch_faltantes': {
          if (issue.rawIds.length > 0) {
            const { data: eqs } = await supabase
              .from('equipos')
              .select('id, puertos_totales')
              .in('id', issue.rawIds);

            let createdPortsTotal = 0;
            let fixedSwitchesCount = 0;

            for (const eq of eqs || []) {
              const totalRj45 =
                eq.puertos_totales !== null && eq.puertos_totales !== undefined
                  ? Number(eq.puertos_totales)
                  : 24;
              if (totalRj45 <= 0) continue;

              const { data: existingPorts } = await supabase
                .from('puertos_switch')
                .select('numero_puerto, tipo_puerto')
                .eq('switch_id', eq.id);

              const existingRj45Set = new Set(
                (existingPorts || [])
                  .filter(p => p.tipo_puerto !== 'sfp')
                  .map(p => p.numero_puerto)
              );

              const switchInsert: { switch_id: string; numero_puerto: number; tipo_puerto: string }[] = [];
              for (let n = 1; n <= totalRj45; n++) {
                if (!existingRj45Set.has(n)) {
                  switchInsert.push({ switch_id: eq.id, numero_puerto: n, tipo_puerto: 'rj45' });
                }
              }

              if (switchInsert.length > 0) {
                const { error } = await supabase.from('puertos_switch').insert(switchInsert);
                if (error) throw error;
                createdPortsTotal += switchInsert.length;
                fixedSwitchesCount++;
              }
            }

            if (createdPortsTotal > 0) {
              repairedCount += fixedSwitchesCount;
              actions.push(`Generados ${createdPortsTotal} puerto(s) físicos faltantes en ${fixedSwitchesCount} switch(es).`);
            } else {
              actions.push(`Todos los switches verificados ya contaban con sus puertos generados.`);
            }
          }
          break;
        }
      }
    } catch (err: any) {
      errors.push(`${issue.title}: ${err?.message || String(err)}`);
    }
  }

  return { repairedCount, actions, errors };
}

/**
 * Verifica que un código de equipo, cámara o punto de red no exista ya en la tabla correspondiente
 * (comparación exacta sin distinguir mayúsculas/minúsculas, excluyendo el ID propio al editar).
 */
export async function checkUniqueDeviceCodigo(
  table: 'equipos' | 'camaras' | 'puntos_red',
  codigo: string,
  excludeId?: string | null
): Promise<{
  isUnique: boolean;
  existingMatch: { id: string; codigo: string; tipo?: string; rack_id?: string | null } | null;
}> {
  const clean = codigo.trim();
  if (!clean) {
    return { isUnique: false, existingMatch: null };
  }

  const selectCols = table === 'equipos' ? 'id, codigo, tipo, rack_id' : 'id, codigo';
  const { data, error } = await supabase
    .from(table)
    .select(selectCols)
    .ilike('codigo', clean)
    .limit(25);

  if (error) {
    console.error(`Error validando unicidad de código en ${table}:`, error);
    return { isUnique: true, existingMatch: null };
  }

  const normalized = clean.toLowerCase();
  const match = (data || []).find(
    (row: any) =>
      row.id !== excludeId &&
      typeof row.codigo === 'string' &&
      row.codigo.trim().toLowerCase() === normalized
  ) as { id: string; codigo: string; tipo?: string; rack_id?: string | null } | undefined;

  return {
    isUnique: !match,
    existingMatch: match || null,
  };
}

