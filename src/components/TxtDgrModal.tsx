import React, { useEffect, useMemo, useState } from 'react';
import { AGENTE_RETENCION } from '../constants';
import { fetchRetentionsByPeriodFromSheets } from '../services/appsScript';
import { RetentionRecord } from '../types';
import { extractYearMonth, formatCurrency, formatDateDDMMYYYY } from '../utils/formatters';

interface TxtDgrModalProps {
  isOpen: boolean;
  onClose: () => void;
  retentions: RetentionRecord[];
  googleSheetUrl: string;
  onShowToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  onOpenGasCode?: () => void;
}

const MONTH_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: '01 - Enero' },
  { value: 2, label: '02 - Febrero' },
  { value: 3, label: '03 - Marzo' },
  { value: 4, label: '04 - Abril' },
  { value: 5, label: '05 - Mayo' },
  { value: 6, label: '06 - Junio' },
  { value: 7, label: '07 - Julio' },
  { value: 8, label: '08 - Agosto' },
  { value: 9, label: '09 - Septiembre' },
  { value: 10, label: '10 - Octubre' },
  { value: 11, label: '11 - Noviembre' },
  { value: 12, label: '12 - Diciembre' },
  { value: 0, label: 'Todos los meses (Año completo)' }
];

const MONTH_NAMES = [
  '',
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre'
];

function buildDgrTxtLine(r: RetentionRecord): string {
  const cuitClean = (r.cuit || '').replace(/[^0-9]/g, '').padStart(11, '0').substring(0, 11);
  const fechaStr = formatDateDDMMYYYY(r.date || r.fecha);
  const ptoVta = '0001';
  const parsedNum = parseInt(String(r.retentionNumber || '').replace(/[^0-9]/g, ''), 10);
  const numSource = !isNaN(parsedNum) && parsedNum > 0 ? parsedNum : r.id || 0;
  const numComp = numSource.toString().padStart(8, '0').slice(-8);
  const cuitAgente = AGENTE_RETENCION.cuit.replace(/[^0-9]/g, '').padStart(11, '0');

  const baseCents = Math.round(Number(r.baseImponible || 0) * 100)
    .toString()
    .padStart(12, '0');
  const aliCents = Math.round(Number(r.alicuota || 0) * 100)
    .toString()
    .padStart(5, '0');
  const totVal = r.total || r.importeRetenido || 0;
  const impCents = Math.round(Number(totVal) * 100)
    .toString()
    .padStart(12, '0');

  const razonSocialFixed = (r.razonSocial || '').padEnd(40, ' ').substring(0, 40);
  const tipoRegimen =
    r.taxType === 'CM' || r.tipoImpuesto?.includes('Convenio') ? 'CM ' : 'LOC';

  return `${cuitClean}${fechaStr}${ptoVta}${numComp}${cuitAgente}${baseCents}${aliCents}${impCents}${tipoRegimen}${razonSocialFixed}`;
}

