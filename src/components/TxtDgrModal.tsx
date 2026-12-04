import React, { useEffect, useMemo, useState } from 'react';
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

interface DgrRowFields {
  razonSocial: string; // 1. max 80
  cuit: string;        // 2. max 13 (con guiones, o "0" si sin dato)
  domicilio: string;   // 3. max 120
  nroIIBB: string;     // 4. max 16 (con guiones, blanco si no inscripto)
  certificado: string; // 5. max 30
  fecha: string;       // 6. DD/MM/AAAA (10)
  baseImponible: string; // 7. (15,2) punto decimal
  alicuota: string;      // 8. (15,2) punto decimal
  importeRetenido: string; // 9. (15,2) punto decimal
  usoDgr: string;        // 10. 0.00
}

function cleanTsvText(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatCuitWithDashes(raw?: string): string {
  const cleaned = cleanTsvText(raw, 20);
  if (!cleaned || cleaned === '0' || /^s\/d$/i.test(cleaned) || /^n\/a$/i.test(cleaned)) {
    return '0';
  }
  const digits = cleaned.replace(/[^0-9]/g, '');
  if (!digits) return '0';
  if (digits.length === 11) {
    return `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10, 11)}`;
  }
  return cleaned.slice(0, 13);
}

function formatIIBBValue(
  rawIIBB: string | undefined,
  formattedCuit: string,
  dateStr: string | undefined,
  fallbackCuitIfEmpty: boolean
): string {
  const cleaned = cleanTsvText(rawIIBB, 20);
  const isEmpty =
    !cleaned || cleaned === '-' || /^s\/d$/i.test(cleaned) || /^n\/a$/i.test(cleaned);

  if (isEmpty) {
    if (!fallbackCuitIfEmpty || formattedCuit === '0') return '';
    const ym = extractYearMonth(dateStr);
    if (!ym || ym.year >= 2023) {
      return formattedCuit.slice(0, 16);
    }
    return '';
  }

  // Si está cargado solo con 11 dígitos sin guiones, formatear XX-XXXXXXXX-X
  const onlyDigits = cleaned.replace(/[^0-9]/g, '');
  if (cleaned === onlyDigits && onlyDigits.length === 11) {
    return `${onlyDigits.slice(0, 2)}-${onlyDigits.slice(2, 10)}-${onlyDigits.slice(10, 11)}`;
  }

  return cleaned.slice(0, 16);
}

function buildDgrRowFields(
  r: RetentionRecord,
  options: { fallbackCuitForIIBB: boolean; numericCertOnly: boolean }
): DgrRowFields {
  const dateRaw = r.date || r.fecha;
  const razonSocial = cleanTsvText(r.razonSocial, 80);
  const cuit = formatCuitWithDashes(r.cuit);
  const domicilio = cleanTsvText(r.domicilio || 'San Juan', 120);
  const nroIIBB = formatIIBBValue(r.nroIIBB, cuit, dateRaw, options.fallbackCuitForIIBB);

  const rawCert = cleanTsvText(r.retentionNumber || r.numeroFormateado || r.id, 30);
  let certificado = rawCert;
  if (options.numericCertOnly) {
    const digitsOnly = rawCert.replace(/[^0-9]/g, '');
    const parsed = parseInt(digitsOnly, 10);
    certificado = !isNaN(parsed) && parsed > 0 ? String(parsed) : digitsOnly || String(r.id);
  }
  certificado = certificado.slice(0, 30);

  const fecha = formatDateDDMMYYYY(dateRaw);
  const baseNum = Number(r.baseImponible || 0);
  const aliNum = Number(r.alicuota || 0);
  const totNum = Number(r.total ?? r.importeRetenido ?? 0);

  return {
    razonSocial,
    cuit,
    domicilio,
    nroIIBB,
    certificado,
    fecha,
    baseImponible: (isNaN(baseNum) ? 0 : baseNum).toFixed(2),
    alicuota: (isNaN(aliNum) ? 0 : aliNum).toFixed(2),
    importeRetenido: (isNaN(totNum) ? 0 : totNum).toFixed(2),
    usoDgr: '0.00'
  };
}

function serializeDgrTsvLine(fields: DgrRowFields): string {
  return [
    fields.razonSocial,
    fields.cuit,
    fields.domicilio,
    fields.nroIIBB,
    fields.certificado,
    fields.fecha,
    fields.baseImponible,
    fields.alicuota,
    fields.importeRetenido,
    fields.usoDgr
  ].join('\t');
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
  const [fallbackCuitForIIBB, setFallbackCuitForIIBB] = useState<boolean>(true);
  const [numericCertOnly, setNumericCertOnly] = useState<boolean>(false);
  const [previewMode, setPreviewMode] = useState<'table' | 'raw'>('table');

  const [remotePeriodRecords, setRemotePeriodRecords] = useState<RetentionRecord[] | null>(null);
  const [remotePeriodKey, setRemotePeriodKey] = useState<string>('');
  const [isLoadingRemote, setIsLoadingRemote] = useState(false);
  const [remoteNote, setRemoteNote] = useState<string>('');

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

  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear, currentYear - 1, currentYear - 2]);
    for (const r of retentions) {
      const ym = extractYearMonth(r.date || r.fecha);
      if (ym) years.add(ym.year);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [retentions, currentYear]);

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

    return Array.from(byCertNumber.values()).sort((a, b) => {
      const ymA = extractYearMonth(a.date || a.fecha);
      const ymB = extractYearMonth(b.date || b.fecha);
      const keyA = ymA ? ymA.year * 10000 + ymA.month * 100 + ymA.day : 0;
      const keyB = ymB ? ymB.year * 10000 + ymB.month * 100 + ymB.day : 0;
      if (keyA !== keyB) return keyA - keyB;
      return (a.id || 0) - (b.id || 0);
    });
  }, [retentions, selectedYear, selectedMonth, hasActiveRemoteData, remotePeriodRecords]);

  const formattedRows = useMemo(
    () =>
      filteredRecords.map((r) =>
        buildDgrRowFields(r, { fallbackCuitForIIBB, numericCertOnly })
      ),
    [filteredRecords, fallbackCuitForIIBB, numericCertOnly]
  );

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

  const previewRows = useMemo(() => formattedRows.slice(0, 4), [formattedRows]);
  const previewRawLines = useMemo(
    () => previewRows.map((row) => serializeDgrTsvLine(row)),
    [previewRows]
  );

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
    if (formattedRows.length === 0) {
      onShowToast(`No hay retenciones para exportar en ${periodLabel}`, 'info');
      return;
    }

    const lines = formattedRows.map((row) => serializeDgrTsvLine(row));
    const txtContent = lines.join('\r\n') + '\r\n';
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
    onShowToast(`TXT DGR San Juan de ${periodLabel} exportado (${lines.length} registros)`);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full p-6 border border-slate-200 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-file-code text-emerald-600"></i>
            <div>
              <h3 className="font-bold text-slate-800 text-sm">
                Exportar Archivo TXT para DDJJ · DGR San Juan
              </h3>
              <p className="text-[11px] text-slate-500">
                Formato oficial delimitado por tabulaciones (10 campos · sin encabezado)
              </p>
            </div>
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

            {/* OPCIONES DE FORMATO SEGÚN INSTRUCTIVO */}
            <div className="pt-2 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-600">
              <label className="flex items-start gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={fallbackCuitForIIBB}
                  onChange={(e) => setFallbackCuitForIIBB(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  Si falta N° IIBB, completar con el CUIT{' '}
                  <span className="text-slate-400">(Criterio DGR 2023+)</span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={numericCertOnly}
                  onChange={(e) => setNumericCertOnly(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  N° Certificado solo numérico{' '}
                  <span className="text-slate-400">(ej: 2948 en vez de RET-002948)</span>
                </span>
              </label>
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

          {/* VISTA PREVIA DE LAS 10 COLUMNAS DGR */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                Vista Previa (10 columnas · Delimitado por tabulaciones)
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPreviewMode('table')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    previewMode === 'table'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Columnas
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('raw')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    previewMode === 'raw'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  TXT Crudo
                </button>
              </div>
            </div>

            {previewMode === 'table' ? (
              <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
                <table className="w-full text-[10px] border-collapse">
                  <thead className="bg-slate-800 text-slate-200">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">1. Razón Social</th>
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">2. CUIT</th>
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">3. Domicilio</th>
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">4. N° IIBB</th>
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">5. Certif.</th>
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">6. Fecha</th>
                      <th className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">7. Base Imp.</th>
                      <th className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">8. Alíc.</th>
                      <th className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">9. Retenido</th>
                      <th className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">10. Uso DGR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {previewRows.length > 0 ? (
                      previewRows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="px-2 py-1.5 font-sans font-medium text-slate-800 max-w-[140px] truncate" title={row.razonSocial}>
                            {row.razonSocial}
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap text-slate-700">{row.cuit}</td>
                          <td className="px-2 py-1.5 font-sans text-slate-600 max-w-[130px] truncate" title={row.domicilio}>
                            {row.domicilio}
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap text-slate-700">
                            {row.nroIIBB || <span className="text-slate-300 italic">(blanco)</span>}
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap text-slate-800 font-semibold">{row.certificado}</td>
                          <td className="px-2 py-1.5 whitespace-nowrap text-slate-700">{row.fecha}</td>
                          <td className="px-2 py-1.5 text-right whitespace-nowrap text-slate-700">{row.baseImponible}</td>
                          <td className="px-2 py-1.5 text-right whitespace-nowrap text-slate-700">{row.alicuota}</td>
                          <td className="px-2 py-1.5 text-right whitespace-nowrap font-bold text-emerald-700">{row.importeRetenido}</td>
                          <td className="px-2 py-1.5 text-right whitespace-nowrap text-slate-400">{row.usoDgr}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={10} className="px-3 py-4 text-center text-slate-400 font-sans">
                          Sin registros para previsualizar en este período.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                {formattedRows.length > 4 && (
                  <div className="px-3 py-1 bg-slate-50 border-t border-slate-100 text-[10px] text-slate-500">
                    Mostrando 4 de {formattedRows.length} registros del período.
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-slate-900 text-slate-300 p-3 rounded-xl font-mono text-[10px] space-y-1 overflow-x-auto">
                <div className="text-slate-400 flex items-center justify-between gap-2">
                  <span>// Vista previa TXT delimitado por TAB (\t) ({periodLabel}):</span>
                  {formattedRows.length > 4 && (
                    <span className="text-slate-500">Mostrando 4 de {formattedRows.length}</span>
                  )}
                </div>
                {previewRawLines.length > 0 ? (
                  previewRawLines.map((line, idx) => (
                    <div key={idx} className="text-emerald-400 whitespace-pre">
                      {line}
                    </div>
                  ))
                ) : (
                  <div className="text-slate-500">
                    Sin registros para previsualizar en este período.
                  </div>
                )}
              </div>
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
              disabled={formattedRows.length === 0}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl font-bold text-xs shadow-md flex items-center gap-1.5"
            >
              <i className="fa-solid fa-download"></i>
              <span>Descargar TXT ({formattedRows.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
