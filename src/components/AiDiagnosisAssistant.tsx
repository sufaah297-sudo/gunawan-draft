import { useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BrainCircuit,
  ClipboardCheck,
  RefreshCw,
  ShieldAlert,
  Stethoscope,
  X,
} from 'lucide-react';
import { formatDateTimeWib } from '../constants/panceng';

export interface AiVitalTrendItem {
  parameter: string;
  observation: string;
  status: 'normal' | 'perlu_perhatian' | 'waspada' | string;
}

export interface AiDifferentialDiagnosisItem {
  icd10Code: string;
  conditionName: string;
  displayEn?: string;
  likelihood: 'Tinggi' | 'Sedang' | 'Pertimbangkan' | string;
  reasoning: string;
}

export interface AiDiagnosisAnalysisResult {
  clinicalSummary: string;
  vitalTrends: AiVitalTrendItem[];
  differentialDiagnoses: AiDifferentialDiagnosisItem[];
  drugSafetyAlerts: string[];
  recommendedWorkupAndPlan: string[];
  redFlags: string[];
  disclaimer: string;
}

interface AiDiagnosisAssistantProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  analysis: AiDiagnosisAnalysisResult | null;
  analyzedVisitsCount: number;
  generatedAtIso: string | null;
  patientName: string;
  rmNumber: string;
  canApplyDiagnosis: boolean;
  hasUnlockedVisit: boolean;
  onRunAnalysis: (clinicalFocus?: string) => void;
  onApplyDiagnosis: (candidate: AiDifferentialDiagnosisItem) => void;
  onClose: () => void;
}

function getVitalStatusMeta(status: string): { label: string; textClass: string } {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'waspada') {
    return { label: 'Waspada', textClass: 'text-rose-700 font-semibold' };
  }
  if (normalized === 'perlu_perhatian') {
    return { label: 'Perlu Perhatian', textClass: 'text-amber-700 font-semibold' };
  }
  return { label: 'Normal', textClass: 'text-teal-700 font-semibold' };
}

function getLikelihoodMeta(likelihood: string): { label: string; textClass: string } {
  const normalized = likelihood.trim().toLowerCase();
  if (normalized === 'tinggi') {
    return { label: 'Prioritas Tinggi', textClass: 'text-teal-800 font-semibold' };
  }
  if (normalized === 'sedang') {
    return { label: 'Prioritas Sedang', textClass: 'text-slate-700 font-semibold' };
  }
  return { label: 'Pertimbangkan', textClass: 'text-slate-500 font-medium' };
}