export const TxtDgrModal: React.FC<TxtDgrModalProps> = ({
  isOpen,
  onClose,
  retentions,
  googleSheetUrl,
  onShowToast,
  onOpenGasCode
}) => {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(currentMonth);
  const [remotePeriodRecords, setRemotePeriodRecords] = useState<RetentionRecord[] | null>(null);
  const [remotePeriodKey, setRemotePeriodKey] = useState<string>('');
  const [isLoadingRemote, setIsLoadingRemote] = useState(false);
  const [remoteNote, setRemoteNote] = useState<string>('');

  // Resetear estado remoto al abrir o cambiar de período
  useEffect(() => {
    if (isOpen) {
      setRemoteNote('');
    }
  }, [isOpen]);

  useEffect(() => {
    setRemotePeriodRecords(null);
    setRemotePeriodKey('');
    setRemoteNote('');
  }, [selectedYear, selectedMonth]);

  // Años disponibles (años de las retenciones + año actual + 2 años anteriores)
  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear, currentYear - 1, currentYear - 2]);
    for (const r of retentions) {
      const ym = extractYearMonth(r.date || r.fecha);
      if (ym) years.add(ym.year);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [retentions, currentYear]);

  // Último período con registros locales (para acceso rápido si el mes actual está vacío)
  const latestAvailablePeriod = useMemo(() => {
    let best: { year: number; month: number } | null = null;
    for (const r of retentions) {
      const ym = extractYearMonth(r.date || r.fecha);
      if (!ym) continue;
      if (!best || ym.year > best.year || (ym.year === best.year && ym.month > best.month)) {
        best = { year: ym.year, month: ym.month };
      }
    }
    return best;
  }, [retentions]);

  const currentPeriodKey = `${selectedYear}-${selectedMonth}`;
  const hasActiveRemoteData =
    remotePeriodRecords !== null && remotePeriodKey === currentPeriodKey;

  // Filtrar y combinar registros locales + remotos (sin duplicados por retentionNumber)
  const filteredRecords = useMemo(() => {
    const byCertNumber = new Map<string, RetentionRecord>();

    for (const r of retentions) {
      const ym = extractYearMonth(r.date || r.fecha);
      if (!ym) continue;
      if (ym.year === selectedYear && (selectedMonth === 0 || ym.month === selectedMonth)) {
        const key = String(r.retentionNumber || r.id).trim();
        byCertNumber.set(key, r);
      }
    }

    if (hasActiveRemoteData && remotePeriodRecords) {
      for (const r of remotePeriodRecords) {
        const key = String(r.retentionNumber || r.id).trim();
        byCertNumber.set(key, r);
      }
    }

    // Orden cronológico ascendente por fecha y luego número de certificado
    return Array.from(byCertNumber.values()).sort((a, b) => {
      const ymA = extractYearMonth(a.date || a.fecha);
      const ymB = extractYearMonth(b.date || b.fecha);
      const keyA = ymA ? ymA.year * 10000 + ymA.month * 100 + ymA.day : 0;
      const keyB = ymB ? ymB.year * 10000 + ymB.month * 100 + ymB.day : 0;
      if (keyA !== keyB) return keyA - keyB;
      return (a.id || 0) - (b.id || 0);
    });
  }, [retentions, selectedYear, selectedMonth, hasActiveRemoteData, remotePeriodRecords]);

  // Totales del período filtrado
  const periodStats = useMemo(() => {
    let totalBase = 0;
    let totalRetenido = 0;
    let countCM = 0;
    let countIIBB = 0;

    for (const r of filteredRecords) {
      totalBase += Number(r.baseImponible || 0);
      totalRetenido += Number(r.total || r.importeRetenido || 0);
      if (r.taxType === 'CM' || r.tipoImpuesto?.includes('Convenio')) {
        countCM += 1;
      } else {
        countIIBB += 1;
      }
    }

    return { totalBase, totalRetenido, countCM, countIIBB };
  }, [filteredRecords]);

  const previewLines = useMemo(() => {
    return filteredRecords.slice(0, 3).map((r) => buildDgrTxtLine(r));
  }, [filteredRecords]);

  const periodLabel =
    selectedMonth === 0
      ? `Año ${selectedYear} (Todos los meses)`
      : `${MONTH_NAMES[selectedMonth]} ${selectedYear}`;

  const handleFetchFromSheets = async () => {
    if (!googleSheetUrl || !googleSheetUrl.startsWith('http')) {
      onShowToast('Configura la URL de Google Apps Script primero', 'error');
      return;
    }

    setIsLoadingRemote(true);
    setRemoteNote('');
    try {
      const res = await fetchRetentionsByPeriodFromSheets(
        googleSheetUrl,
        selectedYear,
        selectedMonth
      );

      if (!res.supported) {
        setRemoteNote(
          'Tu Apps Script desplegado aún no tiene la consulta por período (getByPeriod). Podés exportar los registros locales o actualizar Code.gs desde "Código Script".'
        );
        onShowToast('Actualizá Code.gs para consultar meses completos desde Sheets', 'info');
        return;
      }

      setRemotePeriodRecords(res.retentions);
      setRemotePeriodKey(currentPeriodKey);
      setRemoteNote(
        res.retentions.length > 0
          ? `Se cargaron ${res.retentions.length} comprobante(s) de ${periodLabel} directo desde Google Sheets.`
          : `No se encontraron comprobantes en Google Sheets para ${periodLabel}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al consultar la planilla';
      setRemoteNote(msg);
      onShowToast('Error al consultar Google Sheets: ' + msg, 'error');
    } finally {
      setIsLoadingRemote(false);
    }
  };

  const handleDownloadTxt = () => {
    if (filteredRecords.length === 0) {
      onShowToast(`No hay retenciones para exportar en ${periodLabel}`, 'info');
      return;
    }

    const lines = filteredRecords.map((r) => buildDgrTxtLine(r));
    const txtContent = lines.join('\r\n');
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const periodSuffix =
      selectedMonth === 0
        ? `${selectedYear}_ANUAL`
        : `${selectedYear}_${String(selectedMonth).padStart(2, '0')}`;
    a.href = url;
    a.download = `RETENCIONES_DGR_SAN_JUAN_${periodSuffix}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    onClose();
    onShowToast(`Archivo TXT DGR de ${periodLabel} exportado (${lines.length} registros)`);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6 border border-slate-200 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-file-code text-emerald-600"></i>
            <h3 className="font-bold text-slate-800 text-sm">
              Exportar Archivo TXT para DGR San Juan
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600"
            aria-label="Cerrar modal TXT"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div className="py-4 space-y-4 text-xs">
          {/* SELECTOR DE MES Y AÑO */}
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-bold text-slate-700 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <i className="fa-regular fa-calendar text-bailac"></i>
                Período a Exportar
              </span>

              {googleSheetUrl && googleSheetUrl.startsWith('http') && (
                <button
                  type="button"
                  onClick={handleFetchFromSheets}
                  disabled={isLoadingRemote}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px] transition-colors disabled:opacity-60"
                  title="Consulta todas las filas del mes/año elegido directamente en Google Sheets"
                >
                  <i
                    className={`fa-solid ${
                      isLoadingRemote ? 'fa-circle-notch fa-spin' : 'fa-cloud-arrow-down'
                    }`}
                  ></i>
                  <span>
                    {isLoadingRemote ? 'Consultando Sheets...' : 'Traer período desde Sheets'}
                  </span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="txt-dgr-month"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  Mes
                </label>
                <select
                  id="txt-dgr-month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(parseInt(e.target.value, 10))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="txt-dgr-year"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  Año
                </label>
                <select
                  id="txt-dgr-year"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {remoteNote && (
              <div className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-600 flex items-start justify-between gap-2">
                <span>{remoteNote}</span>
                {onOpenGasCode && remoteNote.includes('Code.gs') && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenGasCode();
                    }}
                    className="shrink-0 text-bailac font-bold hover:underline"
                  >
                    Ver Code.gs
                  </button>
                )}
              </div>
            )}
          </div>

          {/* RESUMEN DEL PERÍODO */}
          <div
            className={`p-3.5 rounded-xl border leading-relaxed ${
              filteredRecords.length > 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <p className="font-bold flex items-center gap-1.5">
                <i
                  className={`fa-solid ${
                    filteredRecords.length > 0
                      ? 'fa-circle-check text-emerald-600'
                      : 'fa-triangle-exclamation text-amber-600'
                  }`}
                ></i>
                <span>
                  {filteredRecords.length > 0
                    ? `${filteredRecords.length} comprobante(s) en ${periodLabel}`
                    : `Sin comprobantes locales en ${periodLabel}`}
                </span>
              </p>

              {hasActiveRemoteData && (
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-600 text-white">
                  Sheets + Local
                </span>
              )}
            </div>

            {filteredRecords.length > 0 ? (
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-emerald-200/70 text-[11px]">
                <div>
                  <span className="text-emerald-800/80 block">Base Imponible</span>
                  <strong className="font-mono text-emerald-950">
                    {formatCurrency(periodStats.totalBase)}
                  </strong>
                </div>
                <div>
                  <span className="text-emerald-800/80 block">Total Retenido</span>
                  <strong className="font-mono text-emerald-950">
                    {formatCurrency(periodStats.totalRetenido)}
                  </strong>
                </div>
                <div>
                  <span className="text-emerald-800/80 block">Regímenes</span>
                  <strong className="text-emerald-950">
                    {periodStats.countCM} CM · {periodStats.countIIBB} LOC
                  </strong>
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-[11px] text-amber-900">
                <p>
                  No hay comprobantes en el historial local para <strong>{periodLabel}</strong>.
                  Podés elegir otro mes/año o presionar <strong>Traer período desde Sheets</strong>.
                </p>
                {latestAvailablePeriod &&
                  (latestAvailablePeriod.year !== selectedYear ||
                    latestAvailablePeriod.month !== selectedMonth) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedYear(latestAvailablePeriod.year);
                        setSelectedMonth(latestAvailablePeriod.month);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold hover:bg-amber-100 transition-colors"
                    >
                      <i className="fa-solid fa-clock-rotate-left"></i>
                      <span>
                        Ir al último período con datos ({MONTH_NAMES[latestAvailablePeriod.month]}{' '}
                        {latestAvailablePeriod.year})
                      </span>
                    </button>
                  )}
              </div>
            )}
          </div>

          {/* VISTA PREVIA DEL ARCHIVO TXT */}
          <div className="bg-slate-900 text-slate-300 p-3 rounded-xl font-mono text-[10px] space-y-1 overflow-x-auto">
            <div className="text-slate-400 flex items-center justify-between gap-2">
              <span>// Vista previa ancho fijo DGR ({periodLabel}):</span>
              {filteredRecords.length > 3 && (
                <span className="text-slate-500">Mostrando 3 de {filteredRecords.length}</span>
              )}
            </div>
            {previewLines.length > 0 ? (
              previewLines.map((line, idx) => (
                <div key={idx} className="text-emerald-400 whitespace-pre">
                  {line}
                </div>
              ))
            ) : (
              <div className="text-slate-500">Sin registros para previsualizar en este período.</div>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] text-slate-400 font-mono">
            RETENCIONES_DGR_SAN_JUAN_{selectedYear}
            {selectedMonth === 0 ? '_ANUAL' : `_${String(selectedMonth).padStart(2, '0')}`}.txt
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold text-xs"
            >
              Cerrar
            </button>
            <button
              type="button"
              onClick={handleDownloadTxt}
              disabled={filteredRecords.length === 0}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl font-bold text-xs shadow-md flex items-center gap-1.5"
            >
              <i className="fa-solid fa-download"></i>
              <span>Descargar TXT ({filteredRecords.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
