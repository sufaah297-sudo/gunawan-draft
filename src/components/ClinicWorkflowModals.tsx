import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Banknote,
  Check,
  FileCheck2,
  FileText,
  History,
  Lock,
  Pill,
  Plus,
  Printer,
  Save,
  Search,
  Star,
  Stethoscope,
  X,
} from 'lucide-react';
import type { MedicalLetterType } from './MedicalLetterModal';
import {
  calculateAgeYears,
  calculateBmi,
} from '../constants/emr';
import { useIcd10Search } from '../hooks/useIcd10Search';
import {
  DEFAULT_CLINIC_PROFILE,
  formatDateTimeWib,
  formatQueueNumber,
  formatRupiah,
  formatSessionDateShort,
} from '../constants/panceng';
import {
  MAX_ALLERGIES_LENGTH,
  MAX_ANAMNESIS_LENGTH,
  MAX_BLOOD_PRESSURE_LENGTH,
  MAX_BLOOD_SUGAR_LENGTH,
  MAX_BODY_TEMP_LENGTH,
  MAX_CHRONIC_CONDITIONS_LENGTH,
  MAX_DOCTOR_DIAGNOSIS_LENGTH,
  MAX_EXAM_NOTE_LENGTH,
  MAX_FOLLOW_UP_NOTE_LENGTH,
  MAX_HEART_RATE_LENGTH,
  MAX_HEIGHT_CM_LENGTH,
  MAX_ICD10_CODE_LENGTH,
  MAX_ICD10_DISPLAY_EN_LENGTH,
  MAX_ICD10_NAME_LENGTH,
  MAX_MEDICAL_ACTION_LENGTH,
  MAX_PHARMACY_NOTE_LENGTH,
  MAX_PRESCRIPTION_LENGTH,
  MAX_RESPIRATORY_RATE_LENGTH,
  MAX_SECONDARY_DIAGNOSES,
  MAX_SPO2_LENGTH,
  MAX_WEIGHT_KG_LENGTH,
  type ClinicProfile,
  type PatientEmrProfile,
  type PatientRegistration,
  type RegistrationStatus,
  type SecondaryDiagnosisItem,
  type StaffRole,
} from '../types/queue';

export type ActiveModalStage = 'nurse' | 'doctor' | 'pharmacy';

interface ModalFeedback {
  type: 'success' | 'error';
  text: string;
}

export interface NurseSavePayload {
  anamnesis: string;
  bloodPressure: string;
  bodyTemperature: string;
  bloodSugar: string;
  heartRate: string;
  respiratoryRate: string;
  spo2: string;
  weightKg: string;
  heightCm: string;
  examinationNote: string;
  allergies?: string;
  chronicConditions?: string;
}

export interface DoctorSavePayload {
  icd10Code: string;
  icd10Name: string;
  icd10DisplayEn?: string;
  secondaryDiagnoses?: SecondaryDiagnosisItem[];
  doctorDiagnosis: string;
  medicalAction: string;
  prescription: string;
  followUpNote: string;
  anamnesis?: string;
  bloodPressure?: string;
  bodyTemperature?: string;
  bloodSugar?: string;
  heartRate?: string;
  respiratoryRate?: string;
  spo2?: string;
  weightKg?: string;
  heightCm?: string;
  examinationNote?: string;
  includeVitals: boolean;
  lockRecord?: boolean;
  allergies?: string;
  chronicConditions?: string;
}

interface ClinicWorkflowModalsProps {
  activeRole: StaffRole;
  modalTarget: PatientRegistration | null;
  modalStage: ActiveModalStage | null;
  emrProfile: PatientEmrProfile | null;
  onCloseModal: () => void;
  modalBusy: boolean;
  modalFeedback: ModalFeedback | null;
  onSaveNurse: (
    target: PatientRegistration,
    values: NurseSavePayload,
    advanceToReadyDoctor: boolean
  ) => Promise<void>;
  onSaveDoctor: (
    target: PatientRegistration,
    values: DoctorSavePayload,
    advanceToPharmacy: boolean
  ) => Promise<void>;
  onSavePharmacy: (
    target: PatientRegistration,
    values: {
      totalPayment: number;
      pharmacyNote: string;
    },
    markPaidAndServed: boolean
  ) => Promise<void>;
  historyTargetPatient: PatientRegistration | null;
  historyEmrProfile: PatientEmrProfile | null;
  onOpenHistory: (patient: PatientRegistration) => void;
  onCloseHistory: () => void;
  onOpenStageFromHistory: (patient: PatientRegistration, stage: ActiveModalStage) => void;
  patientHistoryRows: PatientRegistration[];
  loadingHistory: boolean;
  canEditSelectedDateRow: (id: string) => boolean;
  statusLabels: Record<RegistrationStatus, string>;
  statusClasses: Record<RegistrationStatus, string>;
  currentDoctorSip?: string;
  clinicProfile?: ClinicProfile;
  onOpenMedicalLetter?: (visit: PatientRegistration, type: MedicalLetterType) => void;
}