export function AiDiagnosisAssistant({
  open,
  loading,
  error,
  analysis,
  analyzedVisitsCount,
  generatedAtIso,
  patientName,
  rmNumber,
  canApplyDiagnosis,
  hasUnlockedVisit,
  onRunAnalysis,
  onApplyDiagnosis,
  onClose,
}: AiDiagnosisAssistantProps) {
  const [focusInput, setFocusInput] = useState('');

  if (!open) return null;

  const generatedAtDate = generatedAtIso ? new Date(generatedAtIso) : null;

  const handleFocusSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    onRunAnalysis(focusInput.trim());
  };

  return (
    <section
      aria-label="Asisten Analisa Diagnosa Klinis"
      className="no-print bg-slate-50/70 border border-slate-200 rounded-2xl p-4 sm:p-5 lg:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <BrainCircuit className="w-4 h-4" />
            </div>
            <h5 className="text-sm sm:text-base font-bold text-slate-900 truncate">
              Asisten Analisa Diagnosa Klinis
            </h5>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            <span>{rmNumber}</span>
            <span aria-hidden="true"> · </span>
            <span>{patientName}</span>
            {analyzedVisitsCount > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{analyzedVisitsCount} kunjungan dianalisa</span>
              </>
            )}
            {generatedAtDate && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{formatDateTimeWib(generatedAtDate)}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => onRunAnalysis(focusInput.trim())}
            className="min-h-[36px] px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-60 border border-slate-300 text-slate-800 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Menganalisa...' : 'Analisa Ulang'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel analisa AI"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Optional Doctor Focus Query */}
      <form onSubmit={handleFocusSubmit} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <input
          type="text"
          maxLength={280}
          value={focusInput}
          onChange={(e) => setFocusInput(e.target.value)}
          placeholder="Pertanyaan klinis khusus (opsional), misal: evaluasi kontrol gula & risiko neuropati..."
          className="flex-1 min-h-[40px] px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
        />
        <button
          type="submit"
          disabled={loading}
          className="min-h-[40px] px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Stethoscope className="w-3.5 h-3.5" />
          <span>{loading ? 'Memproses...' : 'Analisa Fokus Ini'}</span>
        </button>
      </form>

      {/* Loading Skeleton State */}
      {loading && (
        <div className="space-y-4 py-2 animate-pulse" aria-busy="true">
          <div className="space-y-2">
            <div className="h-3.5 w-40 bg-slate-200 rounded" />
            <div className="h-3 w-full bg-slate-200 rounded" />
            <div className="h-3 w-5/6 bg-slate-200 rounded" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="h-20 bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="h-3 w-32 bg-slate-200 rounded" />
              <div className="h-3 w-4/5 bg-slate-200 rounded" />
            </div>
            <div className="h-20 bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="h-3 w-36 bg-slate-200 rounded" />
              <div className="h-3 w-3/4 bg-slate-200 rounded" />
            </div>
          </div>
          <div className="h-24 bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
            <div className="h-3 w-48 bg-slate-200 rounded" />
            <div className="h-3 w-full bg-slate-200 rounded" />
            <div className="h-3 w-2/3 bg-slate-200 rounded" />
          </div>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-900">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">Analisa AI tidak dapat diselesaikan</p>
              <p className="leading-relaxed">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onRunAnalysis(focusInput.trim())}
            className="min-h-[36px] px-3.5 py-1.5 bg-white hover:bg-rose-100 border border-rose-300 text-rose-800 text-xs font-semibold rounded-xl whitespace-nowrap shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Populated Analysis Result */}
      {!loading && !error && analysis && (
        <div className="space-y-5">
          {/* 1. Ringkasan Pola Klinis */}
          <div className="space-y-1.5">
            <h6 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-teal-700" />
              <span>Ringkasan Pola Klinis &amp; Progres Riwayat</span>
            </h6>
            <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed">
              {analysis.clinicalSummary}
            </p>
          </div>

          {/* 2. Tren Tanda Vital & Lab */}
          {analysis.vitalTrends?.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <h6 className="text-xs font-bold text-slate-900">
                Tren Tanda Vital &amp; Parameter Klinis
              </h6>
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {analysis.vitalTrends.map((trend, idx) => {
                  const statusMeta = getVitalStatusMeta(trend.status);
                  return (
                    <div
                      key={`${trend.parameter}-${idx}`}
                      className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900">
                          {trend.parameter}:
                        </span>{' '}
                        <span className="font-mono text-slate-700 tabular-nums">
                          {trend.observation}
                        </span>
                      </div>
                      <span className={`text-[11px] whitespace-nowrap shrink-0 ${statusMeta.textClass}`}>
                        {statusMeta.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Kandidat Diagnosa Banding & ICD-10 */}
          {analysis.differentialDiagnoses?.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h6 className="text-xs font-bold text-slate-900">
                  Kandidat Diagnosa &amp; Kode ICD-10
                </h6>
                <span className="text-[11px] text-slate-500">
                  Klik &ldquo;Pakai ke Diagnosa&rdquo; untuk mengisi form ICD-10
                </span>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {analysis.differentialDiagnoses.map((item, idx) => {
                  const priority = getLikelihoodMeta(item.likelihood);
                  return (
                    <div
                      key={`${item.icd10Code}-${idx}`}
                      className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="font-mono text-xs font-bold text-teal-800 tabular-nums">
                            [{item.icd10Code || '—'}]
                          </span>
                          <span className="text-xs sm:text-[13px] font-bold text-slate-900">
                            {item.conditionName}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className={`text-[11px] ${priority.textClass}`}>
                            {priority.label}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {item.reasoning}
                        </p>
                      </div>

                      {canApplyDiagnosis && (
                        <button
                          type="button"
                          onClick={() => onApplyDiagnosis(item)}
                          disabled={!hasUnlockedVisit}
                          title={
                            hasUnlockedVisit
                              ? 'Salin kode & diagnosa ini ke form Tambah/Ubah Diagnosa'
                              : 'Semua kunjungan pasien ini sudah dikunci permanen'
                          }
                          className="min-h-[34px] px-3 py-1.5 bg-teal-50 hover:bg-teal-100 disabled:opacity-50 border border-teal-200 text-teal-800 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <span>Pakai ke Diagnosa</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. Keamanan Obat, Tindak Lanjut & Tanda Bahaya */}
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <h6 className="font-bold text-slate-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                  <span>Keamanan Obat &amp; Riwayat Alergi</span>
                </h6>
                <ul className="space-y-1 text-slate-700 leading-relaxed list-disc pl-4">
                  {(analysis.drugSafetyAlerts?.length > 0
                    ? analysis.drugSafetyAlerts
                    : ['Tidak ada interaksi atau kontraindikasi khusus yang terdeteksi dari data riwayat.']
                  ).map((alert, i) => (
                    <li key={i}>{alert}</li>
                  ))}
                </ul>
              </div>

              {analysis.redFlags?.length > 0 && (
                <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                  <h6 className="font-bold text-rose-900 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-700" />
                    <span>Tanda Bahaya yang Perlu Dipantau</span>
                  </h6>
                  <ul className="space-y-1 text-rose-900 leading-relaxed list-disc pl-4">
                    {analysis.redFlags.map((flag, i) => (
                      <li key={i}>{flag}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <h6 className="font-bold text-slate-900 flex items-center gap-1.5">
                <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" />
                <span>Saran Pemeriksaan &amp; Tindak Lanjut</span>
              </h6>
              <ul className="space-y-1 text-slate-700 leading-relaxed list-disc pl-4">
                {(analysis.recommendedWorkupAndPlan?.length > 0
                  ? analysis.recommendedWorkupAndPlan
                  : ['Lanjutkan pemantauan tanda vital berkala dan kepatuhan terapi pasien.']
                ).map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Clinical Disclaimer Footer */}
          <p className="pt-3 border-t border-slate-200 text-[11px] text-slate-500 leading-relaxed">
            {analysis.disclaimer ||
              'Analisa ini disusun sebagai alat bantu pendukung keputusan klinis. Penetapan diagnosa akhir, tindakan medis, dan peresepan obat sepenuhnya menjadi kewenangan dan tanggung jawab dokter pemeriksa.'}
          </p>
        </div>
      )}
    </section>
  );
}