export function ClinicWorkflowModals({
  activeRole,
  modalTarget,
  modalStage,
  emrProfile,
  onCloseModal,
  modalBusy,
  modalFeedback,
  onSaveNurse,
  onSaveDoctor,
  onSavePharmacy,
  historyTargetPatient,
  historyEmrProfile,
  onOpenHistory,
  onCloseHistory,
  onOpenStageFromHistory,
  patientHistoryRows,
  loadingHistory,
  canEditSelectedDateRow,
  statusLabels,
  statusClasses,
  currentDoctorSip = '',
  clinicProfile = DEFAULT_CLINIC_PROFILE,
  onOpenMedicalLetter,
}: ClinicWorkflowModalsProps) {
  // Subjective + Objective (Nurse / Vitals)
  const [anamnesis, setAnamnesis] = useState('');
  const [bp, setBp] = useState('');
  const [temp, setTemp] = useState('');
  const [sugar, setSugar] = useState('');
  const [heartRate, setHeartRate] = useState('');
  const [respRate, setRespRate] = useState('');
  const [spo2, setSpo2] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [nurseNote, setNurseNote] = useState('');

  // Allergy & Chronic quick-edit in Nurse/Doctor
  const [editingAlerts, setEditingAlerts] = useState(false);
  const [allergiesDraft, setAllergiesDraft] = useState('');
  const [chronicDraft, setChronicDraft] = useState('');

  // Assessment + Plan (Doctor)
  const [icd10Search, setIcd10Search] = useState('');
  const [icd10Category, setIcd10Category] = useState<string>('Semua');
  const [icd10Code, setIcd10Code] = useState('');
  const [icd10Name, setIcd10Name] = useState('');
  const [icd10DisplayEn, setIcd10DisplayEn] = useState('');
  const [secondaryDiagnoses, setSecondaryDiagnoses] = useState<SecondaryDiagnosisItem[]>([]);
  const [icdPickMode, setIcdPickMode] = useState<'primary' | 'secondary'>('primary');
  const [showIcdPicker, setShowIcdPicker] = useState(false);
  const [doctorDiagnosis, setDoctorDiagnosis] = useState('');
  const [medicalAction, setMedicalAction] = useState('');
  const [prescription, setPrescription] = useState('');
  const [followUpNote, setFollowUpNote] = useState('');
  const [editVitalsInDoctor, setEditVitalsInDoctor] = useState(false);

  // Pharmacy
  const [paymentDigits, setPaymentDigits] = useState('');
  const [pharmacyNote, setPharmacyNote] = useState('');

  // Print preview state (for Pharmacy receipt or EMR History summary)
  const [printMode, setPrintMode] = useState<'none' | 'pharmacy' | 'history'>('none');

  useEffect(() => {
    if (!modalTarget || !modalStage) return;
    setAnamnesis(modalTarget.anamnesis || '');
    setBp(modalTarget.bloodPressure || '');
    setTemp(modalTarget.bodyTemperature || '');
    setSugar(modalTarget.bloodSugar || '');
    setHeartRate(modalTarget.heartRate || '');
    setRespRate(modalTarget.respiratoryRate || '');
    setSpo2(modalTarget.spo2 || '');
    setWeightKg(modalTarget.weightKg || '');
    setHeightCm(modalTarget.heightCm || '');
    setNurseNote(modalTarget.examinationNote || '');

    setEditingAlerts(false);
    setAllergiesDraft(emrProfile?.allergies || '');
    setChronicDraft(emrProfile?.chronicConditions || '');

    setIcd10Code(modalTarget.icd10Code || '');
    setIcd10Name(modalTarget.icd10Name || '');
    setIcd10DisplayEn(modalTarget.icd10DisplayEn || '');
    setSecondaryDiagnoses(
      Array.isArray(modalTarget.secondaryDiagnoses)
        ? modalTarget.secondaryDiagnoses.slice(0, MAX_SECONDARY_DIAGNOSES)
        : []
    );
    setIcdPickMode('primary');
    setIcd10Search('');
    setIcd10Category('Semua');
    setShowIcdPicker(false);
    setDoctorDiagnosis(modalTarget.doctorDiagnosis || '');
    setMedicalAction(modalTarget.medicalAction || '');
    setPrescription(modalTarget.prescription || '');
    setFollowUpNote(modalTarget.followUpNote || '');
    setEditVitalsInDoctor(false);

    setPaymentDigits(
      modalTarget.totalPayment !== null && modalTarget.totalPayment !== undefined
        ? String(modalTarget.totalPayment)
        : ''
    );
    setPharmacyNote(modalTarget.pharmacyNote || '');
    setPrintMode('none');
  }, [modalTarget, modalStage, emrProfile]);

  const {
    items: icd10Items,
    totalMatches: icd10TotalMatches,
    totalCatalogCount,
    categories: icd10Categories,
    searching: icd10Searching,
    isServerBacked: icd10ServerBacked,
    favoriteCodeSet,
    toggleFavorite,
    quickPickItems,
  } = useIcd10Search({
    query: icd10Search,
    category: icd10Category,
    limit: 40,
    enabled: Boolean(modalTarget && modalStage === 'doctor' && showIcdPicker),
  });

  const handleSelectIcd10Item = (item: {
    code: string;
    name: string;
    displayEn?: string;
  }) => {
    const cleanCode = item.code.trim().toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH);
    const cleanName = item.name.trim().slice(0, MAX_ICD10_NAME_LENGTH);
    const cleanEn = (item.displayEn || '').trim().slice(0, MAX_ICD10_DISPLAY_EN_LENGTH);

    if (icdPickMode === 'secondary') {
      if (cleanCode && cleanCode !== icd10Code.trim().toUpperCase()) {
        setSecondaryDiagnoses((prev) => {
          if (prev.some((row) => row.code.toUpperCase() === cleanCode)) return prev;
          if (prev.length >= MAX_SECONDARY_DIAGNOSES) return prev;
          return [
            ...prev,
            {
              code: cleanCode,
              name: cleanName || cleanCode,
              ...(cleanEn ? { displayEn: cleanEn } : {}),
            },
          ];
        });
      }
      setShowIcdPicker(false);
      setIcdPickMode('primary');
      return;
    }

    setIcd10Code(cleanCode);
    setIcd10Name(cleanName);
    setIcd10DisplayEn(cleanEn);
    if (!doctorDiagnosis.trim()) {
      setDoctorDiagnosis(cleanName);
    }
    setShowIcdPicker(false);
  };

  const liveBmi = useMemo(() => calculateBmi(weightKg, heightCm), [weightKg, heightCm]);
  const patientAge = calculateAgeYears(emrProfile?.birthDate);
  const historyAge = calculateAgeYears(historyEmrProfile?.birthDate);

  const previousVisits = modalTarget
    ? patientHistoryRows.filter((h) => h.id !== modalTarget.id)
    : [];
  const latestPrevious =
    previousVisits.find(
      (v) =>
        v.bloodPressure ||
        v.bodyTemperature ||
        v.bloodSugar ||
        v.examinationNote ||
        v.doctorDiagnosis ||
        v.icd10Code ||
        v.prescription
    ) ?? previousVisits[0];

  const parsedPayment = (() => {
    const cleaned = paymentDigits.replace(/\D/g, '');
    if (!cleaned) return 0;
    const n = Number.parseInt(cleaned, 10);
    return Number.isNaN(n) ? 0 : Math.min(100000000, Math.max(0, n));
  })();

  const defaultStageForRole: ActiveModalStage =
    activeRole === 'dokter' ? 'doctor' : activeRole === 'apoteker' ? 'pharmacy' : 'nurse';

  const activeRmNumber = emrProfile?.rmNumber || modalTarget?.rmNumber || '';
  const hasAllergyAlert = Boolean(emrProfile?.allergies?.trim());
  const hasChronicAlert = Boolean(emrProfile?.chronicConditions?.trim());
  const isTargetLocked = Boolean(modalTarget?.isLocked);

  const triggerPrint = (mode: 'pharmacy' | 'history') => {
    setPrintMode(mode);
    window.setTimeout(() => {
      window.print();
    }, 120);
  };

  return (
    <>
      {modalTarget && modalStage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="workflow-modal-title"
          onClick={() => {
            if (!modalBusy) onCloseModal();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-2xl lg:max-w-3xl xl:max-w-4xl bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto p-5 sm:p-6 lg:p-7 space-y-4 lg:space-y-5 print:hidden"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-teal-700">
                  {modalStage === 'nurse' && <Activity className="w-4 h-4 shrink-0" />}
                  {modalStage === 'doctor' && <Stethoscope className="w-4 h-4 shrink-0" />}
                  {modalStage === 'pharmacy' && <Pill className="w-4 h-4 shrink-0" />}
                  <span className="text-xs font-bold uppercase tracking-wide">
                    {modalStage === 'nurse'
                      ? 'SOAP Suster · Anamnesis (S) & Tanda Vital (O)'
                      : modalStage === 'doctor'
                        ? 'SOAP Dokter · Diagnosa ICD-10 (A) & Terapi (P)'
                        : 'Apotek · Verifikasi Alergi, Obat & Pembayaran'}
                  </span>
                </div>
                <h3
                  id="workflow-modal-title"
                  className="text-base sm:text-lg font-bold text-slate-900"
                >
                  No. {formatQueueNumber(modalTarget.queueNumber)} · {modalTarget.patientName}
                    {activeRmNumber ? (
                    <span className="ml-2 font-mono text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md align-middle">
                      {activeRmNumber}
                    </span>
                  ) : null}
                  {isTargetLocked && (
                    <span className="ml-2 font-sans text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-md align-middle inline-flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      Terkunci Permanen
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  Desa {modalTarget.village}
                  {modalTarget.gender ? ` · ${modalTarget.gender}` : ''}
                  {patientAge !== null ? ` · ${patientAge} thn` : ''}
                  {emrProfile?.bloodType && emrProfile.bloodType !== '-'
                    ? ` · Gol. Darah ${emrProfile.bloodType}`
                    : ''}
                  {emrProfile?.insuranceType ? ` · ${emrProfile.insuranceType}` : ''}
                  {modalTarget.phone ? ` · ${modalTarget.phone}` : ''}
                </p>
                <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  <span>Daftar: {formatDateTimeWib(modalTarget.createdAt)}</span>
                  {modalTarget.examinedAt && (
                    <span className="text-sky-700 font-medium">
                      · Cek suster: {formatDateTimeWib(modalTarget.examinedAt)}
                    </span>
                  )}
                  {modalTarget.doctorExaminedAt && (
                    <span className="text-teal-700 font-medium">
                      · Cek dokter: {formatDateTimeWib(modalTarget.doctorExaminedAt)}
                    </span>
                  )}
                  {(modalTarget.doctorSip || (modalStage === 'doctor' && currentDoctorSip)) && (
                    <span className="font-mono text-slate-600">
                      · SIP: {modalTarget.doctorSip || currentDoctorSip}
                    </span>
                  )}
                </p>
              </div>

              <button
                type="button"
                aria-label="Tutup pop-up"
                disabled={modalBusy}
                onClick={onCloseModal}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isTargetLocked && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2">
                <Lock className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold">Rekam Medis Terkunci Permanen</p>
                  <p className="leading-relaxed">
                    Catatan pemeriksaan ini telah dikunci oleh{' '}
                    <strong>{modalTarget.lockedByName || 'Petugas Klinik'}</strong>
                    {modalTarget.lockedAt ? ` pada ${formatDateTimeWib(modalTarget.lockedAt)}` : ''} dan
                    tidak dapat diubah lagi. Anda tetap dapat mencetak struk atau menerbitkan Surat Sakit/Rujukan.
                  </p>
                </div>
              </div>
            )}

            {/* Clinical Safety Banner: Allergies & Chronic Conditions */}
            {(hasAllergyAlert || hasChronicAlert || modalStage === 'nurse' || modalStage === 'doctor') && (
              <div
                className={`rounded-xl px-3.5 py-2.5 border space-y-2 ${
                  hasAllergyAlert
                    ? 'bg-rose-50 border-rose-200 text-rose-950'
                    : hasChronicAlert
                      ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 text-xs">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        hasAllergyAlert
                          ? 'text-rose-700'
                          : hasChronicAlert
                            ? 'text-amber-700'
                            : 'text-slate-400'
                      }`}
                    />
                    <div className="space-y-0.5">
                      <p>
                        <strong className="font-semibold">Alergi Obat/Makanan:</strong>{' '}
                        {emrProfile?.allergies?.trim() || 'Tidak ada catatan alergi'}
                      </p>
                      <p>
                        <strong className="font-semibold">Riwayat Penyakit Kronis:</strong>{' '}
                        {emrProfile?.chronicConditions?.trim() || 'Tidak ada catatan kronis'}
                      </p>
                    </div>
                  </div>
                  {!isTargetLocked && (modalStage === 'nurse' || modalStage === 'doctor') && (
                    <button
                      type="button"
                      onClick={() => setEditingAlerts((p) => !p)}
                      className="text-[11px] font-semibold text-teal-800 hover:underline shrink-0 whitespace-nowrap"
                    >
                      {editingAlerts ? 'Tutup Edit' : 'Ubah Alergi/Riwayat'}
                    </button>
                  )}
                </div>

                {editingAlerts && (modalStage === 'nurse' || modalStage === 'doctor') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1.5 border-t border-black/10">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">
                        Alergi Obat / Makanan
                      </label>
                      <input
                        type="text"
                        maxLength={MAX_ALLERGIES_LENGTH}
                        value={allergiesDraft}
                        onChange={(e) => setAllergiesDraft(e.target.value)}
                        placeholder="Misal: Amoxicillin, Udang"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">
                        Penyakit Penyerta / Kronis
                      </label>
                      <input
                        type="text"
                        maxLength={MAX_CHRONIC_CONDITIONS_LENGTH}
                        value={chronicDraft}
                        onChange={(e) => setChronicDraft(e.target.value)}
                        placeholder="Misal: Hipertensi, DM Tipe 2"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Patient Chief Complaint (Subjective S) */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-700 space-y-1">
              <p>
                <span className="font-semibold text-slate-900">Keluhan Utama (S):</span>{' '}
                {modalTarget.complaint}
              </p>
              {modalStage !== 'nurse' && modalTarget.anamnesis && (
                <p className="text-slate-600">
                  <span className="font-semibold text-slate-800">Anamnesis:</span>{' '}
                  {modalTarget.anamnesis}
                </p>
              )}
            </div>

            {/* Previous Visit Comparison (for Nurse & Doctor) */}
            {modalTarget.phone && (modalStage === 'nurse' || modalStage === 'doctor') && (
              <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <History className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {loadingHistory
                        ? 'Memuat riwayat RM...'
                        : previousVisits.length > 0
                          ? `Riwayat Kunjungan Lalu (${formatSessionDateShort(latestPrevious.sessionDate)})`
                          : 'Riwayat Rekam Medis'}
                    </span>
                  </div>
                  {patientHistoryRows.length > 0 && (
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() => onOpenHistory(modalTarget)}
                      className="text-xs font-semibold text-teal-800 hover:text-teal-950 underline shrink-0"
                    >
                      Lihat Semua RM ({patientHistoryRows.length})
                    </button>
                  )}
                </div>

                {!loadingHistory && previousVisits.length === 0 && (
                  <p className="text-xs text-amber-900/80">
                    Kunjungan pertama tercatat untuk pasien ini.
                  </p>
                )}

                {!loadingHistory && latestPrevious && (
                  <div className="text-xs text-amber-950 space-y-1">
                    <p className="text-[11px] text-amber-900/80">
                      Keluhan: {latestPrevious.complaint}
                    </p>
                    {(latestPrevious.bloodPressure ||
                      latestPrevious.bodyTemperature ||
                      latestPrevious.bloodSugar ||
                      latestPrevious.heartRate) && (
                      <p className="font-semibold text-amber-950 tabular-nums">
                        {[
                          latestPrevious.bloodPressure
                            ? `TD: ${latestPrevious.bloodPressure} mmHg`
                            : '',
                          latestPrevious.bodyTemperature
                            ? `Suhu: ${latestPrevious.bodyTemperature} °C`
                            : '',
                          latestPrevious.heartRate ? `Nadi: ${latestPrevious.heartRate} x/mnt` : '',
                          latestPrevious.bloodSugar ? `GDS: ${latestPrevious.bloodSugar} mg/dL` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {(latestPrevious.icd10Code || latestPrevious.doctorDiagnosis) && (
                      <p className="text-amber-900">
                        Diagnosa lalu:{' '}
                        {latestPrevious.icd10Code ? `[${latestPrevious.icd10Code}] ` : ''}
                        {latestPrevious.doctorDiagnosis}
                      </p>
                    )}
                    {latestPrevious.prescription && (
                      <p className="text-amber-900">Resep lalu: {latestPrevious.prescription}</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* STAGE 1: NURSE FORM (S + O) */}
            {modalStage === 'nurse' && (
              <fieldset disabled={isTargetLocked} className="space-y-4 disabled:opacity-80">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="exam-anamnesis" className="block text-xs font-semibold text-slate-700">
                      Anamnesis / Riwayat Penyakit Sekarang (S)
                    </label>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {anamnesis.length}/{MAX_ANAMNESIS_LENGTH}
                    </span>
                  </div>
                  <textarea
                    id="exam-anamnesis"
                    rows={2}
                    maxLength={MAX_ANAMNESIS_LENGTH}
                    value={anamnesis}
                    onChange={(e) => setAnamnesis(e.target.value)}
                    placeholder="Durasi gejala, faktor pencetus, obat yang sudah diminum di rumah..."
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white resize-none"
                  />
                </div>

                {/* Vital Signs Grid (O) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">
                      Tanda Vital &amp; Antropometri (O)
                    </span>
                    {liveBmi && (
                      <span className="text-xs font-semibold text-teal-800 tabular-nums">
                        IMT: {liveBmi.bmi} ({liveBmi.category})
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="exam-bp" className="block text-[11px] font-semibold text-slate-600">
                        Tekanan Darah
                      </label>
                      <div className="relative">
                        <input
                          id="exam-bp"
                          type="text"
                          maxLength={MAX_BLOOD_PRESSURE_LENGTH}
                          value={bp}
                          onChange={(e) => setBp(e.target.value)}
                          placeholder="120/80"
                          className="w-full min-h-[42px] pl-3 pr-12 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          mmHg
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="exam-temp" className="block text-[11px] font-semibold text-slate-600">
                        Suhu Tubuh
                      </label>
                      <div className="relative">
                        <input
                          id="exam-temp"
                          type="text"
                          inputMode="decimal"
                          maxLength={MAX_BODY_TEMP_LENGTH}
                          value={temp}
                          onChange={(e) => setTemp(e.target.value)}
                          placeholder="36.7"
                          className="w-full min-h-[42px] pl-3 pr-8 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          °C
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="exam-hr" className="block text-[11px] font-semibold text-slate-600">
                        Nadi
                      </label>
                      <div className="relative">
                        <input
                          id="exam-hr"
                          type="text"
                          inputMode="numeric"
                          maxLength={MAX_HEART_RATE_LENGTH}
                          value={heartRate}
                          onChange={(e) => setHeartRate(e.target.value)}
                          placeholder="80"
                          className="w-full min-h-[42px] pl-3 pr-11 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          x/mnt
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="exam-rr" className="block text-[11px] font-semibold text-slate-600">
                        Pernapasan (RR)
                      </label>
                      <div className="relative">
                        <input
                          id="exam-rr"
                          type="text"
                          inputMode="numeric"
                          maxLength={MAX_RESPIRATORY_RATE_LENGTH}
                          value={respRate}
                          onChange={(e) => setRespRate(e.target.value)}
                          placeholder="20"
                          className="w-full min-h-[42px] pl-3 pr-11 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          x/mnt
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="exam-spo2" className="block text-[11px] font-semibold text-slate-600">
                        SpO2
                      </label>
                      <div className="relative">
                        <input
                          id="exam-spo2"
                          type="text"
                          inputMode="numeric"
                          maxLength={MAX_SPO2_LENGTH}
                          value={spo2}
                          onChange={(e) => setSpo2(e.target.value)}
                          placeholder="98"
                          className="w-full min-h-[42px] pl-3 pr-7 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          %
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="exam-sugar" className="block text-[11px] font-semibold text-slate-600">
                        Gula Darah
                      </label>
                      <div className="relative">
                        <input
                          id="exam-sugar"
                          type="text"
                          inputMode="decimal"
                          maxLength={MAX_BLOOD_SUGAR_LENGTH}
                          value={sugar}
                          onChange={(e) => setSugar(e.target.value)}
                          placeholder="115"
                          className="w-full min-h-[42px] pl-3 pr-12 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          mg/dL
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="exam-weight" className="block text-[11px] font-semibold text-slate-600">
                        Berat Badan
                      </label>
                      <div className="relative">
                        <input
                          id="exam-weight"
                          type="text"
                          inputMode="decimal"
                          maxLength={MAX_WEIGHT_KG_LENGTH}
                          value={weightKg}
                          onChange={(e) => setWeightKg(e.target.value)}
                          placeholder="62"
                          className="w-full min-h-[42px] pl-3 pr-8 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          kg
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="exam-height" className="block text-[11px] font-semibold text-slate-600">
                        Tinggi Badan
                      </label>
                      <div className="relative">
                        <input
                          id="exam-height"
                          type="text"
                          inputMode="decimal"
                          maxLength={MAX_HEIGHT_CM_LENGTH}
                          value={heightCm}
                          onChange={(e) => setHeightCm(e.target.value)}
                          placeholder="165"
                          className="w-full min-h-[42px] pl-3 pr-8 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                          cm
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="exam-note" className="block text-xs font-semibold text-slate-700">
                      Pemeriksaan Fisik &amp; Catatan Suster (O)
                    </label>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {nurseNote.length}/{MAX_EXAM_NOTE_LENGTH}
                    </span>
                  </div>
                  <textarea
                    id="exam-note"
                    rows={2}
                    maxLength={MAX_EXAM_NOTE_LENGTH}
                    value={nurseNote}
                    onChange={(e) => setNurseNote(e.target.value)}
                    placeholder="Keadaan umum, kesadaran compos mentis, catatan awal untuk dokter..."
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white resize-none"
                  />
                </div>
              </fieldset>
            )}

            {/* STAGE 2: DOCTOR FORM (S+O Summary + A + P) */}
            {modalStage === 'doctor' && (
              <fieldset disabled={isTargetLocked} className="space-y-4 disabled:opacity-80">
                <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-sky-900">
                      Pemeriksaan Objektif / Tanda Vital (O)
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditVitalsInDoctor((prev) => !prev)}
                      className="text-[11px] font-semibold text-teal-800 hover:underline"
                    >
                      {editVitalsInDoctor ? 'Selesai Ubah Fisik' : 'Ubah Data Fisik'}
                    </button>
                  </div>

                  {!editVitalsInDoctor ? (
                    <div className="text-xs text-slate-800 space-y-1">
                      <p className="font-semibold tabular-nums leading-relaxed">
                        {bp || temp || sugar || heartRate || respRate || spo2 || weightKg
                          ? [
                              bp ? `TD: ${bp} mmHg` : '',
                              temp ? `Suhu: ${temp} °C` : '',
                              heartRate ? `Nadi: ${heartRate} x/mnt` : '',
                              respRate ? `RR: ${respRate} x/mnt` : '',
                              spo2 ? `SpO2: ${spo2}%` : '',
                              sugar ? `GDS: ${sugar} mg/dL` : '',
                              weightKg ? `BB: ${weightKg} kg` : '',
                              heightCm ? `TB: ${heightCm} cm` : '',
                              liveBmi ? `IMT: ${liveBmi.bmi} (${liveBmi.category})` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : 'Belum ada data tanda vital dari suster.'}
                      </p>
                      {nurseNote && <p className="text-slate-600">Catatan fisik: {nurseNote}</p>}
                    </div>
                  ) : (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <input
                          type="text"
                          value={bp}
                          maxLength={MAX_BLOOD_PRESSURE_LENGTH}
                          onChange={(e) => setBp(e.target.value)}
                          placeholder="TD (120/80)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={temp}
                          maxLength={MAX_BODY_TEMP_LENGTH}
                          onChange={(e) => setTemp(e.target.value)}
                          placeholder="Suhu (36.6)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={heartRate}
                          maxLength={MAX_HEART_RATE_LENGTH}
                          onChange={(e) => setHeartRate(e.target.value)}
                          placeholder="Nadi (80)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={respRate}
                          maxLength={MAX_RESPIRATORY_RATE_LENGTH}
                          onChange={(e) => setRespRate(e.target.value)}
                          placeholder="RR (20)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={spo2}
                          maxLength={MAX_SPO2_LENGTH}
                          onChange={(e) => setSpo2(e.target.value)}
                          placeholder="SpO2 (98%)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={sugar}
                          maxLength={MAX_BLOOD_SUGAR_LENGTH}
                          onChange={(e) => setSugar(e.target.value)}
                          placeholder="Gula (115)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={weightKg}
                          maxLength={MAX_WEIGHT_KG_LENGTH}
                          onChange={(e) => setWeightKg(e.target.value)}
                          placeholder="BB (kg)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={heightCm}
                          maxLength={MAX_HEIGHT_CM_LENGTH}
                          onChange={(e) => setHeightCm(e.target.value)}
                          placeholder="TB (cm)"
                          className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                        />
                      </div>
                      <input
                        type="text"
                        value={anamnesis}
                        maxLength={MAX_ANAMNESIS_LENGTH}
                        onChange={(e) => setAnamnesis(e.target.value)}
                        placeholder="Anamnesis tambahan..."
                        className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                      <input
                        type="text"
                        value={nurseNote}
                        maxLength={MAX_EXAM_NOTE_LENGTH}
                        onChange={(e) => setNurseNote(e.target.value)}
                        placeholder="Catatan pemeriksaan fisik..."
                        className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  )}
                </div>

                {/* Assessment: ICD-10 Picker + Primary & Secondary Diagnoses */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="block text-xs font-semibold text-slate-700">
                      Diagnosa Utama (Primer) ICD-10 (A) —{' '}
                      <span className="font-normal text-slate-500">
                        Standar Kemenkes / WHO ({totalCatalogCount.toLocaleString('id-ID')} kode)
                      </span>
                    </label>
                    <div className="flex items-center gap-3">
                      {secondaryDiagnoses.length < MAX_SECONDARY_DIAGNOSES && (
                        <button
                          type="button"
                          onClick={() => {
                            setIcdPickMode('secondary');
                            setShowIcdPicker(true);
                          }}
                          className="text-xs font-semibold text-slate-700 hover:text-teal-700 inline-flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Diagnosa Penyerta</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIcdPickMode('primary');
                          setShowIcdPicker((p) => !p);
                        }}
                        className="text-xs font-semibold text-teal-700 hover:underline inline-flex items-center gap-1"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>
                          {showIcdPicker
                            ? 'Tutup Daftar ICD-10'
                            : `Cari Katalog (${totalCatalogCount.toLocaleString('id-ID')} kode)`}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      maxLength={MAX_ICD10_CODE_LENGTH}
                      value={icd10Code}
                      onChange={(e) => {
                        setIcd10Code(e.target.value.toUpperCase());
                        setIcd10DisplayEn('');
                      }}
                      placeholder="Kode primer (mis. J06.9)"
                      className="sm:col-span-4 min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                    />
                    <input
                      type="text"
                      maxLength={MAX_ICD10_NAME_LENGTH}
                      value={icd10Name}
                      onChange={(e) => setIcd10Name(e.target.value)}
                      placeholder="Nama penyakit ICD-10 (pilih katalog atau ketik manual)"
                      className="sm:col-span-8 min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                    />
                  </div>

                  {(icd10DisplayEn || icd10Code.trim().endsWith('.9')) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-0.5">
                      {icd10DisplayEn ? (
                        <span className="truncate">
                          Terminologi SATUSEHAT: <em className="not-italic text-slate-700 font-medium">{icd10DisplayEn}</em>
                        </span>
                      ) : (
                        <span />
                      )}
                      {icd10Code.trim().endsWith('.9') && (
                        <span className="text-amber-700 font-medium">
                          Kode umum (.9) — pilih subkode lebih spesifik jika tersedia
                        </span>
                      )}
                    </div>
                  )}

                  {secondaryDiagnoses.length > 0 && (
                    <div className="space-y-1.5 pt-0.5">
                      <p className="text-[11px] font-semibold text-slate-600">
                        Diagnosa Sekunder / Penyerta ({secondaryDiagnoses.length}/{MAX_SECONDARY_DIAGNOSES}):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {secondaryDiagnoses.map((sec) => (
                          <span
                            key={sec.code}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-800"
                          >
                            <strong className="font-mono text-teal-800">{sec.code}</strong>
                            <span className="max-w-[220px] truncate">{sec.name}</span>
                            <button
                              type="button"
                              aria-label={`Hapus diagnosa sekunder ${sec.code}`}
                              onClick={() =>
                                setSecondaryDiagnoses((prev) =>
                                  prev.filter((item) => item.code !== sec.code)
                                )
                              }
                              className="text-slate-400 hover:text-rose-600"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {showIcdPicker && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5 text-[11px] font-semibold">
                          <button
                            type="button"
                            onClick={() => setIcdPickMode('primary')}
                            className={`px-2.5 py-1 rounded-md transition-colors ${
                              icdPickMode === 'primary'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Set Diagnosa Utama
                          </button>
                          <button
                            type="button"
                            disabled={secondaryDiagnoses.length >= MAX_SECONDARY_DIAGNOSES}
                            onClick={() => setIcdPickMode('secondary')}
                            className={`px-2.5 py-1 rounded-md transition-colors disabled:opacity-40 ${
                              icdPickMode === 'secondary'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            + Tambah ke Sekunder
                          </button>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {icd10ServerBacked
                            ? `Master WHO/Kemenkes aktif (${totalCatalogCount.toLocaleString('id-ID')} kode)`
                            : `Katalog lokal (${totalCatalogCount.toLocaleString('id-ID')} kode)`}
                        </span>
                      </div>

                      {/* Quick Picks: Last patient diagnosis + Favorite/Common codes */}
                      <div className="space-y-1">
                        <p className="text-[11px] font-semibold text-slate-600">
                          Akses Cepat (Favorit &amp; Tersering):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {latestPrevious?.icd10Code && (
                            <button
                              type="button"
                              onClick={() =>
                                handleSelectIcd10Item({
                                  code: latestPrevious.icd10Code || '',
                                  name: latestPrevious.icd10Name || latestPrevious.doctorDiagnosis || latestPrevious.icd10Code || '',
                                  displayEn: latestPrevious.icd10DisplayEn,
                                })
                              }
                              className="px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[11px] font-semibold text-teal-900 inline-flex items-center gap-1"
                            >
                              <span>Riwayat:</span>
                              <span className="font-mono">{latestPrevious.icd10Code}</span>
                            </button>
                          )}
                          {quickPickItems.slice(0, 8).map((fav) => (
                            <button
                              key={fav.code}
                              type="button"
                              onClick={() => handleSelectIcd10Item(fav)}
                              title={fav.name}
                              className="px-2 py-1 rounded-lg bg-white hover:bg-teal-50 border border-slate-200 text-[11px] text-slate-700 inline-flex items-center gap-1"
                            >
                              {favoriteCodeSet.has(fav.code.toUpperCase()) && (
                                <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />
                              )}
                              <span className="font-mono font-semibold text-teal-800">{fav.code}</span>
                              <span className="max-w-[115px] truncate">{fav.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="search"
                          value={icd10Search}
                          onChange={(e) => setIcd10Search(e.target.value)}
                          placeholder="Cari kode / istilah Indonesia / Inggris (misal: I10, tipes, gastritis, essential hypertension)..."
                          className="sm:col-span-8 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <select
                          aria-label="Filter kategori ICD-10"
                          value={icd10Category}
                          onChange={(e) => setIcd10Category(e.target.value)}
                          className="sm:col-span-4 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        >
                          <option value="Semua">Semua Bab ({icd10Categories.length})</option>
                          {icd10Categories.map((category) => (
                            <option key={category} value={category}>
                              {category}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
                        <span>
                          {icd10Searching
                            ? 'Mencari di master ICD-10...'
                            : `Menampilkan ${icd10Items.length} dari ${icd10TotalMatches.toLocaleString('id-ID')} hasil (${totalCatalogCount.toLocaleString('id-ID')} total kode)`}
                        </span>
                        {(icd10Search || icd10Category !== 'Semua') && (
                          <button
                            type="button"
                            onClick={() => {
                              setIcd10Search('');
                              setIcd10Category('Semua');
                            }}
                            className="text-teal-700 hover:underline font-medium"
                          >
                            Reset filter
                          </button>
                        )}
                      </div>

                      <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 bg-white border border-slate-200 rounded-lg">
                        {icd10Items.length === 0 ? (
                          <div className="p-3 space-y-2">
                            <p className="text-xs text-slate-500">
                              Tidak ditemukan di katalog. Dokter tetap bebas menulis kode &amp; diagnosa secara manual di kolom atas.
                            </p>
                            {icd10Search.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  const raw = icd10Search.trim();
                                  const looksLikeCode = /^[A-Za-z][0-9]{2}(\.[0-9A-Za-z]{1,4})?$/.test(raw);
                                  if (looksLikeCode) {
                                    setIcd10Code(raw.toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH));
                                    setIcd10DisplayEn('');
                                  } else {
                                    const trimmedName = raw.slice(0, MAX_ICD10_NAME_LENGTH);
                                    setIcd10Name(trimmedName);
                                    if (!doctorDiagnosis.trim()) {
                                      setDoctorDiagnosis(trimmedName);
                                    }
                                  }
                                  setShowIcdPicker(false);
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-xs font-semibold hover:bg-teal-100"
                              >
                                Pakai &ldquo;{icd10Search.trim()}&rdquo; sebagai input manual
                              </button>
                            )}
                          </div>
                        ) : (
                          icd10Items.map((item) => {
                            const isFav = favoriteCodeSet.has(item.code.toUpperCase());
                            return (
                              <div
                                key={item.code}
                                className="flex items-stretch hover:bg-teal-50/70 transition-colors"
                              >
                                <button
                                  type="button"
                                  onClick={() => handleSelectIcd10Item(item)}
                                  className="flex-1 min-w-0 px-3 py-2 text-left flex items-start justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="text-slate-800 font-medium truncate">
                                      <strong className="font-mono text-teal-800 mr-1.5">
                                        {item.code}
                                      </strong>
                                      {item.name}
                                    </div>
                                    {item.displayEn && item.displayEn !== item.name && (
                                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                                        {item.displayEn}
                                      </div>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-slate-400 shrink-0 pt-0.5">
                                    {item.category}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={isFav ? `Hapus ${item.code} dari favorit` : `Tandai ${item.code} sebagai favorit`}
                                  onClick={() => toggleFavorite(item)}
                                  className="px-2.5 text-slate-300 hover:text-amber-500 flex items-center justify-center shrink-0"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      isFav ? 'text-amber-500 fill-amber-400' : ''
                                    }`}
                                  />
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="doc-diag" className="block text-xs font-semibold text-slate-700">
                      Diagnosa Kerja &amp; Catatan Klinis (A)
                    </label>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {doctorDiagnosis.length}/{MAX_DOCTOR_DIAGNOSIS_LENGTH}
                    </span>
                  </div>
                  <textarea
                    id="doc-diag"
                    rows={2}
                    maxLength={MAX_DOCTOR_DIAGNOSIS_LENGTH}
                    value={doctorDiagnosis}
                    onChange={(e) => setDoctorDiagnosis(e.target.value)}
                    placeholder="Contoh: Hipertensi ringan terkontrol & dispepsia fungsional..."
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white resize-none"
                  />
                </div>

                {/* Plan: Tindakan, Resep, Edukasi */}
                <div className="space-y-1.5">
                  <label htmlFor="doc-action" className="block text-xs font-semibold text-slate-700">
                    Tindakan Medis / Pemeriksaan Penunjang (P)
                  </label>
                  <input
                    id="doc-action"
                    type="text"
                    maxLength={MAX_MEDICAL_ACTION_LENGTH}
                    value={medicalAction}
                    onChange={(e) => setMedicalAction(e.target.value)}
                    placeholder="Contoh: Konseling diet rendah garam / Cek GDA stik / Rawat luka"
                    className="w-full min-h-[42px] px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="doc-rx" className="block text-xs font-semibold text-slate-700">
                      Resep Obat untuk Apoteker (P)
                    </label>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {prescription.length}/{MAX_PRESCRIPTION_LENGTH}
                    </span>
                  </div>
                  <textarea
                    id="doc-rx"
                    rows={3}
                    maxLength={MAX_PRESCRIPTION_LENGTH}
                    value={prescription}
                    onChange={(e) => setPrescription(e.target.value)}
                    placeholder="Contoh: Amlodipine 5mg (1x1 pagi), Antasida Doen (3x1 sebelum makan)"
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white resize-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="doc-followup" className="block text-xs font-semibold text-slate-700">
                    Edukasi Pasien &amp; Rencana Kontrol (P)
                  </label>
                  <input
                    id="doc-followup"
                    type="text"
                    maxLength={MAX_FOLLOW_UP_NOTE_LENGTH}
                    value={followUpNote}
                    onChange={(e) => setFollowUpNote(e.target.value)}
                    placeholder="Contoh: Kontrol ulang 1 minggu lagi, hindari makanan tinggi garam & manis"
                    className="w-full min-h-[42px] px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                  />
                </div>
              </fieldset>
            )}

            {/* STAGE 3: PHARMACY FORM */}
            {modalStage === 'pharmacy' && (
              <fieldset disabled={isTargetLocked} className="space-y-4 disabled:opacity-80">
                <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-teal-900">
                      <Pill className="w-4 h-4 shrink-0" />
                      <span>Resep &amp; Diagnosa dari Dokter</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => triggerPrint('pharmacy')}
                      className="text-xs font-semibold text-teal-800 hover:text-teal-950 inline-flex items-center gap-1"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Cetak Resep/Struk</span>
                    </button>
                  </div>
                  {(modalTarget.icd10Code || modalTarget.doctorDiagnosis) && (
                    <p className="text-xs text-slate-700">
                      <strong className="text-slate-900">Diagnosa:</strong>{' '}
                      {modalTarget.icd10Code ? (
                        <span className="font-mono font-semibold text-teal-800 mr-1">
                          [{modalTarget.icd10Code}]
                        </span>
                      ) : null}
                      {modalTarget.doctorDiagnosis || modalTarget.icd10Name}
                    </p>
                  )}
                  <div className="bg-white border border-teal-200/80 rounded-lg px-3 py-2 text-xs text-slate-900 whitespace-pre-line">
                    {modalTarget.prescription
                      ? modalTarget.prescription
                      : 'Belum ada catatan resep obat dari dokter.'}
                  </div>
                  {modalTarget.followUpNote && (
                    <p className="text-[11px] text-teal-900">
                      <strong>Anjuran Dokter:</strong> {modalTarget.followUpNote}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="pharm-pay" className="block text-xs font-semibold text-slate-700">
                      Total Biaya Obat &amp; Layanan (Rp)
                    </label>
                    <span className="text-xs font-bold text-emerald-700 tabular-nums">
                      {formatRupiah(parsedPayment)}
                    </span>
                  </div>
                  <div className="relative">
                    <Banknote className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="pharm-pay"
                      type="text"
                      inputMode="numeric"
                      value={paymentDigits}
                      onChange={(e) => setPaymentDigits(e.target.value.replace(/\D/g, ''))}
                      placeholder="Contoh: 45000"
                      className="w-full min-h-[46px] pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl font-mono text-base tabular-nums text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="pharm-note" className="block text-xs font-semibold text-slate-700">
                      Catatan Apoteker / Aturan Minum
                    </label>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {pharmacyNote.length}/{MAX_PHARMACY_NOTE_LENGTH}
                    </span>
                  </div>
                  <textarea
                    id="pharm-note"
                    rows={2}
                    maxLength={MAX_PHARMACY_NOTE_LENGTH}
                    value={pharmacyNote}
                    onChange={(e) => setPharmacyNote(e.target.value)}
                    placeholder="Contoh: Obat diminum sesudah makan, habiskan antibiotik."
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white resize-none"
                  />
                </div>
              </fieldset>
            )}

            {modalFeedback && (
              <p
                className={`text-xs font-medium rounded-xl px-3.5 py-2 border ${
                  modalFeedback.type === 'success'
                    ? 'text-teal-800 bg-teal-50 border-teal-200'
                    : 'text-rose-800 bg-rose-50 border-rose-200'
                }`}
              >
                {modalFeedback.text}
              </p>
            )}

            {/* Modal Footer Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                {onOpenMedicalLetter && (modalStage === 'doctor' || activeRole === 'dokter' || activeRole === 'admin') && (
                  <>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() => onOpenMedicalLetter(modalTarget, 'sick')}
                      className="min-h-[40px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors"
                    >
                      <FileCheck2 className="w-3.5 h-3.5 text-teal-700" />
                      <span>Surat Sakit</span>
                    </button>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() => onOpenMedicalLetter(modalTarget, 'referral')}
                      className="min-h-[40px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-indigo-700" />
                      <span>Surat Rujukan</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={onCloseModal}
                  className="min-h-[44px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl transition-colors"
                >
                  Tutup
                </button>

                {!isTargetLocked && modalStage === 'nurse' && (
                  <>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        void onSaveNurse(
                          modalTarget,
                          {
                            anamnesis,
                            bloodPressure: bp,
                            bodyTemperature: temp,
                            bloodSugar: sugar,
                            heartRate,
                            respiratoryRate: respRate,
                            spo2,
                            weightKg,
                            heightCm,
                            examinationNote: nurseNote,
                            ...(editingAlerts
                              ? { allergies: allergiesDraft, chronicConditions: chronicDraft }
                              : {}),
                          },
                          false
                        )
                      }
                      className="min-h-[44px] px-5 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Save className="w-4 h-4" />
                      <span>{modalBusy ? 'Menyimpan...' : 'Simpan'}</span>
                    </button>
                    {(modalTarget.status === 'waiting' || modalTarget.status === 'in_nurse') && (
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() =>
                          void onSaveNurse(
                            modalTarget,
                            {
                              anamnesis,
                              bloodPressure: bp,
                              bodyTemperature: temp,
                              bloodSugar: sugar,
                              heartRate,
                              respiratoryRate: respRate,
                              spo2,
                              weightKg,
                              heightCm,
                              examinationNote: nurseNote,
                              ...(editingAlerts
                                ? { allergies: allergiesDraft, chronicConditions: chronicDraft }
                                : {}),
                            },
                            true
                          )
                        }
                        className="min-h-[44px] px-5 py-2 bg-indigo-700 hover:bg-indigo-800 disabled:bg-indigo-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Check className="w-4 h-4" />
                        <span>Simpan &amp; Antri ke Dokter</span>
                      </button>
                    )}
                  </>
                )}

                {!isTargetLocked && modalStage === 'doctor' && (
                  <>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        void onSaveDoctor(
                          modalTarget,
                          {
                            icd10Code,
                            icd10Name,
                            icd10DisplayEn,
                            secondaryDiagnoses,
                            doctorDiagnosis,
                            medicalAction,
                            prescription,
                            followUpNote,
                            anamnesis,
                            bloodPressure: bp,
                            bodyTemperature: temp,
                            bloodSugar: sugar,
                            heartRate,
                            respiratoryRate: respRate,
                            spo2,
                            weightKg,
                            heightCm,
                            examinationNote: nurseNote,
                            includeVitals: editVitalsInDoctor,
                            lockRecord: false,
                            ...(editingAlerts
                              ? { allergies: allergiesDraft, chronicConditions: chronicDraft }
                              : {}),
                          },
                          false
                        )
                      }
                      className="min-h-[44px] px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Save className="w-4 h-4" />
                      <span>{modalBusy ? 'Menyimpan...' : 'Simpan'}</span>
                    </button>
                    {(modalTarget.status === 'ready_doctor' || modalTarget.status === 'serving') && (
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() =>
                          void onSaveDoctor(
                            modalTarget,
                            {
                              icd10Code,
                              icd10Name,
                              icd10DisplayEn,
                              secondaryDiagnoses,
                              doctorDiagnosis,
                              medicalAction,
                              prescription,
                              followUpNote,
                              anamnesis,
                              bloodPressure: bp,
                              bodyTemperature: temp,
                              bloodSugar: sugar,
                              heartRate,
                              respiratoryRate: respRate,
                              spo2,
                              weightKg,
                              heightCm,
                              examinationNote: nurseNote,
                              includeVitals: editVitalsInDoctor,
                              lockRecord: false,
                              ...(editingAlerts
                                ? { allergies: allergiesDraft, chronicConditions: chronicDraft }
                                : {}),
                            },
                            true
                          )
                        }
                        className="min-h-[44px] px-4 py-2 bg-violet-700 hover:bg-violet-800 disabled:bg-violet-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Check className="w-4 h-4" />
                        <span>Simpan &amp; Kirim ke Apotek</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={modalBusy}
                      title="Simpan SOAP, tandai selesai, dan kunci permanen agar tidak bisa diubah lagi"
                      onClick={() =>
                        void onSaveDoctor(
                          modalTarget,
                          {
                            icd10Code,
                            icd10Name,
                            icd10DisplayEn,
                            secondaryDiagnoses,
                            doctorDiagnosis,
                            medicalAction,
                            prescription,
                            followUpNote,
                            anamnesis,
                            bloodPressure: bp,
                            bodyTemperature: temp,
                            bloodSugar: sugar,
                            heartRate,
                            respiratoryRate: respRate,
                            spo2,
                            weightKg,
                            heightCm,
                            examinationNote: nurseNote,
                            includeVitals: editVitalsInDoctor,
                            lockRecord: true,
                            ...(editingAlerts
                              ? { allergies: allergiesDraft, chronicConditions: chronicDraft }
                              : {}),
                          },
                          false
                        )
                      }
                      className="min-h-[44px] px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-amber-600/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Lock className="w-4 h-4" />
                      <span>Simpan &amp; Kunci Permanen</span>
                    </button>
                  </>
                )}

                {!isTargetLocked && modalStage === 'pharmacy' && (
                  <>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        void onSavePharmacy(
                          modalTarget,
                          { totalPayment: parsedPayment, pharmacyNote },
                          false
                        )
                      }
                      className="min-h-[44px] px-5 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Save className="w-4 h-4" />
                      <span>{modalBusy ? 'Menyimpan...' : 'Simpan'}</span>
                    </button>
                    {(modalTarget.status === 'ready_pharmacy' ||
                      modalTarget.status === 'in_pharmacy') && (
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() =>
                          void onSavePharmacy(
                            modalTarget,
                            { totalPayment: parsedPayment, pharmacyNote },
                            true
                          )
                        }
                        className="min-h-[44px] px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Check className="w-4 h-4" />
                        <span>Bayar Lunas &amp; Pulang (Kunci RM)</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Hidden Printable Pharmacy Receipt / Prescription Sheet */}
          {printMode === 'pharmacy' && (
            <div className="emr-print-sheet hidden print:block p-6 text-slate-900 bg-white">
              <div className="border-b-2 border-slate-900 pb-3 mb-4 flex justify-between items-start">
                <div>
                  <h1 className="text-lg font-bold">{clinicProfile.clinicName}</h1>
                  <p className="text-xs">{clinicProfile.clinicAddress}</p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-bold">STRUK &amp; ETIKET OBAT</p>
                  <p>{formatSessionDateShort(modalTarget.sessionDate)}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs mb-4">
                <p>
                  <strong>No. RM:</strong> {activeRmNumber || '—'}
                </p>
                <p>
                  <strong>No. Antrian:</strong> {formatQueueNumber(modalTarget.queueNumber)}
                </p>
                <p>
                  <strong>Nama Pasien:</strong> {modalTarget.patientName}
                </p>
                <p>
                  <strong>Desa:</strong> {modalTarget.village}
                </p>
              </div>
              {modalTarget.doctorDiagnosis && (
                <p className="text-xs mb-2">
                  <strong>Diagnosa:</strong>{' '}
                  {modalTarget.icd10Code ? `[${modalTarget.icd10Code}] ` : ''}
                  {modalTarget.doctorDiagnosis}
                </p>
              )}
              {modalTarget.doctorName && (
                <p className="text-xs mb-2">
                  <strong>Dokter Pemeriksa:</strong> {modalTarget.doctorName}
                  {modalTarget.doctorSip ? ` (SIP: ${modalTarget.doctorSip})` : ''}
                </p>
              )}
              <div className="border border-slate-300 rounded p-3 mb-3 text-xs">
                <p className="font-bold mb-1">Resep / Obat:</p>
                <p className="whitespace-pre-line">{modalTarget.prescription || '—'}</p>
              </div>
              {pharmacyNote && (
                <p className="text-xs mb-3">
                  <strong>Aturan Minum:</strong> {pharmacyNote}
                </p>
              )}
              <div className="border-t border-slate-300 pt-3 flex justify-between text-sm font-bold">
                <span>Total Biaya</span>
                <span>{formatRupiah(parsedPayment)}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Pop-Up Modal Riwayat Rekam Medis Pasien (Full SOAP) */}
      {historyTargetPatient && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-modal-title"
          onClick={onCloseHistory}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-2xl lg:max-w-3xl xl:max-w-4xl bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col print:max-h-none print:shadow-none print:border-none"
          >
            <div className="no-print flex items-start justify-between gap-3 p-5 sm:p-6 pb-3.5 border-b border-slate-100 shrink-0">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-1.5 text-teal-700">
                  <FileText className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-bold uppercase tracking-wide">
                    Rekam Medis Pasien (SOAP)
                  </span>
                </div>
                <h3
                  id="history-modal-title"
                  className="text-base sm:text-lg font-bold text-slate-900"
                >
                  {historyTargetPatient.patientName}
                  {historyEmrProfile?.rmNumber ? (
                    <span className="ml-2 font-mono text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md align-middle">
                      {historyEmrProfile.rmNumber}
                    </span>
                  ) : null}
                </h3>
                <p className="text-xs text-slate-500">
                  Desa {historyTargetPatient.village}
                  {historyTargetPatient.gender ? ` · ${historyTargetPatient.gender}` : ''}
                  {historyAge !== null ? ` · ${historyAge} thn` : ''}
                  {historyEmrProfile?.bloodType && historyEmrProfile.bloodType !== '-'
                    ? ` · Gol. ${historyEmrProfile.bloodType}`
                    : ''}
                  {historyTargetPatient.phone ? ` · ${historyTargetPatient.phone}` : ''}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => triggerPrint('history')}
                  className="min-h-[38px] px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Cetak RM</span>
                </button>
                <button
                  type="button"
                  aria-label="Tutup pop-up riwayat pasien"
                  onClick={onCloseHistory}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 sm:p-6 pt-4 overflow-y-auto space-y-3 emr-print-sheet">
              <div className="hidden print:flex justify-between items-start border-b-2 border-slate-900 pb-3 mb-2">
                <div>
                  <h1 className="text-lg font-bold">{clinicProfile.clinicName}</h1>
                  <p className="text-xs">{clinicProfile.clinicAddress}</p>
                  <p className="text-xs mt-1">
                    <strong>Pasien:</strong> {historyTargetPatient.patientName} · Desa{' '}
                    {historyTargetPatient.village}
                    {historyTargetPatient.gender ? ` · ${historyTargetPatient.gender}` : ''}
                    {historyAge !== null ? ` · ${historyAge} thn` : ''}
                  </p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-bold">REKAM MEDIS PASIEN (SOAP)</p>
                  <p>No. RM: {historyEmrProfile?.rmNumber || historyTargetPatient.rmNumber || '—'}</p>
                  {historyTargetPatient.phone && <p>HP: {historyTargetPatient.phone}</p>}
                </div>
              </div>
              {(historyEmrProfile?.allergies || historyEmrProfile?.chronicConditions) && (
                <div className="bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5 text-xs text-rose-950 space-y-0.5">
                  {historyEmrProfile.allergies && (
                    <p>
                      <strong>Alergi:</strong> {historyEmrProfile.allergies}
                    </p>
                  )}
                  {historyEmrProfile.chronicConditions && (
                    <p>
                      <strong>Penyakit Kronis:</strong> {historyEmrProfile.chronicConditions}
                    </p>
                  )}
                </div>
              )}

              {loadingHistory ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Memuat riwayat rekam medis pasien...
                </div>
              ) : patientHistoryRows.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Belum ada data riwayat kunjungan untuk pasien ini.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-700">
                    <span>
                      Total Kunjungan:{' '}
                      <strong className="text-slate-900 tabular-nums">
                        {patientHistoryRows.length} kali
                      </strong>
                    </span>
                    <span>
                      Dengan Cek Fisik:{' '}
                      <strong className="text-teal-800 tabular-nums">
                        {
                          patientHistoryRows.filter(
                            (v) =>
                              v.bloodPressure ||
                              v.bodyTemperature ||
                              v.bloodSugar ||
                              v.examinationNote
                          ).length
                        }{' '}
                        kali
                      </strong>
                    </span>
                  </div>

                  {patientHistoryRows.map((visit) => {
                    const isCurrentRow = visit.id === historyTargetPatient.id;
                    const visitBmi = calculateBmi(visit.weightKg, visit.heightCm);
                    const hasVitals = Boolean(
                      visit.bloodPressure ||
                        visit.bodyTemperature ||
                        visit.bloodSugar ||
                        visit.heartRate ||
                        visit.respiratoryRate ||
                        visit.spo2 ||
                        visit.weightKg
                    );
                    return (
                      <div
                        key={visit.id}
                        className={`rounded-xl border p-4 space-y-2.5 ${
                          isCurrentRow
                            ? 'border-teal-300 bg-teal-50/30'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-slate-900">
                              {formatSessionDateShort(visit.sessionDate)}
                            </span>
                            <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                              No. {formatQueueNumber(visit.queueNumber)}
                            </span>
                            {isCurrentRow && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-teal-100 text-teal-800">
                                Kunjungan Ini
                              </span>
                            )}
                            {visit.isLocked && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-900 inline-flex items-center gap-1">
                                <Lock className="w-3 h-3" />
                                Terkunci
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {onOpenMedicalLetter && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenMedicalLetter(visit, 'sick')}
                                  className="no-print text-[11px] font-semibold px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1"
                                >
                                  <FileCheck2 className="w-3 h-3 text-teal-700" />
                                  Surat Sakit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenMedicalLetter(visit, 'referral')}
                                  className="no-print text-[11px] font-semibold px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1"
                                >
                                  <FileText className="w-3 h-3 text-indigo-700" />
                                  Rujukan
                                </button>
                              </>
                            )}
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${statusClasses[visit.status]}`}
                            >
                              {statusLabels[visit.status]}
                            </span>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>Daftar: {formatDateTimeWib(visit.createdAt)}</span>
                          {visit.examinedAt && (
                            <span className="text-sky-700 font-medium">
                              Suster: {formatDateTimeWib(visit.examinedAt)}
                            </span>
                          )}
                          {visit.doctorExaminedAt && (
                            <span className="text-teal-700 font-medium">
                              Dokter:{' '}
                              {visit.doctorName ? `${visit.doctorName} · ` : ''}
                              {visit.doctorSip ? `SIP ${visit.doctorSip} · ` : ''}
                              {formatDateTimeWib(visit.doctorExaminedAt)}
                            </span>
                          )}
                        </div>

                        {/* S - Subjective */}
                        <div className="text-xs text-slate-700 space-y-0.5">
                          <p>
                            <span className="font-semibold text-slate-900">S · Keluhan:</span>{' '}
                            {visit.complaint}
                          </p>
                          {visit.anamnesis && (
                            <p className="text-slate-600">
                              <span className="font-semibold text-slate-800">Anamnesis:</span>{' '}
                              {visit.anamnesis}
                            </p>
                          )}
                        </div>

                        {/* O - Objective */}
                        {hasVitals ? (
                          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5">
                              <p className="text-[10px] text-slate-500">TD</p>
                              <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                                {visit.bloodPressure ? `${visit.bloodPressure}` : '—'}
                              </p>
                            </div>
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5">
                              <p className="text-[10px] text-slate-500">Suhu</p>
                              <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                                {visit.bodyTemperature ? `${visit.bodyTemperature} °C` : '—'}
                              </p>
                            </div>
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5">
                              <p className="text-[10px] text-slate-500">Nadi / RR</p>
                              <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                                {visit.heartRate || '—'} / {visit.respiratoryRate || '—'}
                              </p>
                            </div>
                            <div className="bg-amber-50/70 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
                              <p className="text-[10px] text-amber-800">Gula / SpO2</p>
                              <p className="font-mono text-xs font-bold text-amber-950 tabular-nums">
                                {visit.bloodSugar ? `${visit.bloodSugar}` : '—'}
                                {visit.spo2 ? ` · ${visit.spo2}%` : ''}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-400 italic">
                            Belum ada data tanda vital pada kunjungan ini.
                          </p>
                        )}

                        {(visit.weightKg || visit.heightCm) && (
                          <p className="text-[11px] text-slate-600 tabular-nums">
                            Antropometri: BB {visit.weightKg || '—'} kg · TB {visit.heightCm || '—'} cm
                            {visitBmi ? ` · IMT ${visitBmi.bmi} (${visitBmi.category})` : ''}
                          </p>
                        )}

                        {visit.examinationNote && (
                          <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2 text-xs text-slate-700">
                            <span className="font-semibold text-slate-900">O · Pemeriksaan Fisik:</span>{' '}
                            {visit.examinationNote}
                          </div>
                        )}

                        {/* A & P */}
                        {(visit.icd10Code ||
                          visit.doctorDiagnosis ||
                          visit.medicalAction ||
                          visit.prescription ||
                          visit.followUpNote) && (
                          <div className="bg-teal-50/60 border border-teal-200/80 rounded-lg px-3 py-2 text-xs text-slate-700 space-y-1">
                            {(visit.icd10Code || visit.doctorDiagnosis) && (
                              <p>
                                <span className="font-semibold text-teal-950">A · Diagnosa:</span>{' '}
                                {visit.icd10Code ? (
                                  <span className="font-mono font-semibold text-teal-900 mr-1">
                                    [{visit.icd10Code}]
                                  </span>
                                ) : null}
                                {visit.doctorDiagnosis || visit.icd10Name}
                              </p>
                            )}
                            {visit.medicalAction && (
                              <p>
                                <span className="font-semibold text-teal-950">P · Tindakan:</span>{' '}
                                {visit.medicalAction}
                              </p>
                            )}
                            {visit.prescription && (
                              <p>
                                <span className="font-semibold text-teal-950">P · Resep:</span>{' '}
                                {visit.prescription}
                              </p>
                            )}
                            {visit.followUpNote && (
                              <p>
                                <span className="font-semibold text-teal-950">P · Edukasi:</span>{' '}
                                {visit.followUpNote}
                              </p>
                            )}
                          </div>
                        )}

                        {(visit.totalPayment !== null && visit.totalPayment !== undefined) ||
                        visit.pharmacyNote ? (
                          <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-lg px-3 py-2 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
                            <span>
                              Apotek:{' '}
                              <strong>
                                {visit.totalPayment !== null && visit.totalPayment !== undefined
                                  ? formatRupiah(visit.totalPayment)
                                  : 'Rp 0'}
                              </strong>
                              {visit.paymentStatus === 'paid' ? ' (Lunas)' : ''}
                              {visit.pharmacyNote ? ` · ${visit.pharmacyNote}` : ''}
                            </span>
                            {visit.dispensedAt && (
                              <span className="text-[11px] text-emerald-800">
                                {formatDateTimeWib(visit.dispensedAt)}
                              </span>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 p-4 sm:px-6 border-t border-slate-100 shrink-0 no-print">
              {!historyTargetPatient.isLocked && canEditSelectedDateRow(historyTargetPatient.id) && (
                <button
                  type="button"
                  onClick={() => {
                    const target = historyTargetPatient;
                    onCloseHistory();
                    onOpenStageFromHistory(target, defaultStageForRole);
                  }}
                  className="min-h-[44px] px-4 py-2 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors"
                >
                  {defaultStageForRole === 'doctor' ? (
                    <Stethoscope className="w-4 h-4" />
                  ) : defaultStageForRole === 'pharmacy' ? (
                    <Pill className="w-4 h-4" />
                  ) : (
                    <Activity className="w-4 h-4" />
                  )}
                  <span>
                    {defaultStageForRole === 'doctor'
                      ? 'Periksa Dokter'
                      : defaultStageForRole === 'pharmacy'
                        ? 'Input Apotek'
                        : 'Input / Edit Cek'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onCloseHistory}
                className="min-h-[44px] px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
