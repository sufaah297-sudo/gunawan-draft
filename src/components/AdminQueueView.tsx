import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  Banknote,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Pill,
  Play,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  SkipForward,
  Square,
  Stethoscope,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { calculateBmi } from '../constants/emr';
import {
  CLINIC_NAME,
  DEFAULT_CLINIC_PROFILE,
  DEFAULT_OPEN_DAYS,
  formatAdminIdentity,
  formatDateTimeWib,
  formatOpenDaysSummary,
  formatQueueNumber,
  formatRupiah,
  formatTimeWib,
  maskComplaint,
  maskName,
  maskPhone,
  normalizeOpenDays,
  resolveAdminAuthEmail,
  STAFF_ROLE_LABELS,
  WEEKDAY_OPTIONS,
  type PancengVillage,
} from '../constants/panceng';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  announcePatient3x,
  stopVoiceAnnouncement,
  unlockClinicAudio,
  type VoiceCallStatus,
  type VoiceDestination,
} from '../utils/voiceAnnouncement';
import {
  MAX_ALLERGIES_LENGTH,
  MAX_ANAMNESIS_LENGTH,
  MAX_BLOOD_PRESSURE_LENGTH,
  MAX_BLOOD_SUGAR_LENGTH,
  MAX_BODY_TEMP_LENGTH,
  MAX_CHRONIC_CONDITIONS_LENGTH,
  MAX_CLINIC_ADDRESS_LENGTH,
  MAX_CLINIC_HOURS_LENGTH,
  MAX_CLINIC_NAME_LENGTH,
  MAX_DOCTOR_DIAGNOSIS_LENGTH,
  MAX_DOCTOR_NAME_LENGTH,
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
  MAX_RM_NUMBER_LENGTH,
  MAX_SECONDARY_DIAGNOSES,
  MAX_SIP_NUMBER_LENGTH,
  MAX_SPO2_LENGTH,
  MAX_WEIGHT_KG_LENGTH,
  type BloodType,
  type ClinicProfile,
  type ClinicSession,
  type InsuranceType,
  type PatientEmrProfile,
  type PatientGender,
  type PatientRegistration,
  type PaymentStatus,
  type RegistrationStatus,
  type SatusehatMode,
  type SatusehatSyncStatus,
  type SecondaryDiagnosisItem,
  type StaffRole,
} from '../types/queue';
import { writeAuditLog } from '../utils/auditTrail';
import {
  fetchEmrProfilesByPhones,
  fetchNextRmNumberFromServer,
  fetchSingleEmrProfile,
} from '../utils/emrCache';
import {
  buildQueueSummaryPayloadFromRegistrations,
  safeMaskedName,
  safeMaskedPhone,
} from '../utils/queueSummary';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  ClinicWorkflowModals,
  type ActiveModalStage,
  type DoctorSavePayload,
  type NurseSavePayload,
} from './ClinicWorkflowModals';
import { LaporanView } from './LaporanView';
import { MedicalLetterModal, type MedicalLetterType } from './MedicalLetterModal';
import { RekamMedisView } from './RekamMedisView';
import { StaffAccountSection } from './StaffAccountSection';
import { WalkInQueueModal } from './WalkInQueueModal';

const OWNER_ADMIN_EMAILS = new Set(['sufaah297@gmail.com', 'farihulrouf@gmail.com']);
const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

interface AdminQueueViewProps {
  defaultSessionDate: string;
  openDays: number[];
  clinicProfile?: ClinicProfile;
  user: User | null;
  authReady: boolean;
}

type StatusFilter = 'all' | RegistrationStatus;
type AdminSectionTab = 'queue' | 'emr' | 'reports' | 'schedule' | 'account';

const STATUS_LABELS: Record<RegistrationStatus, string> = {
  waiting: 'Menunggu Suster',
  in_nurse: 'Cek Suster',
  ready_doctor: 'Menunggu Dokter',
  serving: 'Di Ruang Dokter',
  ready_pharmacy: 'Menunggu Apotek',
  in_pharmacy: 'Di Apotek',
  served: 'Selesai / Pulang',
  skipped: 'Dilewati',
};

const STATUS_CLASSES: Record<RegistrationStatus, string> = {
  waiting: 'text-amber-800 bg-amber-50 border-amber-200',
  in_nurse: 'text-sky-800 bg-sky-50 border-sky-200',
  ready_doctor: 'text-indigo-800 bg-indigo-50 border-indigo-200',
  serving: 'text-teal-800 bg-teal-50 border-teal-200',
  ready_pharmacy: 'text-violet-800 bg-violet-50 border-violet-200',
  in_pharmacy: 'text-emerald-800 bg-emerald-50 border-emerald-200',
  served: 'text-slate-700 bg-slate-100 border-slate-200',
  skipped: 'text-rose-800 bg-rose-50 border-rose-200',
};

const ROLE_BADGE_CLASSES: Record<StaffRole, string> = {
  admin: 'text-slate-800 bg-slate-100 border-slate-300',
  suster: 'text-sky-800 bg-sky-50 border-sky-200',
  dokter: 'text-teal-800 bg-teal-50 border-teal-200',
  apoteker: 'text-emerald-800 bg-emerald-50 border-emerald-200',
};

function mapRegistrationDoc(docSnap: {
  id: string;
  data: () => Record<string, any>;
}): PatientRegistration {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    sessionDate: String(d.sessionDate || ''),
    queueNumber: Number(d.queueNumber || 0),
    rmNumber: d.rmNumber ? String(d.rmNumber) : '',
    phone: d.phone ? String(d.phone) : '',
    patientName: String(d.patientName || ''),
    gender: d.gender as PatientGender | undefined,
    village: d.village,
    complaint: String(d.complaint || ''),
    anamnesis: d.anamnesis ? String(d.anamnesis) : '',
    status: d.status as RegistrationStatus,
    ticketCode: d.ticketCode ? String(d.ticketCode) : undefined,
    bloodPressure: d.bloodPressure ? String(d.bloodPressure) : '',
    bodyTemperature: d.bodyTemperature ? String(d.bodyTemperature) : '',
    bloodSugar: d.bloodSugar ? String(d.bloodSugar) : '',
    heartRate: d.heartRate ? String(d.heartRate) : '',
    respiratoryRate: d.respiratoryRate ? String(d.respiratoryRate) : '',
    spo2: d.spo2 ? String(d.spo2) : '',
    weightKg: d.weightKg ? String(d.weightKg) : '',
    heightCm: d.heightCm ? String(d.heightCm) : '',
    examinationNote: d.examinationNote ? String(d.examinationNote) : '',
    examinedAt: d.examinedAt?.toDate ? d.examinedAt.toDate() : null,
    icd10Code: d.icd10Code ? String(d.icd10Code) : '',
    icd10Name: d.icd10Name ? String(d.icd10Name) : '',
    icd10DisplayEn: d.icd10DisplayEn ? String(d.icd10DisplayEn) : '',
    secondaryDiagnoses: Array.isArray(d.secondaryDiagnoses)
      ? d.secondaryDiagnoses
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .slice(0, MAX_SECONDARY_DIAGNOSES)
          .map((item) => ({
            code: String(item.code || '').trim().toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH),
            name: String(item.name || '').trim().slice(0, MAX_ICD10_NAME_LENGTH),
            ...(item.displayEn
              ? { displayEn: String(item.displayEn).trim().slice(0, MAX_ICD10_DISPLAY_EN_LENGTH) }
              : {}),
          }))
          .filter((item) => item.code && item.name)
      : [],
    doctorDiagnosis: d.doctorDiagnosis ? String(d.doctorDiagnosis) : '',
    doctorName: d.doctorName ? String(d.doctorName) : '',
    doctorUid: d.doctorUid ? String(d.doctorUid) : '',
    doctorSip: d.doctorSip ? String(d.doctorSip) : '',
    medicalAction: d.medicalAction ? String(d.medicalAction) : '',
    prescription: d.prescription ? String(d.prescription) : '',
    followUpNote: d.followUpNote ? String(d.followUpNote) : '',
    doctorExaminedAt: d.doctorExaminedAt?.toDate ? d.doctorExaminedAt.toDate() : null,
    totalPayment:
      typeof d.totalPayment === 'number' && !Number.isNaN(d.totalPayment)
        ? d.totalPayment
        : null,
    paymentStatus: d.paymentStatus as PaymentStatus | undefined,
    pharmacyNote: d.pharmacyNote ? String(d.pharmacyNote) : '',
    dispensedAt: d.dispensedAt?.toDate ? d.dispensedAt.toDate() : null,
    satusehatStatus: d.satusehatStatus as SatusehatSyncStatus | undefined,
    satusehatMode: d.satusehatMode as SatusehatMode | undefined,
    satusehatEncounterId: d.satusehatEncounterId ? String(d.satusehatEncounterId) : '',
    satusehatConditionId: d.satusehatConditionId ? String(d.satusehatConditionId) : '',
    satusehatIhsNumber: d.satusehatIhsNumber ? String(d.satusehatIhsNumber) : '',
    satusehatSyncedAt: d.satusehatSyncedAt?.toDate ? d.satusehatSyncedAt.toDate() : null,
    isLocked: Boolean(d.isLocked),
    lockedAt: d.lockedAt?.toDate ? d.lockedAt.toDate() : null,
    lockedByUid: d.lockedByUid ? String(d.lockedByUid) : '',
    lockedByName: d.lockedByName ? String(d.lockedByName) : '',
    createdAt: d.createdAt?.toDate ? d.createdAt.toDate() : null,
    updatedAt: d.updatedAt?.toDate ? d.updatedAt.toDate() : null,
  };
}

function defaultDestinationForStatus(status: RegistrationStatus): VoiceDestination | undefined {
  if (status === 'in_nurse') return 'suster';
  if (status === 'serving') return 'dokter';
  if (status === 'in_pharmacy') return 'apotek';
  return undefined;
}

export function AdminQueueView({
  defaultSessionDate,
  openDays,
  clinicProfile = DEFAULT_CLINIC_PROFILE,
  user,
  authReady,
}: AdminQueueViewProps) {
  const [selectedDate, setSelectedDate] = useState(defaultSessionDate);
  const [staffRole, setStaffRole] = useState<StaffRole | null>(null);
  const [staffDisplayName, setStaffDisplayName] = useState<string>('');
  const [staffSipNumber, setStaffSipNumber] = useState<string>('');
  const [checkingStaff, setCheckingStaff] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authProviderHelpNeeded, setAuthProviderHelpNeeded] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  const [adminTab, setAdminTab] = useState<AdminSectionTab>('queue');
  const [adminStationPreview, setAdminStationPreview] = useState<StaffRole>('admin');

  const [draftOpenDays, setDraftOpenDays] = useState<number[]>(() => normalizeOpenDays(openDays));
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleFeedback, setScheduleFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [draftClinicName, setDraftClinicName] = useState(clinicProfile.clinicName);
  const [draftClinicAddress, setDraftClinicAddress] = useState(clinicProfile.clinicAddress);
  const [draftClinicHours, setDraftClinicHours] = useState(clinicProfile.clinicHours);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [session, setSession] = useState<ClinicSession | null>(null);
  const [registrations, setRegistrations] = useState<PatientRegistration[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedPatientIds, setExpandedPatientIds] = useState<Record<string, boolean>>({});

  const togglePatientExpanded = (patientId: string) => {
    setExpandedPatientIds((prev) => ({
      ...prev,
      [patientId]: !prev[patientId],
    }));
  };

  const [editingPatientId, setEditingPatientId] = useState<string | null>(null);
  const [editingStage, setEditingStage] = useState<ActiveModalStage | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [historyTargetPatient, setHistoryTargetPatient] = useState<PatientRegistration | null>(null);
  const [patientHistoryRows, setPatientHistoryRows] = useState<PatientRegistration[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [hasLoadedRegistrationsOnce, setHasLoadedRegistrationsOnce] = useState(false);
  const autoSyncedHistoryRef = useRef(false);

  const [emrByPhone, setEmrByPhone] = useState<Map<string, PatientEmrProfile>>(
    () => new Map()
  );
  const fetchedEmrPhonesRef = useRef<Set<string>>(new Set());
  const backfilledSummaryDatesRef = useRef<Set<string>>(new Set());
  const [walkInModalOpen, setWalkInModalOpen] = useState(false);
  const [walkInInitialPatient, setWalkInInitialPatient] = useState<PatientEmrProfile | null>(null);
  const [letterModalTarget, setLetterModalTarget] = useState<{
    visit: PatientRegistration;
    type: MedicalLetterType;
  } | null>(null);

  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('panceng_clinic_voice_enabled');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [voiceStatus, setVoiceStatus] = useState<VoiceCallStatus | null>(null);

  const isStaffVerified = staffRole !== null;
  const effectiveRole: StaffRole =
    staffRole === 'admin' ? adminStationPreview : (staffRole ?? 'admin');

  useEffect(() => {
    setDraftOpenDays(normalizeOpenDays(openDays));
  }, [openDays]);

  useEffect(() => {
    setDraftClinicName(clinicProfile.clinicName);
    setDraftClinicAddress(clinicProfile.clinicAddress);
    setDraftClinicHours(clinicProfile.clinicHours);
  }, [clinicProfile.clinicName, clinicProfile.clinicAddress, clinicProfile.clinicHours]);

  useEffect(() => {
    return () => {
      stopVoiceAnnouncement();
    };
  }, []);

  useEffect(() => {
    if (!editingPatientId && !historyTargetPatient && !walkInModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (walkInModalOpen) {
        setWalkInModalOpen(false);
        setWalkInInitialPatient(null);
      } else if (historyTargetPatient) {
        setHistoryTargetPatient(null);
      } else if (editingPatientId && !modalBusy) {
        setEditingPatientId(null);
        setEditingStage(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingPatientId, historyTargetPatient, walkInModalOpen, modalBusy]);

  const toggleVoiceEnabled = () => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('panceng_clinic_voice_enabled', String(next));
      } catch {
        // Ignore storage error
      }
      if (!next) {
        stopVoiceAnnouncement(setVoiceStatus);
      }
      return next;
    });
  };

  // Verify authenticated user role in real time (Owner Gmail -> admin, or /admins/{uid} -> admin|suster|dokter|apoteker)
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setStaffRole(null);
      setStaffDisplayName('');
      setStaffSipNumber('');
      setCheckingStaff(false);
      return;
    }

    const isOwner = Boolean(
      user.email && OWNER_ADMIN_EMAILS.has(user.email.toLowerCase()) && user.emailVerified
    );
    setCheckingStaff(true);

    const unsubscribe = onSnapshot(
      doc(db, 'admins', user.uid),
      (staffSnap) => {
        if (isOwner) {
          const docData = staffSnap.exists() ? staffSnap.data() : null;
          setStaffRole('admin');
          setStaffDisplayName(
            docData?.displayName
              ? String(docData.displayName)
              : user.displayName || 'Pemilik Klinik'
          );
          setStaffSipNumber(docData?.sipNumber ? String(docData.sipNumber) : '');
          setCheckingStaff(false);
          return;
        }

        if (staffSnap.exists()) {
          const data = staffSnap.data();
          const rawRole = String(data.role || 'admin');
          const resolvedRole: StaffRole =
            rawRole === 'suster' || rawRole === 'dokter' || rawRole === 'apoteker'
              ? rawRole
              : 'admin';
          setStaffRole(resolvedRole);
          setStaffDisplayName(
            data.displayName ? String(data.displayName) : formatAdminIdentity(user.email)
          );
          setStaffSipNumber(data.sipNumber ? String(data.sipNumber) : '');
        } else {
          setStaffRole(null);
          setStaffDisplayName('');
          setStaffSipNumber('');
        }
        setCheckingStaff(false);
      },
      () => {
        if (isOwner) {
          setStaffRole('admin');
          setStaffDisplayName(user.displayName || 'Pemilik Klinik');
          setStaffSipNumber('');
        } else {
          setStaffRole(null);
          setStaffDisplayName('');
          setStaffSipNumber('');
        }
        setCheckingStaff(false);
      }
    );

    return unsubscribe;
  }, [authReady, user]);

  // Listen to clinicSession for selectedDate when staff verified
  useEffect(() => {
    if (!authReady || !user || !isStaffVerified) {
      setSession(null);
      return;
    }

    const sessionRef = doc(db, 'clinicSessions', selectedDate);
    const unsubscribe = onSnapshot(
      sessionRef,
      (snap) => {
        if (!snap.exists()) {
          setSession(null);
          return;
        }
        const data = snap.data();
        setSession({
          sessionDate: String(data.sessionDate || selectedDate),
          lastQueueNumber: Number(data.lastQueueNumber || 0),
          currentServingNumber: Number(data.currentServingNumber || 0),
          lastServedNumber: Number(data.lastServedNumber || 0),
          servedCount: Number(data.servedCount || 0),
          isOpen: Boolean(data.isOpen),
          updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : null,
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `clinicSessions/${selectedDate}`);
      }
    );

    return unsubscribe;
  }, [authReady, user, isStaffVerified, selectedDate]);

  // Listen to registrations for selectedDate when staff verified
  useEffect(() => {
    if (!authReady || !user || !isStaffVerified) {
      setRegistrations([]);
      setHasLoadedRegistrationsOnce(false);
      return;
    }

    setLoadingList(true);
    const q = query(
      collection(db, 'registrations'),
      where('sessionDate', '==', selectedDate),
      limit(200)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const rows: PatientRegistration[] = snapshot.docs.map((docSnap) =>
          mapRegistrationDoc(docSnap)
        );
        rows.sort((a, b) => a.queueNumber - b.queueNumber);
        setRegistrations(rows);
        setLoadingList(false);
        setHasLoadedRegistrationsOnce(true);
      },
      (error) => {
        setLoadingList(false);
        handleFirestoreError(error, OperationType.LIST, 'registrations');
      }
    );

    return unsubscribe;
  }, [authReady, user, isStaffVerified, selectedDate]);

  const upsertCachedEmrProfile = useCallback((profile: PatientEmrProfile) => {
    if (!profile.phone) return;
    fetchedEmrPhonesRef.current.add(profile.phone);
    setEmrByPhone((prev) => {
      const next = new Map(prev);
      next.set(profile.phone, profile);
      return next;
    });
  }, []);

  const ensureEmrLoadedForPhones = useCallback(
    async (phones: string[]) => {
      if (!authReady || !user || !isStaffVerified) return;
      const missingPhones = Array.from(
        new Set(
          phones.filter((p) => p && !fetchedEmrPhonesRef.current.has(p))
        )
      );
      if (missingPhones.length === 0) return;

      for (const p of missingPhones) {
        fetchedEmrPhonesRef.current.add(p);
      }

      try {
        const loaded = await fetchEmrProfilesByPhones(missingPhones);
        if (loaded.length > 0) {
          setEmrByPhone((prev) => {
            const next = new Map(prev);
            for (const profile of loaded) {
              next.set(profile.phone, profile);
            }
            return next;
          });
        }
      } catch {
        for (const p of missingPhones) {
          fetchedEmrPhonesRef.current.delete(p);
        }
      }
    },
    [authReady, user, isStaffVerified]
  );

  // Clear cached EMR when staff logs out
  useEffect(() => {
    if (!authReady || !user || !isStaffVerified) {
      setEmrByPhone(new Map());
      fetchedEmrPhonesRef.current.clear();
      backfilledSummaryDatesRef.current.clear();
    }
  }, [authReady, user, isStaffVerified]);

  // Fetch EMR profiles only for patients in the currently loaded queue session
  useEffect(() => {
    if (!authReady || !user || !isStaffVerified || registrations.length === 0) {
      return;
    }
    void ensureEmrLoadedForPhones(registrations.map((r) => r.phone));
  }, [authReady, user, isStaffVerified, registrations, ensureEmrLoadedForPhones]);

  // One-time backfill of queue_summary/{selectedDate} if registrations exist without a summary doc
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !isStaffVerified ||
      !hasLoadedRegistrationsOnce ||
      registrations.length === 0 ||
      backfilledSummaryDatesRef.current.has(selectedDate)
    ) {
      return;
    }
    backfilledSummaryDatesRef.current.add(selectedDate);

    const ensureSummaryDoc = async () => {
      try {
        const summaryRef = doc(db, 'queue_summary', selectedDate);
        const snap = await getDoc(summaryRef);
        const existingData = snap.exists() ? snap.data() : null;
        const needsSync =
          !existingData ||
          Number(existingData.totalPasienSesiIni || 0) !== registrations.length ||
          (registrations.length > 0 &&
            (!Array.isArray(existingData.daftarRingkas) ||
              existingData.daftarRingkas.length === 0));
        if (needsSync) {
          await setDoc(
            summaryRef,
            buildQueueSummaryPayloadFromRegistrations(selectedDate, registrations)
          );
        }
      } catch (err) {
        console.error('Gagal menyinkronkan ringkasan antrian:', err);
      }
    };

    void ensureSummaryDoc();
  }, [authReady, user, isStaffVerified, hasLoadedRegistrationsOnce, selectedDate, registrations]);

  const activeModalPatient = editingPatientId
    ? registrations.find((r) => r.id === editingPatientId) ?? null
    : null;
  const activeHistoryPhone = historyTargetPatient?.phone || activeModalPatient?.phone || '';

  const fetchPatientHistory = async (phone: string) => {
    if (!phone) {
      setPatientHistoryRows([]);
      setLoadingHistory(false);
      return;
    }

    setLoadingHistory(true);
    try {
      const q = query(collection(db, 'registrations'), where('phone', '==', phone), limit(50));
      const snapshot = await getDocs(q);
      const rows = snapshot.docs.map((docSnap) => mapRegistrationDoc(docSnap));
      rows.sort((a, b) => {
        const dateCmp = b.sessionDate.localeCompare(a.sessionDate);
        if (dateCmp !== 0) return dateCmp;
        const timeA = a.createdAt?.getTime() ?? 0;
        const timeB = b.createdAt?.getTime() ?? 0;
        if (timeB !== timeA) return timeB - timeA;
        return b.queueNumber - a.queueNumber;
      });
      setPatientHistoryRows(rows);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'registrations');
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (!authReady || !user || !isStaffVerified || !activeHistoryPhone) {
      if (!activeHistoryPhone) {
        setPatientHistoryRows([]);
        setLoadingHistory(false);
      }
      return;
    }
    void fetchPatientHistory(activeHistoryPhone);
  }, [authReady, user, isStaffVerified, activeHistoryPhone]);

  const counts = useMemo(() => {
    const res = {
      total: registrations.length,
      waiting: 0,
      in_nurse: 0,
      ready_doctor: 0,
      serving: 0,
      ready_pharmacy: 0,
      in_pharmacy: 0,
      served: 0,
      skipped: 0,
      revenueToday: 0,
    };
    for (const r of registrations) {
      res[r.status]++;
      if (r.paymentStatus === 'paid' && typeof r.totalPayment === 'number') {
        res.revenueToday += r.totalPayment;
      }
    }
    return res;
  }, [registrations]);

  const filteredRegistrations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return registrations.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      const rmNum = item.rmNumber || emrByPhone.get(item.phone)?.rmNumber || '';
      return (
        item.patientName.toLowerCase().includes(q) ||
        item.village.toLowerCase().includes(q) ||
        item.complaint.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q) ||
        rmNum.toLowerCase().includes(q) ||
        (item.icd10Code || '').toLowerCase().includes(q) ||
        (item.doctorDiagnosis || '').toLowerCase().includes(q) ||
        (item.ticketCode || '').toLowerCase().includes(q) ||
        formatQueueNumber(item.queueNumber).includes(q)
      );
    });
  }, [registrations, statusFilter, searchQuery, emrByPhone]);

  const QUEUE_PAGE_SIZE = 10;
  const totalQueuePages = Math.max(1, Math.ceil(filteredRegistrations.length / QUEUE_PAGE_SIZE));
  const safeQueuePage = Math.min(currentPage, totalQueuePages);
  const queueStartIndex = (safeQueuePage - 1) * QUEUE_PAGE_SIZE;
  const paginatedRegistrations = useMemo(
    () => filteredRegistrations.slice(queueStartIndex, queueStartIndex + QUEUE_PAGE_SIZE),
    [filteredRegistrations, queueStartIndex]
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, searchQuery, selectedDate, adminStationPreview]);

  const openModalForStage = (patient: PatientRegistration, stage: ActiveModalStage) => {
    setEditingPatientId(patient.id);
    setEditingStage(stage);
    setModalFeedback(null);
  };

  const closeWorkflowModal = () => {
    setEditingPatientId(null);
    setEditingStage(null);
    setModalFeedback(null);
  };

  const handlePasswordSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthProviderHelpNeeded(false);

    const resolvedEmail = resolveAdminAuthEmail(loginUsername);
    if (!resolvedEmail) {
      setAuthError('Masukkan username petugas (contoh: suster1, dokter, apoteker, atau admin).');
      return;
    }
    if (!loginPassword) {
      setAuthError('Masukkan password.');
      return;
    }

    setSigningIn(true);
    try {
      await signInWithEmailAndPassword(auth, resolvedEmail, loginPassword);
      setLoginPassword('');
    } catch (error) {
      const code = (error as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setAuthProviderHelpNeeded(true);
        setAuthError(
          'Login Username & Password belum diaktifkan di Firebase Console. Aktifkan metode Email/Password di Firebase Console terlebih dahulu.'
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password'
      ) {
        setAuthError(
          'Username atau password salah / akun belum dibuat. Admin klinik dapat membuat akun Suster, Dokter, dan Apoteker melalui tab Akun.'
        );
      } else if (code === 'auth/too-many-requests') {
        setAuthError('Terlalu banyak percobaan gagal. Silakan tunggu beberapa menit lalu coba lagi.');
      } else {
        setAuthError('Gagal masuk dengan username dan password. Silakan coba lagi.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthProviderHelpNeeded(false);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal masuk dengan Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Login Google gagal atau dibatalkan. Silakan coba lagi.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleToggleDay = (dayValue: number) => {
    setScheduleFeedback(null);
    setDraftOpenDays((prev) => {
      const next = prev.includes(dayValue)
        ? prev.filter((d) => d !== dayValue)
        : [...prev, dayValue];
      return normalizeOpenDays(next);
    });
  };

  const handleSaveSchedule = async () => {
    setScheduleBusy(true);
    setScheduleFeedback(null);
    const cleanedDays = normalizeOpenDays(draftOpenDays);
    try {
      await setDoc(doc(db, 'clinicSettings', 'schedule'), {
        openDays: cleanedDays,
        clinicName: clinicProfile.clinicName.slice(0, MAX_CLINIC_NAME_LENGTH),
        clinicAddress: clinicProfile.clinicAddress.slice(0, MAX_CLINIC_ADDRESS_LENGTH),
        clinicHours: clinicProfile.clinicHours.slice(0, MAX_CLINIC_HOURS_LENGTH),
        updatedAt: serverTimestamp(),
      });
      setScheduleFeedback({
        type: 'success',
        text: `Jadwal hari buka berhasil disimpan (${formatOpenDaysSummary(cleanedDays)}).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'clinicSettings/schedule');
    } finally {
      setScheduleBusy(false);
    }
  };

  const handleSaveClinicProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);
    const cleanedName = draftClinicName.trim().slice(0, MAX_CLINIC_NAME_LENGTH);
    const cleanedAddress = draftClinicAddress.trim().slice(0, MAX_CLINIC_ADDRESS_LENGTH);
    const cleanedHours = draftClinicHours.trim().slice(0, MAX_CLINIC_HOURS_LENGTH);

    if (cleanedName.length < 2) {
      setProfileFeedback({ type: 'error', text: 'Nama klinik / praktik minimal 2 karakter.' });
      return;
    }
    if (cleanedAddress.length < 3) {
      setProfileFeedback({ type: 'error', text: 'Alamat klinik minimal 3 karakter.' });
      return;
    }
    if (cleanedHours.length < 3) {
      setProfileFeedback({ type: 'error', text: 'Jam operasional minimal 3 karakter.' });
      return;
    }

    setProfileBusy(true);
    try {
      await setDoc(doc(db, 'clinicSettings', 'schedule'), {
        openDays: normalizeOpenDays(openDays),
        clinicName: cleanedName,
        clinicAddress: cleanedAddress,
        clinicHours: cleanedHours,
        updatedAt: serverTimestamp(),
      });
      setProfileFeedback({
        type: 'success',
        text: `Identitas klinik "${cleanedName}" berhasil diperbarui dan langsung tampil di seluruh halaman & cetakan.`,
      });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, 'clinicSettings/schedule');
      } catch {
        // Logged
      }
      setProfileFeedback({
        type: 'error',
        text: 'Gagal menyimpan identitas klinik. Pastikan Anda login sebagai Admin.',
      });
    } finally {
      setProfileBusy(false);
    }
  };

  const computeSessionAggregates = (updatedRows: PatientRegistration[]) => {
    const currentServing = updatedRows.find((r) => r.status === 'serving')?.queueNumber ?? 0;
    const finishedRows = updatedRows.filter((r) => r.status === 'served');
    const lastServedNumber =
      finishedRows.length > 0 ? Math.max(...finishedRows.map((r) => r.queueNumber)) : 0;
    const maxQueue =
      updatedRows.length > 0 ? Math.max(...updatedRows.map((r) => r.queueNumber)) : 0;

    return {
      currentServingNumber: currentServing,
      lastServedNumber,
      servedCount: finishedRows.length,
      lastQueueNumber: Math.max(session?.lastQueueNumber ?? 0, maxQueue),
    };
  };

  const buildPublicQueuePayload = (row: PatientRegistration, status: RegistrationStatus) => ({
    sessionDate: row.sessionDate,
    queueNumber: row.queueNumber,
    maskedName: safeMaskedName(row.patientName),
    maskedPhone: safeMaskedPhone(row.phone),
    maskedComplaint: maskComplaint(),
    gender: row.gender || 'Laki-laki',
    village: row.village,
    status,
    createdAt: row.createdAt ? Timestamp.fromDate(row.createdAt) : serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const upsertSessionDoc = async (updatedRows: PatientRegistration[]) => {
    const agg = computeSessionAggregates(updatedRows);
    const sessionRef = doc(db, 'clinicSessions', selectedDate);
    await setDoc(sessionRef, {
      sessionDate: selectedDate,
      ...agg,
      isOpen: session ? session.isOpen : true,
      updatedAt: serverTimestamp(),
    });
  };

  const speakForStatus = (row: PatientRegistration, destination?: VoiceDestination) => {
    if (!voiceEnabled) {
      setVoiceEnabled(true);
      try {
        localStorage.setItem('panceng_clinic_voice_enabled', 'true');
      } catch {
        // Ignore storage error
      }
    }
    unlockClinicAudio(false);
    announcePatient3x(
      {
        queueNumber: row.queueNumber,
        patientName: row.patientName,
        village: row.village,
        destination,
      },
      setVoiceStatus
    );
  };

  const handleSetStatus = async (
    target: PatientRegistration,
    nextStatus: RegistrationStatus,
    options?: {
      openStageAfter?: ActiveModalStage;
      voiceDestination?: VoiceDestination;
      customMessage?: string;
    }
  ) => {
    if (target.isLocked) {
      setActionMessage(
        `Rekam medis No. ${formatQueueNumber(target.queueNumber)} (${target.patientName}) sudah dikunci permanen dan statusnya tidak dapat diubah.`
      );
      return;
    }

    if (options?.voiceDestination && voiceEnabled) {
      unlockClinicAudio(true);
    }

    setActionBusy(true);
    setActionMessage(null);
    let activeOpType: OperationType = OperationType.UPDATE;
    let activePath = `registrations/${target.id}`;
    try {
      // Only Doktor/Admin can auto-move an existing 'serving' patient to 'ready_pharmacy' when calling another into doctor room
      const previousServing =
        nextStatus === 'serving' && (staffRole === 'admin' || staffRole === 'dokter')
          ? registrations.find(
              (r) => r.status === 'serving' && r.id !== target.id && !r.isLocked
            )
          : undefined;

      const updatedRows = registrations.map((r) => {
        if (r.id === target.id) return { ...r, status: nextStatus };
        if (previousServing && r.id === previousServing.id) {
          return { ...r, status: 'ready_pharmacy' as const };
        }
        return r;
      });

      if (previousServing) {
        activeOpType = OperationType.UPDATE;
        activePath = `registrations/${previousServing.id}`;
        await updateDoc(doc(db, 'registrations', previousServing.id), {
          status: 'ready_pharmacy',
          updatedAt: serverTimestamp(),
        });

        activeOpType = OperationType.WRITE;
        activePath = `publicQueue/${previousServing.id}`;
        await setDoc(
          doc(db, 'publicQueue', previousServing.id),
          buildPublicQueuePayload(previousServing, 'ready_pharmacy')
        );
      }

      activeOpType = OperationType.UPDATE;
      activePath = `registrations/${target.id}`;
      await updateDoc(doc(db, 'registrations', target.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      activeOpType = OperationType.WRITE;
      activePath = `publicQueue/${target.id}`;
      await setDoc(
        doc(db, 'publicQueue', target.id),
        buildPublicQueuePayload(target, nextStatus)
      );

      activeOpType = OperationType.WRITE;
      activePath = `clinicSessions/${selectedDate}`;
      await upsertSessionDoc(updatedRows);

      activeOpType = OperationType.WRITE;
      activePath = `queue_summary/${selectedDate}`;
      await setDoc(
        doc(db, 'queue_summary', selectedDate),
        buildQueueSummaryPayloadFromRegistrations(selectedDate, updatedRows)
      );

      if (user?.uid && target.phone) {
        void writeAuditLog({
          registrationId: target.id,
          patientPhone: target.phone,
          patientName: target.patientName,
          rmNumber: target.rmNumber,
          action: 'status_change',
          actorUid: user.uid,
          actorName: staffDisplayName || formatAdminIdentity(user.email) || clinicProfile.clinicName || CLINIC_NAME,
          actorRole: staffRole ?? 'admin',
          summary: `Status antrian diubah dari "${STATUS_LABELS[target.status]}" menjadi "${STATUS_LABELS[nextStatus]}"`,
          changedFields: ['status'],
        });
      }

      if (options?.openStageAfter) {
        openModalForStage(target, options.openStageAfter);
      } else if (editingPatientId === target.id) {
        closeWorkflowModal();
      }

      const dest = options?.voiceDestination ?? defaultDestinationForStatus(nextStatus);
      const destLabel =
        dest === 'suster'
          ? 'masuk ke ruangan cek suster'
          : dest === 'dokter'
            ? 'masuk ke ruangan dokter'
            : dest === 'apotek'
              ? 'ke loket pengambilan obat'
              : `menjadi ${STATUS_LABELS[nextStatus]}`;

      setActionMessage(
        options?.customMessage ??
          `No. ${formatQueueNumber(target.queueNumber)} (${target.patientName}) dipanggil ${destLabel}.`
      );

      if (dest && voiceEnabled && options?.voiceDestination) {
        announcePatient3x(
          {
            queueNumber: target.queueNumber,
            patientName: target.patientName,
            village: target.village,
            destination: dest,
          },
          setVoiceStatus
        );
      }
    } catch (error) {
      handleFirestoreError(error, activeOpType, activePath);
    } finally {
      setActionBusy(false);
    }
  };

  // Helper to ensure RM number & sync allergies/chronic alerts to patientEmrProfiles
  const syncEmrDuringClinicalSave = async (
    target: PatientRegistration,
    allergiesValue?: string,
    chronicValue?: string
  ): Promise<{ resolvedRm: string; updatedProfile: PatientEmrProfile | null }> => {
    if (!target.phone || staffRole === 'apoteker') {
      return { resolvedRm: target.rmNumber || '', updatedProfile: null };
    }

    let existingEmr = emrByPhone.get(target.phone) ?? null;
    if (!existingEmr) {
      try {
        existingEmr = await fetchSingleEmrProfile(target.phone);
      } catch {
        existingEmr = null;
      }
    }

    const knownRms = Array.from(emrByPhone.values())
      .map((p) => p.rmNumber)
      .filter(Boolean);
    const resolvedRm = (
      target.rmNumber ||
      existingEmr?.rmNumber ||
      (await fetchNextRmNumberFromServer(knownRms))
    ).slice(0, MAX_RM_NUMBER_LENGTH);

    const hasAlertChanges = allergiesValue !== undefined || chronicValue !== undefined;
    const emrRef = doc(db, 'patientEmrProfiles', target.phone);
    const nextAllergies =
      allergiesValue !== undefined
        ? allergiesValue.trim().slice(0, MAX_ALLERGIES_LENGTH)
        : existingEmr?.allergies || '';
    const nextChronic =
      chronicValue !== undefined
        ? chronicValue.trim().slice(0, MAX_CHRONIC_CONDITIONS_LENGTH)
        : existingEmr?.chronicConditions || '';

    if (!existingEmr) {
      await setDoc(emrRef, {
        phone: target.phone,
        rmNumber: resolvedRm,
        patientName: target.patientName,
        gender: target.gender || 'Laki-laki',
        village: target.village,
        bloodType: '-',
        insuranceType: 'Umum',
        allergies: nextAllergies,
        chronicConditions: nextChronic,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        resolvedRm,
        updatedProfile: {
          phone: target.phone,
          rmNumber: resolvedRm,
          patientName: target.patientName,
          gender: target.gender || 'Laki-laki',
          village: target.village,
          bloodType: '-',
          insuranceType: 'Umum',
          allergies: nextAllergies,
          chronicConditions: nextChronic,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      };
    }

    if (hasAlertChanges) {
      await updateDoc(emrRef, {
        ...(allergiesValue !== undefined ? { allergies: nextAllergies } : {}),
        ...(chronicValue !== undefined ? { chronicConditions: nextChronic } : {}),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      resolvedRm,
      updatedProfile: {
        ...existingEmr,
        rmNumber: resolvedRm || existingEmr.rmNumber,
        allergies: nextAllergies,
        chronicConditions: nextChronic,
        updatedAt: new Date(),
      },
    };
  };

  // Stage 1: Nurse Save (strictly nurse-allowed keys in firestore.rules)
  const handleSaveNurse = async (
    target: PatientRegistration,
    values: NurseSavePayload,
    advanceToReadyDoctor: boolean
  ) => {
    if (target.isLocked) {
      setModalFeedback({
        type: 'error',
        text: 'Rekam medis kunjungan ini sudah dikunci permanen dan tidak dapat diubah.',
      });
      return;
    }

    const anamnesis = values.anamnesis.trim().slice(0, MAX_ANAMNESIS_LENGTH);
    const bp = values.bloodPressure.trim().slice(0, MAX_BLOOD_PRESSURE_LENGTH);
    const temp = values.bodyTemperature.trim().slice(0, MAX_BODY_TEMP_LENGTH);
    const sugar = values.bloodSugar.trim().slice(0, MAX_BLOOD_SUGAR_LENGTH);
    const hr = values.heartRate.trim().slice(0, MAX_HEART_RATE_LENGTH);
    const rr = values.respiratoryRate.trim().slice(0, MAX_RESPIRATORY_RATE_LENGTH);
    const spo2 = values.spo2.trim().slice(0, MAX_SPO2_LENGTH);
    const weightKg = values.weightKg.trim().slice(0, MAX_WEIGHT_KG_LENGTH);
    const heightCm = values.heightCm.trim().slice(0, MAX_HEIGHT_CM_LENGTH);
    const note = values.examinationNote.trim().slice(0, MAX_EXAM_NOTE_LENGTH);

    setModalBusy(true);
    setModalFeedback(null);
    setActionMessage(null);
    let activeOpType: OperationType = OperationType.UPDATE;
    let activePath = `registrations/${target.id}`;
    try {
      const nextStatus: RegistrationStatus = advanceToReadyDoctor ? 'ready_doctor' : target.status;

      activeOpType = OperationType.WRITE;
      activePath = target.phone ? `patientEmrProfiles/${target.phone}` : `registrations/${target.id}`;
      const { resolvedRm, updatedProfile } = await syncEmrDuringClinicalSave(
        target,
        values.allergies,
        values.chronicConditions
      );
      if (updatedProfile) {
        upsertCachedEmrProfile(updatedProfile);
      }

      activeOpType = OperationType.UPDATE;
      activePath = `registrations/${target.id}`;
      await updateDoc(doc(db, 'registrations', target.id), {
        ...(advanceToReadyDoctor ? { status: 'ready_doctor' } : {}),
        ...(resolvedRm ? { rmNumber: resolvedRm } : {}),
        anamnesis,
        bloodPressure: bp,
        bodyTemperature: temp,
        bloodSugar: sugar,
        heartRate: hr,
        respiratoryRate: rr,
        spo2,
        weightKg,
        heightCm,
        examinationNote: note,
        examinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const updatedRows = advanceToReadyDoctor
        ? registrations.map((r) => (r.id === target.id ? { ...r, status: nextStatus } : r))
        : registrations;

      if (advanceToReadyDoctor) {
        activeOpType = OperationType.WRITE;
        activePath = `publicQueue/${target.id}`;
        await setDoc(
          doc(db, 'publicQueue', target.id),
          buildPublicQueuePayload(target, nextStatus)
        );

        activeOpType = OperationType.WRITE;
        activePath = `clinicSessions/${selectedDate}`;
        await upsertSessionDoc(updatedRows);

        activeOpType = OperationType.WRITE;
        activePath = `queue_summary/${selectedDate}`;
        await setDoc(
          doc(db, 'queue_summary', selectedDate),
          buildQueueSummaryPayloadFromRegistrations(selectedDate, updatedRows)
        );
      }

      if (user?.uid && target.phone) {
        const vitalsSummary = [
          bp ? `TD ${bp}` : '',
          temp ? `Suhu ${temp}°C` : '',
          sugar ? `GDS ${sugar}` : '',
          hr ? `Nadi ${hr}` : '',
        ]
          .filter(Boolean)
          .join(', ');
        void writeAuditLog({
          registrationId: target.id,
          patientPhone: target.phone,
          patientName: target.patientName,
          rmNumber: resolvedRm || target.rmNumber,
          action: 'nurse_vitals',
          actorUid: user.uid,
          actorName: staffDisplayName || formatAdminIdentity(user.email) || clinicProfile.clinicName || CLINIC_NAME,
          actorRole: staffRole ?? 'suster',
          summary: `Input TTV & asesmen suster${vitalsSummary ? ` (${vitalsSummary})` : ''}${advanceToReadyDoctor ? ' · Lanjut ke Dokter' : ''}`,
          changedFields: [
            'anamnesis',
            'bloodPressure',
            'bodyTemperature',
            'bloodSugar',
            'examinationNote',
            ...(advanceToReadyDoctor ? ['status'] : []),
          ],
        });
      }

      if (target.phone) {
        void fetchPatientHistory(target.phone);
      }

      if (advanceToReadyDoctor) {
        closeWorkflowModal();
        setActionMessage(
          `Rekap suster No. ${formatQueueNumber(target.queueNumber)} (${target.patientName}) disimpan & pasien antri menunggu Dokter.`
        );
      } else {
        setModalFeedback({
          type: 'success',
          text: `Data cek suster No. ${formatQueueNumber(target.queueNumber)} berhasil disimpan.`,
        });
      }
    } catch (error) {
      handleFirestoreError(error, activeOpType, activePath);
    } finally {
      setModalBusy(false);
    }
  };

  // Stage 2: Doctor Save (strictly doctor-allowed keys in firestore.rules)
  const handleSaveDoctor = async (
    target: PatientRegistration,
    values: DoctorSavePayload,
    advanceToPharmacy: boolean
  ) => {
    if (target.isLocked) {
      setModalFeedback({
        type: 'error',
        text: 'Rekam medis kunjungan ini sudah dikunci permanen dan tidak dapat diubah.',
      });
      return;
    }

    const icd10Code = values.icd10Code.trim().toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH);
    const icd10Name = values.icd10Name.trim().slice(0, MAX_ICD10_NAME_LENGTH);
    const icd10DisplayEn = (values.icd10DisplayEn || '')
      .trim()
      .slice(0, MAX_ICD10_DISPLAY_EN_LENGTH);
    const secondaryDiagnoses: SecondaryDiagnosisItem[] = Array.isArray(values.secondaryDiagnoses)
      ? values.secondaryDiagnoses
          .slice(0, MAX_SECONDARY_DIAGNOSES)
          .map((item) => {
            const code = (item.code || '').trim().toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH);
            const name = (item.name || '').trim().slice(0, MAX_ICD10_NAME_LENGTH);
            const displayEn = (item.displayEn || '')
              .trim()
              .slice(0, MAX_ICD10_DISPLAY_EN_LENGTH);
            return {
              code,
              name,
              ...(displayEn ? { displayEn } : {}),
            };
          })
          .filter((item) => item.code && item.name)
      : [];
    const diagnosis = values.doctorDiagnosis.trim().slice(0, MAX_DOCTOR_DIAGNOSIS_LENGTH);
    const medicalAction = values.medicalAction.trim().slice(0, MAX_MEDICAL_ACTION_LENGTH);
    const rx = values.prescription.trim().slice(0, MAX_PRESCRIPTION_LENGTH);
    const followUpNote = values.followUpNote.trim().slice(0, MAX_FOLLOW_UP_NOTE_LENGTH);

    setModalBusy(true);
    setModalFeedback(null);
    setActionMessage(null);
    let activeOpType: OperationType = OperationType.UPDATE;
    let activePath = `registrations/${target.id}`;
    try {
      const shouldLock = Boolean(values.lockRecord);
      const nextStatus: RegistrationStatus = advanceToPharmacy
        ? 'ready_pharmacy'
        : shouldLock && (target.status === 'ready_doctor' || target.status === 'serving')
          ? 'served'
          : target.status;

      activeOpType = OperationType.WRITE;
      activePath = target.phone ? `patientEmrProfiles/${target.phone}` : `registrations/${target.id}`;
      const { resolvedRm, updatedProfile } = await syncEmrDuringClinicalSave(
        target,
        values.allergies,
        values.chronicConditions
      );
      if (updatedProfile) {
        upsertCachedEmrProfile(updatedProfile);
      }

      const resolvedDoctorName = (
        staffDisplayName ||
        formatAdminIdentity(user?.email) ||
        clinicProfile.clinicName ||
        CLINIC_NAME
      )
        .trim()
        .slice(0, MAX_DOCTOR_NAME_LENGTH);
      const resolvedDoctorSip = staffSipNumber.trim().slice(0, MAX_SIP_NUMBER_LENGTH);

      const updateFields: Record<string, unknown> = {
        ...(nextStatus !== target.status ? { status: nextStatus } : {}),
        ...(resolvedRm ? { rmNumber: resolvedRm } : {}),
        icd10Code,
        icd10Name,
        icd10DisplayEn,
        secondaryDiagnoses,
        doctorDiagnosis: diagnosis,
        doctorName: resolvedDoctorName,
        doctorUid: user?.uid || '',
        doctorSip: resolvedDoctorSip,
        medicalAction,
        prescription: rx,
        followUpNote,
        doctorExaminedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (shouldLock) {
        updateFields.isLocked = true;
        updateFields.lockedAt = serverTimestamp();
        updateFields.lockedByUid = user?.uid || '';
        updateFields.lockedByName = resolvedDoctorName;
      }

      if (values.includeVitals) {
        updateFields.anamnesis = (values.anamnesis || '').trim().slice(0, MAX_ANAMNESIS_LENGTH);
        updateFields.bloodPressure = (values.bloodPressure || '').trim().slice(0, MAX_BLOOD_PRESSURE_LENGTH);
        updateFields.bodyTemperature = (values.bodyTemperature || '').trim().slice(0, MAX_BODY_TEMP_LENGTH);
        updateFields.bloodSugar = (values.bloodSugar || '').trim().slice(0, MAX_BLOOD_SUGAR_LENGTH);
        updateFields.heartRate = (values.heartRate || '').trim().slice(0, MAX_HEART_RATE_LENGTH);
        updateFields.respiratoryRate = (values.respiratoryRate || '').trim().slice(0, MAX_RESPIRATORY_RATE_LENGTH);
        updateFields.spo2 = (values.spo2 || '').trim().slice(0, MAX_SPO2_LENGTH);
        updateFields.weightKg = (values.weightKg || '').trim().slice(0, MAX_WEIGHT_KG_LENGTH);
        updateFields.heightCm = (values.heightCm || '').trim().slice(0, MAX_HEIGHT_CM_LENGTH);
        updateFields.examinationNote = (values.examinationNote || '').trim().slice(0, MAX_EXAM_NOTE_LENGTH);
        updateFields.examinedAt = serverTimestamp();
      }

      activeOpType = OperationType.UPDATE;
      activePath = `registrations/${target.id}`;
      await updateDoc(doc(db, 'registrations', target.id), updateFields);

      const updatedRows =
        nextStatus !== target.status
          ? registrations.map((r) => (r.id === target.id ? { ...r, status: nextStatus } : r))
          : registrations;

      if (nextStatus !== target.status) {
        activeOpType = OperationType.WRITE;
        activePath = `publicQueue/${target.id}`;
        await setDoc(
          doc(db, 'publicQueue', target.id),
          buildPublicQueuePayload(target, nextStatus)
        );

        activeOpType = OperationType.WRITE;
        activePath = `clinicSessions/${selectedDate}`;
        await upsertSessionDoc(updatedRows);

        activeOpType = OperationType.WRITE;
        activePath = `queue_summary/${selectedDate}`;
        await setDoc(
          doc(db, 'queue_summary', selectedDate),
          buildQueueSummaryPayloadFromRegistrations(selectedDate, updatedRows)
        );
      }

      if (user?.uid && target.phone) {
        const diagText = icd10Code
          ? `[${icd10Code}] ${diagnosis || icd10Name}`
          : diagnosis || icd10Name || 'SOAP Dokter';
        void writeAuditLog({
          registrationId: target.id,
          patientPhone: target.phone,
          patientName: target.patientName,
          rmNumber: resolvedRm || target.rmNumber,
          action: shouldLock ? 'lock_record' : 'doctor_soap',
          actorUid: user.uid,
          actorName: resolvedDoctorName,
          actorRole: staffRole ?? 'dokter',
          summary: `${shouldLock ? 'Simpan SOAP & Kunci Permanen RM' : 'Simpan SOAP Dokter'}: ${diagText}${resolvedDoctorSip ? ` (SIP ${resolvedDoctorSip})` : ''}`,
          changedFields: [
            'icd10Code',
            'doctorDiagnosis',
            'prescription',
            'doctorName',
            ...(resolvedDoctorSip ? ['doctorSip'] : []),
            ...(shouldLock ? ['isLocked', 'lockedAt'] : []),
            ...(nextStatus !== target.status ? ['status'] : []),
          ],
        });
      }

      if (target.phone) {
        void fetchPatientHistory(target.phone);
      }

      if (shouldLock) {
        closeWorkflowModal();
        setActionMessage(
          `Catatan SOAP No. ${formatQueueNumber(target.queueNumber)} (${target.patientName}) disimpan dan Rekam Medis dikunci permanen.`
        );
      } else if (advanceToPharmacy) {
        closeWorkflowModal();
        setActionMessage(
          `Pemeriksaan & resep Dokter untuk No. ${formatQueueNumber(target.queueNumber)} (${target.patientName}) dikirim ke Apotek.`
        );
      } else {
        setModalFeedback({
          type: 'success',
          text: `Catatan SOAP & resep No. ${formatQueueNumber(target.queueNumber)} berhasil disimpan.`,
        });
      }
    } catch (error) {
      handleFirestoreError(error, activeOpType, activePath);
    } finally {
      setModalBusy(false);
    }
  };

  // Stage 3: Pharmacy Save (strictly apoteker-allowed keys in firestore.rules)
  const handleSavePharmacy = async (
    target: PatientRegistration,
    values: {
      totalPayment: number;
      pharmacyNote: string;
    },
    markPaidAndServed: boolean
  ) => {
    if (target.isLocked) {
      setModalFeedback({
        type: 'error',
        text: 'Rekam medis kunjungan ini sudah dikunci permanen dan tidak dapat diubah.',
      });
      return;
    }

    const safeAmount = Math.min(100000000, Math.max(0, Math.round(values.totalPayment)));
    const note = values.pharmacyNote.trim().slice(0, MAX_PHARMACY_NOTE_LENGTH);

    setModalBusy(true);
    setModalFeedback(null);
    setActionMessage(null);
    let activeOpType: OperationType = OperationType.UPDATE;
    let activePath = `registrations/${target.id}`;
    try {
      const nextStatus: RegistrationStatus = markPaidAndServed ? 'served' : target.status;
      const resolvedStaffName = (
        staffDisplayName ||
        formatAdminIdentity(user?.email) ||
        clinicProfile.clinicName ||
        CLINIC_NAME
      )
        .trim()
        .slice(0, MAX_DOCTOR_NAME_LENGTH);

      await updateDoc(doc(db, 'registrations', target.id), {
        ...(markPaidAndServed ? { status: 'served' } : {}),
        totalPayment: safeAmount,
        paymentStatus: markPaidAndServed ? 'paid' : target.paymentStatus === 'paid' ? 'paid' : 'unpaid',
        pharmacyNote: note,
        dispensedAt: serverTimestamp(),
        ...(markPaidAndServed
          ? {
              isLocked: true,
              lockedAt: serverTimestamp(),
              lockedByUid: user?.uid || '',
              lockedByName: resolvedStaffName,
            }
          : {}),
        updatedAt: serverTimestamp(),
      });

      const updatedRows = markPaidAndServed
        ? registrations.map((r) => (r.id === target.id ? { ...r, status: nextStatus } : r))
        : registrations;

      if (markPaidAndServed) {
        activeOpType = OperationType.WRITE;
        activePath = `publicQueue/${target.id}`;
        await setDoc(
          doc(db, 'publicQueue', target.id),
          buildPublicQueuePayload(target, nextStatus)
        );

        activeOpType = OperationType.WRITE;
        activePath = `clinicSessions/${selectedDate}`;
        await upsertSessionDoc(updatedRows);

        activeOpType = OperationType.WRITE;
        activePath = `queue_summary/${selectedDate}`;
        await setDoc(
          doc(db, 'queue_summary', selectedDate),
          buildQueueSummaryPayloadFromRegistrations(selectedDate, updatedRows)
        );
      }

      if (user?.uid && target.phone) {
        void writeAuditLog({
          registrationId: target.id,
          patientPhone: target.phone,
          patientName: target.patientName,
          rmNumber: target.rmNumber,
          action: 'pharmacy_dispense',
          actorUid: user.uid,
          actorName: resolvedStaffName,
          actorRole: staffRole ?? 'apoteker',
          summary: `${markPaidAndServed ? 'Penyerahan obat, Lunas & Kunci RM otomatis' : 'Simpan data apotek'} · Total ${formatRupiah(safeAmount)}`,
          changedFields: [
            'totalPayment',
            'paymentStatus',
            'pharmacyNote',
            ...(markPaidAndServed ? ['status', 'isLocked'] : []),
          ],
        });
      }

      if (target.phone) {
        void fetchPatientHistory(target.phone);
      }

      if (markPaidAndServed) {
        closeWorkflowModal();
        setActionMessage(
          `Pembayaran ${formatRupiah(safeAmount)} untuk No. ${formatQueueNumber(target.queueNumber)} (${target.patientName}) lunas, pasien selesai & RM terkunci permanen.`
        );
      } else {
        setModalFeedback({
          type: 'success',
          text: `Data apotek No. ${formatQueueNumber(target.queueNumber)} berhasil disimpan.`,
        });
      }
    } catch (error) {
      handleFirestoreError(error, activeOpType, activePath);
    } finally {
      setModalBusy(false);
    }
  };

  const handleToggleClinicOpen = async () => {
    setActionBusy(true);
    try {
      const batch = writeBatch(db);
      const sessionRef = doc(db, 'clinicSessions', selectedDate);
      const nextIsOpen = session ? !session.isOpen : false;

      if (session) {
        batch.update(sessionRef, {
          isOpen: nextIsOpen,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(sessionRef, {
          sessionDate: selectedDate,
          lastQueueNumber: 0,
          currentServingNumber: 0,
          lastServedNumber: 0,
          servedCount: 0,
          isOpen: nextIsOpen,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `clinicSessions/${selectedDate}`);
    } finally {
      setActionBusy(false);
    }
  };

  const resetAndSeedTenSamplePatients = async () => {
    if (staffRole !== 'admin') return;
    const todayStr = defaultSessionDate;
    backfilledSummaryDatesRef.current.add(todayStr);

    const collectionNames = [
      'registrations',
      'publicQueue',
      'queue_summary',
      'patientProfiles',
      'patientEmrProfiles',
      'clinicSessions',
    ] as const;

    for (const colName of collectionNames) {
      while (true) {
        const snap = await getDocs(query(collection(db, colName), limit(40)));
        if (snap.empty) break;
        const delBatch = writeBatch(db);
        for (const docSnap of snap.docs) {
          delBatch.delete(docSnap.ref);
        }
        try {
          await delBatch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, colName);
        }
        if (snap.docs.length < 40) break;
      }
    }

    interface VisitSeed {
      complaint: string;
      anamnesis?: string;
      bp?: string;
      temp?: string;
      sugar?: string;
      hr?: string;
      rr?: string;
      spo2?: string;
      weightKg?: string;
      heightCm?: string;
      note?: string;
      icd10Code?: string;
      icd10Name?: string;
      diagnosis?: string;
      medicalAction?: string;
      prescription?: string;
      followUpNote?: string;
      payment?: number;
      pharmacyNote?: string;
    }

    interface PatientSeed {
      rmNumber?: string;
      phone: string;
      patientName: string;
      gender: PatientGender;
      village: PancengVillage;
      nik?: string;
      birthDate?: string;
      bloodType?: BloodType;
      addressDetail?: string;
      allergies?: string;
      chronicConditions?: string;
      insuranceType?: InsuranceType;
      bpjsNumber?: string;
      ticketCode: string;
      todayStatus: RegistrationStatus;
      nov24: VisitSeed;
      dec1: VisitSeed;
      today: VisitSeed;
    }

    const samplePatients: PatientSeed[] = [
      {
        rmNumber: 'RM-0001',
        phone: '081234560001',
        patientName: 'H. Ahmad Fauzi',
        gender: 'Laki-laki',
        village: 'Prupuh',
        nik: '3525101405660001',
        birthDate: '1966-05-14',
        bloodType: 'O',
        addressDetail: 'RT 02 / RW 01 Dusun Prupuh Tengah',
        allergies: 'Alergi Sulfonamid (gatal & kemerahan kulit)',
        chronicConditions: 'Diabetes Mellitus Tipe 2, Hipertensi Esensial',
        insuranceType: 'BPJS Kesehatan',
        bpjsNumber: '0001458921001',
        ticketCode: 'A1B2C3',
        todayStatus: 'served',
        nov24: {
          complaint: 'Pusing dan kesemutan di kaki',
          anamnesis:
            'Sering pusing sejak 3 hari lalu disertai kesemutan di telapak kaki kedua sisi. Nafsu makan baik, sering haus malam hari.',
          bp: '145/90',
          temp: '36.8',
          sugar: '198',
          hr: '84',
          rr: '20',
          spo2: '98',
          weightKg: '74',
          heightCm: '168',
          note: 'GDS tinggi, TD sedikit meningkat. Edukasi diet rendah gula & garam.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Hiperglikemia ringan & hipertensi grade 1',
          medicalAction: 'Cek Gula Darah Sewaktu (GDS), Konseling Diet DM',
          prescription: 'Metformin 500mg (2x1), Vitamin B Complex (1x1)',
          followUpNote: 'Kontrol ulang 1 minggu, kurangi nasi putih & minuman manis.',
          payment: 55000,
          pharmacyNote: 'Minum sesudah makan.',
        },
        dec1: {
          complaint: 'Kontrol gula darah & pegal',
          anamnesis: 'Kesemutan berkurang, tidur lebih nyenyak. Obat rutin diminum teratur.',
          bp: '135/85',
          temp: '36.7',
          sugar: '172',
          hr: '80',
          rr: '19',
          spo2: '98',
          weightKg: '73.5',
          heightCm: '168',
          note: 'Gula mulai turun, lanjutkan pola makan rendah gula.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Kontrol gula darah membaik',
          medicalAction: 'Cek GDS & Monitoring TD',
          prescription: 'Metformin 500mg (2x1), Neurobion (1x1)',
          followUpNote: 'Pertahankan olahraga jalan kaki pagi 20 menit.',
          payment: 50000,
          pharmacyNote: 'Lanjutkan rutin pagi & malam.',
        },
        today: {
          complaint: 'Kontrol rutin gula darah & tensi',
          anamnesis:
            'Keluhan pusing dan kesemutan hampir tidak dirasakan lagi. Aktivitas harian lancar.',
          bp: '130/80',
          temp: '36.6',
          sugar: '148',
          hr: '78',
          rr: '18',
          spo2: '99',
          weightKg: '73',
          heightCm: '168',
          note: 'Gula turun mendekati normal.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Diabetes terkendali baik',
          medicalAction: 'Pemeriksaan fisik & cek GDS kontrol',
          prescription: 'Metformin 500mg (1x1 pagi), Vit B12 (1x1)',
          followUpNote: 'Kontrol ulang 2 minggu atau bila ada keluhan.',
          payment: 45000,
          pharmacyNote: 'Obat diminum sesudah sarapan.',
        },
      },
      {
        rmNumber: 'RM-0002',
        phone: '081234560002',
        patientName: 'Siti Aminah',
        gender: 'Perempuan',
        village: 'Wotan',
        nik: '3525105208710002',
        birthDate: '1971-08-12',
        bloodType: 'A',
        addressDetail: 'RT 04 / RW 02 Desa Wotan Kulon',
        allergies: 'Alergi Udang / Seafood (biduran)',
        chronicConditions: 'Hipertensi Esensial',
        insuranceType: 'BPJS Kesehatan',
        bpjsNumber: '0001458922002',
        ticketCode: 'D4E5F6',
        todayStatus: 'served',
        nov24: {
          complaint: 'Tengkuk kaku & sakit kepala',
          anamnesis:
            'Tengkuk terasa berat sejak bangun tidur kemarin, disertai nyeri kepala berdenyut.',
          bp: '155/95',
          temp: '36.9',
          sugar: '118',
          hr: '86',
          rr: '20',
          spo2: '98',
          weightKg: '63',
          heightCm: '156',
          note: 'Tekanan darah tinggi, kurangi garam.',
          icd10Code: 'I10',
          icd10Name: 'Hipertensi Esensial (Primer)',
          diagnosis: 'Hipertensi esensial',
          medicalAction: 'Pengukuran tekanan darah serial & edukasi rendah natrium',
          prescription: 'Amlodipine 5mg (1x1 pagi), Paracetamol 500mg (3x1 bila pusing)',
          followUpNote: 'Istirahat cukup, kontrol tensi minggu depan.',
          payment: 45000,
          pharmacyNote: 'Amlodipine diminum rutin tiap pagi.',
        },
        dec1: {
          complaint: 'Kontrol tekanan darah',
          anamnesis: 'Sakit kepala hilang, tengkuk jauh lebih ringan.',
          bp: '140/90',
          temp: '36.6',
          sugar: '115',
          hr: '82',
          rr: '18',
          spo2: '99',
          weightKg: '62.5',
          heightCm: '156',
          note: 'Tensi membaik, teruskan obat pagi secara teratur.',
          icd10Code: 'I10',
          icd10Name: 'Hipertensi Esensial (Primer)',
          diagnosis: 'Hipertensi membaik',
          medicalAction: 'Evaluasi terapi antihipertensi',
          prescription: 'Amlodipine 5mg (1x1 pagi)',
          followUpNote: 'Lanjutkan minum obat pagi tanpa terputus.',
          payment: 35000,
          pharmacyNote: 'Jangan putus obat tanpa anjuran dokter.',
        },
        today: {
          complaint: 'Cek tensi & konsultasi obat',
          anamnesis: 'Tidak ada pusing maupun berdebar. Pola tidur cukup.',
          bp: '130/85',
          temp: '36.5',
          sugar: '112',
          hr: '78',
          rr: '18',
          spo2: '99',
          weightKg: '62',
          heightCm: '156',
          note: 'Tekanan darah terkendali baik.',
          icd10Code: 'I10',
          icd10Name: 'Hipertensi Esensial (Primer)',
          diagnosis: 'Tekanan darah stabil',
          medicalAction: 'Kontrol tekanan darah rutin',
          prescription: 'Amlodipine 5mg (1x1 pagi)',
          followUpNote: 'Kontrol ulang saat obat hampir habis (2 minggu).',
          payment: 35000,
          pharmacyNote: 'Stok obat untuk 2 minggu.',
        },
      },
      {
        rmNumber: 'RM-0003',
        phone: '081234560003',
        patientName: 'M. Sholehuddin',
        gender: 'Laki-laki',
        village: 'Petung',
        nik: '3525100303920003',
        birthDate: '1992-03-03',
        bloodType: 'B',
        addressDetail: 'RT 01 / RW 03 Desa Petung',
        allergies: '',
        chronicConditions: '',
        insuranceType: 'Umum',
        bpjsNumber: '',
        ticketCode: 'G7H8J9',
        todayStatus: 'served',
        nov24: {
          complaint: 'Demam, batuk & tenggorokan gatal',
          anamnesis:
            'Demam naik turun sejak 2 hari lalu disertai batuk berdahak putih dan nyeri telan.',
          bp: '120/80',
          temp: '37.8',
          sugar: '130',
          hr: '92',
          rr: '20',
          spo2: '98',
          weightKg: '68',
          heightCm: '171',
          note: 'Suhu hangat, faring tampak hiperemis ringan.',
          icd10Code: 'J06.9',
          icd10Name: 'ISPA Akut (Infeksi Saluran Napas Atas)',
          diagnosis: 'ISPA / Faringitis akut',
          medicalAction: 'Pemeriksaan THT & auskultasi paru',
          prescription: 'Amoxicillin 500mg (3x1), Ambroxol 30mg (3x1), Paracetamol (3x1)',
          followUpNote: 'Minum air hangat, hindari gorengan dan minuman dingin.',
          payment: 65000,
          pharmacyNote: 'Antibiotik dihabiskan 5 hari.',
        },
        dec1: {
          complaint: 'Kontrol batuk & cek suhu',
          anamnesis: 'Demam sudah turun sejak hari ke-3, batuk tinggal sesekali saat pagi.',
          bp: '120/80',
          temp: '36.7',
          sugar: '124',
          hr: '80',
          rr: '18',
          spo2: '99',
          weightKg: '68',
          heightCm: '171',
          note: 'Demam sudah reda, batuk tinggal sedikit.',
          icd10Code: 'J06.9',
          icd10Name: 'ISPA Akut (Infeksi Saluran Napas Atas)',
          diagnosis: 'Masa pemulihan ISPA',
          medicalAction: 'Evaluasi suara napas (vesikuler bersih)',
          prescription: 'OBH Sirup (3x1 sdm), Vitamin C 500mg (1x1)',
          followUpNote: 'Habiskan sirup batuk, banyak istirahat.',
          payment: 40000,
          pharmacyNote: 'Kocok dahulu sebelum diminum.',
        },
        today: {
          complaint: 'Cek kesehatan & vitamin',
          anamnesis: 'Sudah sehat total, tidak ada batuk atau demam.',
          bp: '118/78',
          temp: '36.5',
          sugar: '119',
          hr: '76',
          rr: '18',
          spo2: '99',
          weightKg: '68.5',
          heightCm: '171',
          note: 'Sudah pulih total, kondisi fisik sehat.',
          icd10Code: 'Z00.0',
          icd10Name: 'Pemeriksaan Kesehatan Umum (Check-up)',
          diagnosis: 'Sehat / pemulihan tuntas',
          medicalAction: 'General check-up TTV',
          prescription: 'Multivitamin (1x1 pagi)',
          followUpNote: 'Jaga daya tahan tubuh & hidrasi harian.',
          payment: 30000,
          pharmacyNote: 'Minum setelah makan pagi.',
        },
      },
      {
        rmNumber: 'RM-0004',
        phone: '081234560004',
        patientName: 'Hj. Nurul Hidayah',
        gender: 'Perempuan',
        village: 'Dalegan',
        nik: '3525106511620004',
        birthDate: '1962-11-25',
        bloodType: 'AB',
        addressDetail: 'RT 05 / RW 01 Dekat Pasar Dalegan',
        allergies: 'Alergi Amoxicillin / Penisilin (sesak & ruam)',
        chronicConditions: 'Diabetes Mellitus Tipe 2',
        insuranceType: 'BPJS Kesehatan',
        bpjsNumber: '0001458924004',
        ticketCode: 'K2M3N4',
        todayStatus: 'served',
        nov24: {
          complaint: 'Sering haus, cepat lelah, cek gula',
          anamnesis:
            'Sering buang air kecil malam hari (nokturia) dan badan terasa cepat lelah selama 1 bulan terakhir.',
          bp: '140/85',
          temp: '36.7',
          sugar: '215',
          hr: '82',
          rr: '20',
          spo2: '98',
          weightKg: '66',
          heightCm: '155',
          note: 'Kadar gula tinggi, kontrol ulang 1 minggu.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Diabetes Mellitus tipe 2',
          medicalAction: 'Cek GDS & edukasi 3J (Jadwal, Jumlah, Jenis makan)',
          prescription: 'Glimepiride 2mg (1x1 sebelum sarapan), Metformin 500mg (2x1)',
          followUpNote: 'Kontrol rutin tiap minggu sampai gula di bawah 160 mg/dL.',
          payment: 60000,
          pharmacyNote: 'Glimepiride diminum 15 menit sebelum makan.',
        },
        dec1: {
          complaint: 'Kontrol mingguan gula darah',
          anamnesis: 'Rasa haus dan lemas berkurang. Patuh jadwal makan.',
          bp: '135/85',
          temp: '36.6',
          sugar: '186',
          hr: '80',
          rr: '18',
          spo2: '98',
          weightKg: '65.5',
          heightCm: '155',
          note: 'Ada penurunan 29 mg/dL, tetap hindari minuman manis.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Respon terapi diabetes baik',
          medicalAction: 'Cek GDS serial',
          prescription: 'Glimepiride 2mg (1x1), Metformin 500mg (2x1)',
          followUpNote: 'Waspada gejala hipoglikemia (gemetar/keringat dingin).',
          payment: 55000,
          pharmacyNote: 'Minum teratur sesuai jadwal makan.',
        },
        today: {
          complaint: 'Cek gula darah lanjutan',
          anamnesis: 'Badan terasa lebih bertenaga, tidak ada keluhan pusing atau lemas.',
          bp: '130/80',
          temp: '36.6',
          sugar: '162',
          hr: '78',
          rr: '18',
          spo2: '99',
          weightKg: '65',
          heightCm: '155',
          note: 'Tren gula darah turun konsisten.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Gula darah terkendali progresif',
          medicalAction: 'Cek GDS & evaluasi dosis',
          prescription: 'Glimepiride 2mg (1x1), Metformin 500mg (1x1)',
          followUpNote: 'Kontrol lagi pekan depan.',
          payment: 50000,
          pharmacyNote: 'Kontrol lagi pekan depan.',
        },
      },
      {
        rmNumber: 'RM-0005',
        phone: '081234560005',
        patientName: 'Abdul Karim',
        gender: 'Laki-laki',
        village: 'Campurejo',
        nik: '3525101807840005',
        birthDate: '1984-07-18',
        bloodType: 'O',
        addressDetail: 'RT 03 / RW 02 Dusun Campurejo Timur',
        allergies: '',
        chronicConditions: 'Dispepsia / Maag Kronis',
        insuranceType: 'Umum',
        bpjsNumber: '',
        ticketCode: 'P5Q6R7',
        todayStatus: 'in_pharmacy',
        nov24: {
          complaint: 'Nyeri ulu hati & mual',
          anamnesis:
            'Perih di ulu hati terutama saat telat makan siang, disertai rasa mual & kembung.',
          bp: '125/80',
          temp: '36.6',
          sugar: '108',
          hr: '84',
          rr: '19',
          spo2: '99',
          weightKg: '64',
          heightCm: '166',
          note: 'Asam lambung naik, makan tepat waktu.',
          icd10Code: 'K30',
          icd10Name: 'Dispepsia / Maag Fungsional',
          diagnosis: 'Dispepsia / Gastritis',
          medicalAction: 'Palpasi abdomen (nyeri tekan epigastrium +)',
          prescription: 'Omeprazole 20mg (2x1 sebelum makan), Antasida Doen (3x1)',
          followUpNote: 'Makan porsi kecil tapi sering, hindari kopi & pedas.',
          payment: 45000,
          pharmacyNote: 'Kunyah tablet antasida sebelum makan.',
        },
        dec1: {
          complaint: 'Kontrol keluhan lambung',
          anamnesis: 'Mual dan perih jauh berkurang sejak minum obat teratur.',
          bp: '120/80',
          temp: '36.5',
          sugar: '110',
          hr: '78',
          rr: '18',
          spo2: '99',
          weightKg: '64',
          heightCm: '166',
          note: 'Mual berkurang, teruskan pola makan teratur.',
          icd10Code: 'K29.7',
          icd10Name: 'Gastritis',
          diagnosis: 'Gastritis membaik',
          medicalAction: 'Evaluasi nyeri epigastrium',
          prescription: 'Omeprazole 20mg (1x1 pagi)',
          followUpNote: 'Tetap makan tepat waktu.',
          payment: 35000,
          pharmacyNote: 'Hindari kopi & sambal.',
        },
        today: {
          complaint: 'Cek ulang maag & tensi',
          anamnesis: 'Masih ada rasa agak begah sehabis makan malam kemarin, mual tidak ada.',
          bp: '120/80',
          temp: '36.6',
          sugar: '106',
          hr: '76',
          rr: '18',
          spo2: '99',
          weightKg: '64.5',
          heightCm: '166',
          note: 'Keluhan lambung tinggal ringan.',
          icd10Code: 'K30',
          icd10Name: 'Dispepsia / Maag Fungsional',
          diagnosis: 'Dispepsia terkendali',
          medicalAction: 'Pemeriksaan abdomen & edukasi pola makan',
          prescription: 'Lansoprazole 30mg (1x1 pagi sebelum makan), Sucralfate Sirup (3x1 sdm)',
          followUpNote: 'Jangan langsung berbaring minimal 2 jam sesudah makan.',
        },
      },
      {
        rmNumber: 'RM-0006',
        phone: '081234560006',
        patientName: 'Fatimah Az-Zahra',
        gender: 'Perempuan',
        village: 'Pantenan',
        nik: '3525104902680006',
        birthDate: '1968-02-09',
        bloodType: 'B',
        addressDetail: 'RT 01 / RW 01 Desa Pantenan',
        allergies: 'Alergi Asam Mefenamat / NSAID tertentu (nyeri lambung)',
        chronicConditions: 'Osteoarthritis Lutut Ringan',
        insuranceType: 'BPJS Kesehatan',
        bpjsNumber: '0001458926006',
        ticketCode: 'S8T9U2',
        todayStatus: 'ready_pharmacy',
        nov24: {
          complaint: 'Pegal linu lutut & agak meriang',
          anamnesis:
            'Kedua lutut nyeri saat bangun dari duduk dan naik tangga sejak 5 hari terakhir.',
          bp: '130/85',
          temp: '37.2',
          sugar: '142',
          hr: '82',
          rr: '19',
          spo2: '98',
          weightKg: '67',
          heightCm: '154',
          note: 'Pegal ringan, kurangi jeroan & kacang-kacangan.',
          icd10Code: 'M79.1',
          icd10Name: 'Myalgia (Nyeri Otot / Pegal Linu)',
          diagnosis: 'Myalgia & suspek asam urat ringan',
          medicalAction: 'Pemeriksaan sendi lutut',
          prescription: 'Meloxicam 7.5mg (1x1 sesudah makan), Vitamin B1-B6-B12 (1x1)',
          followUpNote: 'Kompres hangat di lutut pagi & malam.',
          payment: 45000,
          pharmacyNote: 'Minum sesudah makan.',
        },
        dec1: {
          complaint: 'Kontrol nyeri lutut',
          anamnesis: 'Nyeri berkurang, pagi hari masih sedikit kaku sekitar 10 menit.',
          bp: '125/80',
          temp: '36.7',
          sugar: '134',
          hr: '78',
          rr: '18',
          spo2: '99',
          weightKg: '66.5',
          heightCm: '154',
          note: 'Nyeri berkurang, disarankan peregangan ringan setiap pagi.',
          icd10Code: 'M17.9',
          icd10Name: 'Osteoarthritis Lutut',
          diagnosis: 'Nyeri sendi membaik',
          medicalAction: 'Evaluasi rentang gerak lutut (ROM)',
          prescription: 'Natrium Diclofenac 50mg (bila nyeri), Vitamin B Complex (1x1)',
          followUpNote: 'Hindari jongkok terlalu lama.',
          payment: 35000,
          pharmacyNote: 'Gunakan hanya saat nyeri muncul.',
        },
        today: {
          complaint: 'Cek fisik & kontrol nyeri lutut',
          anamnesis: 'Sudah jauh lebih nyaman untuk berjalan dan sholat.',
          bp: '122/80',
          temp: '36.5',
          sugar: '128',
          hr: '76',
          rr: '18',
          spo2: '99',
          weightKg: '66',
          heightCm: '154',
          note: 'Kondisi stabil, lutut tidak bengkak.',
          icd10Code: 'M17.9',
          icd10Name: 'Osteoarthritis Lutut',
          diagnosis: 'Osteoarthritis ringan stabil',
          medicalAction: 'Kontrol sendi lutut & suplementasi tulang',
          prescription: 'Glucosamine 500mg (1x1), Kalsium + Vit D3 (1x1)',
          followUpNote: 'Jaga berat badan ideal untuk kurangi beban lutut.',
        },
      },
      {
        rmNumber: 'RM-0007',
        phone: '081234560007',
        patientName: 'Bambang Supriyadi',
        gender: 'Laki-laki',
        village: 'Banyutengah',
        nik: '3525102109730007',
        birthDate: '1973-09-21',
        bloodType: 'A',
        addressDetail: 'RT 02 / RW 04 Desa Banyutengah',
        allergies: '',
        chronicConditions: 'Hipertensi, Prediabetes',
        insuranceType: 'Umum',
        bpjsNumber: '',
        ticketCode: 'V3W4X5',
        todayStatus: 'serving',
        nov24: {
          complaint: 'Kepala berat & cek gula',
          anamnesis: 'Kepala terasa berat terutama sore hari, jarang berolahraga.',
          bp: '145/90',
          temp: '36.8',
          sugar: '165',
          hr: '86',
          rr: '20',
          spo2: '98',
          weightKg: '78',
          heightCm: '169',
          note: 'Tensi & gula agak tinggi, kurangi santan & gorengan.',
          icd10Code: 'I10',
          icd10Name: 'Hipertensi Esensial (Primer)',
          diagnosis: 'Hipertensi ringan & gangguan toleransi glukosa',
          medicalAction: 'Cek TTV & GDS',
          prescription: 'Captopril 12.5mg (2x1), Vitamin B Complex (1x1)',
          followUpNote: 'Kurangi konsumsi kopi, rokok, dan makanan bersantan.',
          payment: 40000,
          pharmacyNote: 'Minum sebelum makan.',
        },
        dec1: {
          complaint: 'Kontrol tensi & kadar gula',
          anamnesis: 'Kepala lebih ringan, mulai rutin jalan santai pagi hari.',
          bp: '138/88',
          temp: '36.6',
          sugar: '152',
          hr: '82',
          rr: '18',
          spo2: '99',
          weightKg: '77.5',
          heightCm: '169',
          note: 'Ada perbaikan, lanjutkan pengurangan garam dan gula.',
          icd10Code: 'I10',
          icd10Name: 'Hipertensi Esensial (Primer)',
          diagnosis: 'Tekanan darah mulai turun',
          medicalAction: 'Evaluasi tekanan darah & GDS',
          prescription: 'Captopril 12.5mg (2x1)',
          followUpNote: 'Kontrol rutin pekan depan.',
          payment: 35000,
          pharmacyNote: 'Kontrol rutin pekan depan.',
        },
        today: {
          complaint: 'Kontrol mingguan tekanan darah & gula',
          anamnesis: 'Keluhan kepala berat sudah jauh berkurang, tidur nyenyak 7 jam.',
          bp: '132/84',
          temp: '36.6',
          sugar: '141',
          hr: '79',
          rr: '18',
          spo2: '99',
          weightKg: '77',
          heightCm: '169',
          note: 'Tensi & gula hari ini semakin membaik, siap diperiksa dokter.',
        },
      },
      {
        rmNumber: 'RM-0008',
        phone: '081234560008',
        patientName: 'Dewi Kartika',
        gender: 'Perempuan',
        village: 'Doudo',
        nik: '3525105506960008',
        birthDate: '1996-06-15',
        bloodType: 'O',
        addressDetail: 'RT 03 / RW 01 Dusun Doudo Kidul',
        allergies: '',
        chronicConditions: '',
        insuranceType: 'BPJS Kesehatan',
        bpjsNumber: '0001458928008',
        ticketCode: 'Y6Z7A8',
        todayStatus: 'ready_doctor',
        nov24: {
          complaint: 'Pusing saat berdiri & kurang darah',
          anamnesis:
            'Berkunang-kunang setiap bangkit dari posisi duduk/tidur, mudah lelah saat bekerja.',
          bp: '110/70',
          temp: '36.5',
          sugar: '104',
          hr: '88',
          rr: '19',
          spo2: '99',
          weightKg: '49',
          heightCm: '158',
          note: 'Konjungtiva agak pucat, tensi agak rendah.',
          icd10Code: 'D50.9',
          icd10Name: 'Anemia Defisiensi Besi',
          diagnosis: 'Hipotensi ringan & anemia ringan',
          medicalAction: 'Pemeriksaan konjungtiva & edukasi gizi tinggi zat besi',
          prescription: 'Tablet Tambah Darah (1x1 malam), Vitamin C (1x1)',
          followUpNote: 'Perbanyak bayam, hati ayam, dan daging merah.',
          payment: 35000,
          pharmacyNote: 'Jangan diminum bersamaan dengan teh/kopi.',
        },
        dec1: {
          complaint: 'Kontrol tensi & tambah darah',
          anamnesis: 'Pusing berkunang-kunang mulai berkurang, nafsu makan membaik.',
          bp: '115/75',
          temp: '36.6',
          sugar: '108',
          hr: '82',
          rr: '18',
          spo2: '99',
          weightKg: '49.5',
          heightCm: '158',
          note: 'Tensi membaik, lanjutkan vitamin penambah darah.',
          icd10Code: 'D50.9',
          icd10Name: 'Anemia Defisiensi Besi',
          diagnosis: 'Anemia membaik',
          medicalAction: 'Evaluasi TTV & keluhan ortostatik',
          prescription: 'Sangobion (1x1)',
          followUpNote: 'Teruskan konsumsi tablet tambah darah sampai 1 bulan.',
          payment: 35000,
          pharmacyNote: 'Diminum malam hari sebelum tidur.',
        },
        today: {
          complaint: 'Kontrol rutin & cek kondisi badan',
          anamnesis: 'Kondisi tubuh terasa bugar, tidak lagi pusing saat berdiri.',
          bp: '118/76',
          temp: '36.6',
          sugar: '109',
          hr: '78',
          rr: '18',
          spo2: '99',
          weightKg: '50',
          heightCm: '158',
          note: 'Suster: Tensi sudah normal, menunggu panggilan dokter.',
        },
      },
      {
        rmNumber: 'RM-0009',
        phone: '081234560009',
        patientName: 'Khoirul Anam',
        gender: 'Laki-laki',
        village: 'Ketanen',
        nik: '3525101112790009',
        birthDate: '1979-12-11',
        bloodType: 'B',
        addressDetail: 'RT 01 / RW 02 Desa Ketanen',
        allergies: '',
        chronicConditions: 'Riwayat Hiperglikemia',
        insuranceType: 'Umum',
        bpjsNumber: '',
        ticketCode: 'B9C2D3',
        todayStatus: 'in_nurse',
        nov24: {
          complaint: 'Badan lemas & cek kadar gula',
          anamnesis: 'Sering mengantuk setelah makan siang & badan mudah lelah.',
          bp: '135/85',
          temp: '36.7',
          sugar: '178',
          hr: '82',
          rr: '19',
          spo2: '98',
          weightKg: '72',
          heightCm: '167',
          note: 'Gula darah perlu dikontrol rutin setiap minggu.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Hiperglikemia ringan',
          medicalAction: 'Cek GDS & edukasi diet seimbang',
          prescription: 'Metformin 500mg (1x1)',
          followUpNote: 'Kurangi porsi nasi malam hari.',
          payment: 40000,
          pharmacyNote: 'Minum sesudah makan malam.',
        },
        dec1: {
          complaint: 'Kontrol gula darah minggu ke-2',
          anamnesis: 'Lemas jauh berkurang, sudah mulai kurangi minuman manis kemasan.',
          bp: '130/80',
          temp: '36.6',
          sugar: '160',
          hr: '78',
          rr: '18',
          spo2: '99',
          weightKg: '71.5',
          heightCm: '167',
          note: 'Penurunan gula bagus, pertahankan olahraga ringan.',
          icd10Code: 'E11.9',
          icd10Name: 'Diabetes Mellitus Tipe 2 Tanpa Komplikasi',
          diagnosis: 'Kontrol gula membaik',
          medicalAction: 'Cek GDS kontrol',
          prescription: 'Metformin 500mg (1x1)',
          followUpNote: 'Tetap jaga pola makan.',
          payment: 40000,
          pharmacyNote: 'Tetap jaga pola makan.',
        },
        today: {
          complaint: 'Cek kadar gula darah & tensi mingguan',
        },
      },
      {
        rmNumber: 'RM-0010',
        phone: '081234560010',
        patientName: 'Rina Maulida',
        gender: 'Perempuan',
        village: 'Sumurber',
        nik: '3525104704990010',
        birthDate: '1999-04-07',
        bloodType: 'A',
        addressDetail: 'RT 02 / RW 01 Desa Sumurber',
        allergies: 'Alergi Debu Dingin (bersin pagi hari)',
        chronicConditions: '',
        insuranceType: 'BPJS Kesehatan',
        bpjsNumber: '0001458920010',
        ticketCode: 'E4F5G6',
        todayStatus: 'waiting',
        nov24: {
          complaint: 'Flu, pilek & meriang',
          anamnesis:
            'Hidung tersumbat & bersin sejak 2 hari lalu setelah kehujanan, disertai meriang.',
          bp: '118/78',
          temp: '37.6',
          sugar: '114',
          hr: '88',
          rr: '19',
          spo2: '99',
          weightKg: '53',
          heightCm: '159',
          note: 'Infeksi saluran napas ringan, istirahat.',
          icd10Code: 'J00',
          icd10Name: 'Nasofaringitis Akut / Common Cold (Flu)',
          diagnosis: 'Common cold',
          medicalAction: 'Pemeriksaan hidung & tenggorokan',
          prescription: 'Paracetamol 500mg (3x1), CTM 4mg (3x1), Vit C (1x1)',
          followUpNote: 'Gunakan masker & perbanyak istirahat.',
          payment: 35000,
          pharmacyNote: 'Hati-hati mengantuk setelah minum CTM.',
        },
        dec1: {
          complaint: 'Kontrol flu & cek suhu',
          anamnesis: 'Pilek sudah sembuh, suhu normal.',
          bp: '120/80',
          temp: '36.6',
          sugar: '112',
          hr: '76',
          rr: '18',
          spo2: '99',
          weightKg: '53',
          heightCm: '159',
          note: 'Suhu normal, tinggal menjaga daya tahan tubuh.',
          icd10Code: 'Z00.0',
          icd10Name: 'Pemeriksaan Kesehatan Umum (Check-up)',
          diagnosis: 'Sudah membaik',
          medicalAction: 'Kontrol TTV pasca flu',
          prescription: 'Multivitamin (1x1)',
          followUpNote: 'Hindari paparan debu berlebih.',
          payment: 30000,
          pharmacyNote: 'Istirahat cukup.',
        },
        today: {
          complaint: 'Cek kesehatan rutin & konsultasi',
        },
      },
    ];

    const registrationWrites: Array<{ id: string; payload: Record<string, unknown> }> = [];
    const publicQueueWrites: Array<{ id: string; payload: Record<string, unknown> }> = [];
    const patientProfileWrites: Array<{ id: string; payload: Record<string, unknown> }> = [];
    const patientEmrWrites: Array<{ id: string; payload: Record<string, unknown> }> = [];

    const buildWibDate = (dateStr: string, startHour: number, totalMinutesOffset: number) => {
      const hour = startHour + Math.floor(totalMinutesOffset / 60);
      const minute = totalMinutesOffset % 60;
      return new Date(
        `${dateStr}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+07:00`
      );
    };

    const enqueueHistoricalVisit = (
      dateStr: string,
      qNum: number,
      p: PatientSeed,
      v: VisitSeed,
      idx: number
    ) => {
      const regTime = buildWibDate(dateStr, 8, idx * 11);
      const examTime = buildWibDate(dateStr, 8, idx * 11 + 8);
      const docTime = buildWibDate(dateStr, 8, idx * 11 + 15);
      const pharmTime = buildWibDate(dateStr, 8, idx * 11 + 21);

      registrationWrites.push({
        id: `${dateStr}_${qNum}`,
        payload: {
          sessionDate: dateStr,
          queueNumber: qNum,
          rmNumber: p.rmNumber || `RM-${String(qNum).padStart(4, '0')}`,
          phone: p.phone,
          patientName: p.patientName,
          gender: p.gender,
          village: p.village,
          complaint: v.complaint,
          anamnesis: v.anamnesis || '',
          status: 'served',
          bloodPressure: v.bp || '',
          bodyTemperature: v.temp || '',
          bloodSugar: v.sugar || '',
          heartRate: v.hr || '',
          respiratoryRate: v.rr || '',
          spo2: v.spo2 || '',
          weightKg: v.weightKg || '',
          heightCm: v.heightCm || '',
          examinationNote: v.note || '',
          examinedAt: Timestamp.fromDate(examTime),
          icd10Code: v.icd10Code || '',
          icd10Name: v.icd10Name || '',
          doctorDiagnosis: v.diagnosis || '',
          medicalAction: v.medicalAction || '',
          prescription: v.prescription || '',
          followUpNote: v.followUpNote || '',
          doctorExaminedAt: Timestamp.fromDate(docTime),
          totalPayment: v.payment ?? 0,
          paymentStatus: 'paid',
          pharmacyNote: v.pharmacyNote || '',
          dispensedAt: Timestamp.fromDate(pharmTime),
          createdAt: Timestamp.fromDate(regTime),
          updatedAt: serverTimestamp(),
        },
      });
    };

    const seededTodayRegistrations: PatientRegistration[] = [];
    const seededEmrMap = new Map<string, PatientEmrProfile>();

    samplePatients.forEach((p, idx) => {
      const qNum = idx + 1;
      const rmNumber = p.rmNumber || `RM-${String(qNum).padStart(4, '0')}`;

      enqueueHistoricalVisit('2026-11-24', qNum, p, p.nov24, idx);
      enqueueHistoricalVisit('2026-12-01', qNum, p, p.dec1, idx);

      const todayRegTime = buildWibDate(todayStr, 7, 15 + idx * 14);
      const todayNurseTime = buildWibDate(todayStr, 7, 24 + idx * 14);
      const todayDocTime = buildWibDate(todayStr, 7, 32 + idx * 14);
      const todayPharmTime = buildWibDate(todayStr, 7, 39 + idx * 14);

      const todayPayload: Record<string, unknown> = {
        sessionDate: todayStr,
        queueNumber: qNum,
        rmNumber,
        phone: p.phone,
        patientName: p.patientName,
        gender: p.gender,
        village: p.village,
        complaint: p.today.complaint,
        status: p.todayStatus,
        ticketCode: p.ticketCode,
        createdAt: Timestamp.fromDate(todayRegTime),
        updatedAt: serverTimestamp(),
      };

      if (p.today.bp || p.today.temp || p.today.sugar || p.today.note || p.today.anamnesis) {
        todayPayload.anamnesis = p.today.anamnesis || '';
        todayPayload.bloodPressure = p.today.bp || '';
        todayPayload.bodyTemperature = p.today.temp || '';
        todayPayload.bloodSugar = p.today.sugar || '';
        todayPayload.heartRate = p.today.hr || '';
        todayPayload.respiratoryRate = p.today.rr || '';
        todayPayload.spo2 = p.today.spo2 || '';
        todayPayload.weightKg = p.today.weightKg || '';
        todayPayload.heightCm = p.today.heightCm || '';
        todayPayload.examinationNote = p.today.note || '';
        todayPayload.examinedAt = Timestamp.fromDate(todayNurseTime);
      }

      if (p.today.diagnosis || p.today.prescription || p.today.icd10Code) {
        todayPayload.icd10Code = p.today.icd10Code || '';
        todayPayload.icd10Name = p.today.icd10Name || '';
        todayPayload.doctorDiagnosis = p.today.diagnosis || '';
        todayPayload.medicalAction = p.today.medicalAction || '';
        todayPayload.prescription = p.today.prescription || '';
        todayPayload.followUpNote = p.today.followUpNote || '';
        todayPayload.doctorExaminedAt = Timestamp.fromDate(todayDocTime);
      }

      if (p.todayStatus === 'served' && p.today.payment !== undefined) {
        todayPayload.totalPayment = p.today.payment;
        todayPayload.paymentStatus = 'paid';
        todayPayload.pharmacyNote = p.today.pharmacyNote || '';
        todayPayload.dispensedAt = Timestamp.fromDate(todayPharmTime);
      }

      registrationWrites.push({
        id: `${todayStr}_${qNum}`,
        payload: todayPayload,
      });

      publicQueueWrites.push({
        id: `${todayStr}_${qNum}`,
        payload: {
          sessionDate: todayStr,
          queueNumber: qNum,
          maskedName: safeMaskedName(p.patientName),
          maskedPhone: safeMaskedPhone(p.phone),
          maskedComplaint: maskComplaint(),
          gender: p.gender,
          village: p.village,
          status: p.todayStatus,
          createdAt: Timestamp.fromDate(todayRegTime),
          updatedAt: serverTimestamp(),
        },
      });

      patientProfileWrites.push({
        id: p.phone,
        payload: {
          phone: p.phone,
          patientName: p.patientName,
          gender: p.gender,
          village: p.village,
          lastSessionDate: todayStr,
          lastQueueNumber: qNum,
          lastRegisteredAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });

      patientEmrWrites.push({
        id: p.phone,
        payload: {
          phone: p.phone,
          rmNumber,
          patientName: p.patientName,
          gender: p.gender,
          village: p.village,
          nik: p.nik || '',
          birthDate: p.birthDate || '',
          bloodType: p.bloodType || '-',
          addressDetail: p.addressDetail || '',
          allergies: p.allergies || '',
          chronicConditions: p.chronicConditions || '',
          insuranceType: p.insuranceType || 'Umum',
          bpjsNumber: p.bpjsNumber || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });

      seededTodayRegistrations.push({
        id: `${todayStr}_${qNum}`,
        sessionDate: todayStr,
        queueNumber: qNum,
        rmNumber,
        phone: p.phone,
        patientName: p.patientName,
        gender: p.gender,
        village: p.village,
        complaint: p.today.complaint,
        status: p.todayStatus,
        ticketCode: p.ticketCode,
        totalPayment: p.today.payment ?? 0,
        paymentStatus: p.todayStatus === 'served' ? 'paid' : 'unpaid',
        createdAt: todayRegTime,
        updatedAt: new Date(),
      });

      seededEmrMap.set(p.phone, {
        phone: p.phone,
        rmNumber,
        patientName: p.patientName,
        gender: p.gender,
        village: p.village,
        nik: p.nik || '',
        birthDate: p.birthDate || '',
        bloodType: p.bloodType || '-',
        addressDetail: p.addressDetail || '',
        allergies: p.allergies || '',
        chronicConditions: p.chronicConditions || '',
        insuranceType: p.insuranceType || 'Umum',
        bpjsNumber: p.bpjsNumber || '',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });

    const commitSingleDocsInParallel = async (
      colName: string,
      items: Array<{ id: string; payload: Record<string, unknown> }>,
      concurrency = 5
    ) => {
      for (let i = 0; i < items.length; i += concurrency) {
        const slice = items.slice(i, i + concurrency);
        await Promise.all(
          slice.map(async (item) => {
            try {
              await setDoc(doc(db, colName, item.id), item.payload);
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, `${colName}/${item.id}`);
            }
          })
        );
      }
    };

    const commitInChunks = async (
      colName: string,
      items: Array<{ id: string; payload: Record<string, unknown> }>,
      chunkSize: number
    ) => {
      for (let i = 0; i < items.length; i += chunkSize) {
        const chunk = items.slice(i, i + chunkSize);
        const chunkBatch = writeBatch(db);
        for (const item of chunk) {
          chunkBatch.set(doc(db, colName, item.id), item.payload);
        }
        try {
          await chunkBatch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `${colName}/${chunk[0]?.id ?? ''}`);
        }
      }
    };

    // Write registrations individually (parallelized) and other collections in small chunks
    // so every Firestore request stays well below the 1,000-expression evaluation limit
    await commitSingleDocsInParallel('registrations', registrationWrites, 5);
    await commitInChunks('publicQueue', publicQueueWrites, 5);
    await commitInChunks('patientProfiles', patientProfileWrites, 5);
    await commitInChunks('patientEmrProfiles', patientEmrWrites, 4);

    const sessionAndSettingsBatch = writeBatch(db);
    sessionAndSettingsBatch.set(doc(db, 'clinicSessions', '2026-11-24'), {
      sessionDate: '2026-11-24',
      lastQueueNumber: 10,
      currentServingNumber: 0,
      lastServedNumber: 10,
      servedCount: 10,
      isOpen: false,
      updatedAt: serverTimestamp(),
    });
    sessionAndSettingsBatch.set(doc(db, 'clinicSessions', '2026-12-01'), {
      sessionDate: '2026-12-01',
      lastQueueNumber: 10,
      currentServingNumber: 0,
      lastServedNumber: 10,
      servedCount: 10,
      isOpen: false,
      updatedAt: serverTimestamp(),
    });
    sessionAndSettingsBatch.set(doc(db, 'clinicSessions', todayStr), {
      sessionDate: todayStr,
      lastQueueNumber: 10,
      currentServingNumber: 7,
      lastServedNumber: 4,
      servedCount: 4,
      isOpen: true,
      updatedAt: serverTimestamp(),
    });
    sessionAndSettingsBatch.set(doc(db, 'clinicSettings', 'schedule'), {
      openDays: DEFAULT_OPEN_DAYS,
      clinicName: clinicProfile.clinicName.slice(0, MAX_CLINIC_NAME_LENGTH),
      clinicAddress: clinicProfile.clinicAddress.slice(0, MAX_CLINIC_ADDRESS_LENGTH),
      clinicHours: clinicProfile.clinicHours.slice(0, MAX_CLINIC_HOURS_LENGTH),
      updatedAt: serverTimestamp(),
    });
    try {
      await sessionAndSettingsBatch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `clinicSessions/${todayStr}`);
    }

    try {
      await setDoc(
        doc(db, 'queue_summary', todayStr),
        buildQueueSummaryPayloadFromRegistrations(todayStr, seededTodayRegistrations)
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `queue_summary/${todayStr}`);
    }

    fetchedEmrPhonesRef.current = new Set(seededEmrMap.keys());
    setEmrByPhone(seededEmrMap);
  };

  // One-time demo seed / upgrade to standard EMR + multi-role clinic workflow (Admin only)
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      staffRole !== 'admin' ||
      !hasLoadedRegistrationsOnce ||
      autoSyncedHistoryRef.current
    ) {
      return;
    }
    autoSyncedHistoryRef.current = true;

    const runInitialMigration = async () => {
      try {
        const [newMarkerSnap, emrMarkerSnap, oldAndiSnap, oldIsdaSnap, todaySessionSnap] =
          await Promise.all([
            getDoc(doc(db, 'patientProfiles', '081234560001')),
            getDoc(doc(db, 'patientEmrProfiles', '081234560001')),
            getDoc(doc(db, 'patientProfiles', '082333899901')),
            getDoc(doc(db, 'patientProfiles', '082333899902')),
            getDoc(doc(db, 'clinicSessions', defaultSessionDate)),
          ]);

        const isStaleDemoFromPriorDay =
          newMarkerSnap.exists() &&
          newMarkerSnap.data()?.patientName === 'H. Ahmad Fauzi' &&
          !todaySessionSnap.exists();

        const needsCleanup =
          !newMarkerSnap.exists() ||
          !emrMarkerSnap.exists() ||
          oldAndiSnap.exists() ||
          oldIsdaSnap.exists() ||
          isStaleDemoFromPriorDay;

        if (needsCleanup) {
          await resetAndSeedTenSamplePatients();
          setHistoryTargetPatient(null);
          closeWorkflowModal();
          setActionMessage(
            'Data 10 pasien lengkap beserta Nomor RM, SOAP, ICD-10, & riwayat telah disiapkan.'
          );
        }
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('{"error":')) {
          throw error;
        }
        handleFirestoreError(error, OperationType.WRITE, 'registrations');
      }
    };

    void runInitialMigration();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user, staffRole, hasLoadedRegistrationsOnce]);

  if (!authReady || checkingStaff) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
        Memeriksa sesi petugas...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Login Petugas Klinik</h2>
            <p className="text-xs text-slate-500">
              {clinicProfile.clinicName} · Admin, Suster, Dokter & Apoteker
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed">
          Masuk menggunakan username & password sesuai peran Anda (Suster, Dokter, Apoteker, atau
          Admin) untuk menjalankan alur pemeriksaan antrian.
        </p>

        <form onSubmit={handlePasswordSignIn} className="space-y-3.5">
          <div className="space-y-1.5">
            <label htmlFor="admin-username" className="block text-xs font-semibold text-slate-700">
              Username Petugas
            </label>
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              required
              value={loginUsername}
              onChange={(e) => setLoginUsername(e.target.value)}
              placeholder="Contoh: suster1, dokter, apoteker, atau admin"
              className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-700">
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showLoginPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Masukkan password Anda"
                className="w-full min-h-[46px] pl-3.5 pr-11 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
              />
              <button
                type="button"
                aria-label={showLoginPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                onClick={() => setShowLoginPassword((prev) => !prev)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-lg"
              >
                {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {authError && (
            <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5 space-y-1.5 leading-relaxed">
              <p>{authError}</p>
              {authProviderHelpNeeded && (
                <a
                  href={FIREBASE_AUTH_PROVIDERS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-semibold text-rose-900 underline"
                >
                  Buka Pengaturan Sign-in Firebase Console
                </a>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={signingIn}
            className="w-full min-h-[48px] px-5 py-3 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-700/60 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <KeyRound className="w-4 h-4" />
            <span>{signingIn ? 'Memeriksa...' : 'Masuk dengan Username'}</span>
          </button>
        </form>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-200" />
          <span className="shrink-0 px-3 text-xs text-slate-400">atau</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={signingIn}
          className="w-full min-h-[46px] px-5 py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-800 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
        >
          <ShieldCheck className="w-4 h-4 text-teal-700" />
          <span>Masuk dengan Google (Pemilik Klinik)</span>
        </button>
      </div>
    );
  }

  if (!isStaffVerified || !staffRole) {
    return (
      <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 className="text-lg font-bold text-slate-900">Akses Petugas Diperlukan</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          Akun <span className="font-semibold text-slate-900">{formatAdminIdentity(user.email)}</span>{' '}
          belum terdaftar sebagai petugas resmi klinik (Admin, Suster, Dokter, atau Apoteker).
        </p>
        <button
          type="button"
          onClick={handleSignOut}
          className="min-h-[44px] px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Keluar dari Akun Ini</span>
        </button>
      </div>
    );
  }

  const nextWaitingPatient = registrations.find((r) => r.status === 'waiting');
  const currentInNursePatient = registrations.find((r) => r.status === 'in_nurse');
  const nextReadyDoctorPatient = registrations.find((r) => r.status === 'ready_doctor');
  const currentServingPatient = registrations.find((r) => r.status === 'serving');
  const nextReadyPharmacyPatient = registrations.find((r) => r.status === 'ready_pharmacy');
  const currentInPharmacyPatient = registrations.find((r) => r.status === 'in_pharmacy');

  const isClinicOpen = session ? session.isOpen : true;
  const isDoctorRoomEmpty = !currentServingPatient;

  const availableTabs: ReadonlyArray<readonly [AdminSectionTab, string]> =
    staffRole === 'admin'
      ? [
          ['queue', 'Antrian Pasien'],
          ['emr', 'Rekam Medis'],
          ['reports', 'Laporan'],
          ['schedule', 'Profil & Jadwal Klinik'],
          ['account', 'Akun'],
        ]
      : [
          ['queue', 'Antrian Pasien'],
          ['emr', 'Rekam Medis'],
          ['reports', 'Laporan'],
          ['account', 'Akun'],
        ];

  const filterOptions: ReadonlyArray<readonly [StatusFilter, string]> =
    effectiveRole === 'suster'
      ? [
          ['all', `Semua (${counts.total})`],
          ['waiting', `Antri Suster (${counts.waiting})`],
          ['in_nurse', `Di Suster (${counts.in_nurse})`],
          ['ready_doctor', `Siap Dokter (${counts.ready_doctor})`],
          ['serving', `Di Dokter (${counts.serving})`],
          ['served', `Selesai (${counts.served})`],
        ]
      : effectiveRole === 'dokter'
        ? [
            ['all', `Semua (${counts.total})`],
            ['ready_doctor', `Siap Diperiksa (${counts.ready_doctor})`],
            ['serving', `Di Ruang Dokter (${counts.serving})`],
            ['ready_pharmacy', `Ke Apotek (${counts.ready_pharmacy})`],
            ['served', `Selesai (${counts.served})`],
          ]
        : effectiveRole === 'apoteker'
          ? [
              ['all', `Semua (${counts.total})`],
              ['ready_pharmacy', `Siap Apotek (${counts.ready_pharmacy})`],
              ['in_pharmacy', `Di Apotek (${counts.in_pharmacy})`],
              ['served', `Lunas (${counts.served})`],
            ]
          : [
              ['all', `Semua (${counts.total})`],
              ['waiting', `Tunggu Suster (${counts.waiting})`],
              ['in_nurse', `Cek Suster (${counts.in_nurse})`],
              ['ready_doctor', `Tunggu Dokter (${counts.ready_doctor})`],
              ['serving', `Di Dokter (${counts.serving})`],
              ['ready_pharmacy', `Tunggu Apotek (${counts.ready_pharmacy})`],
              ['in_pharmacy', `Di Apotek (${counts.in_pharmacy})`],
              ['served', `Selesai (${counts.served})`],
              ['skipped', `Dilewati (${counts.skipped})`],
            ];

  return (
    <div className="space-y-5">
      {/* Staff Top Navigation Bar & Breadcrumb Strip (matching RME design) */}
      <section className="no-print bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-6 lg:px-7 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-6 min-w-0 flex-wrap">
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200/80 flex items-center justify-center text-teal-700 shrink-0">
                <Stethoscope className="w-5 h-5" />
              </div>
              <div className="leading-tight">
                <p className="text-sm font-bold text-slate-900 whitespace-nowrap">
                  {clinicProfile.clinicName}
                </p>
                <p className="text-[11px] text-slate-500 whitespace-nowrap">
                  Klinik Pratama &amp; RME
                </p>
              </div>
            </div>

            <nav
              aria-label="Navigasi modul petugas"
              className="flex items-center gap-1 sm:gap-2 overflow-x-auto"
            >
              {availableTabs.map(([tabKey, label]) => {
                const isActive = adminTab === tabKey;
                return (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => setAdminTab(tabKey)}
                    className={`min-h-[42px] px-3 py-2 text-xs lg:text-[13px] font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-teal-700 text-teal-800 bg-teal-50/40 rounded-t-lg'
                        : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-t-lg'
                    }`}
                  >
                    <span>{label}</span>
                    {tabKey === 'emr' && (
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${ROLE_BADGE_CLASSES[staffRole]}`}
                      >
                        {STAFF_ROLE_LABELS[staffRole]}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0 ml-auto">
            <span className="hidden sm:inline text-xs font-medium text-slate-600 whitespace-nowrap">
              {staffDisplayName || formatAdminIdentity(user.email)}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[38px] px-3.5 py-1.5 bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>

        <div className="bg-slate-50/80 border-t border-slate-100 px-4 sm:px-6 lg:px-7 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <p className="text-xs text-slate-500">
            <span className="font-semibold text-slate-700">
              {staffDisplayName || formatAdminIdentity(user.email)}
            </span>
            <span className="mx-1.5 text-slate-300">·</span>
            <span>{STAFF_ROLE_LABELS[staffRole]}</span>
            <span className="mx-1.5 text-slate-300">·</span>
            <span className="text-slate-700 font-medium">
              {adminTab === 'emr'
                ? 'Modul Rekam Medis Elektronik (RME)'
                : adminTab === 'reports'
                  ? 'Modul Laporan Klinik & Statistik'
                  : adminTab === 'schedule'
                    ? 'Pengaturan Profil Klinik & Jadwal Buka'
                    : adminTab === 'account'
                      ? 'Pengaturan Akun Petugas'
                      : 'Modul Antrian & Pelayanan'}
            </span>
          </p>

          {staffRole === 'admin' && adminTab === 'queue' && (
            <div className="flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-xl overflow-x-auto">
              {(
                [
                  ['admin', 'Semua'],
                  ['suster', 'Suster'],
                  ['dokter', 'Dokter'],
                  ['apoteker', 'Apoteker'],
                ] as const
              ).map(([roleKey, label]) => (
                <button
                  key={roleKey}
                  type="button"
                  onClick={() => {
                    setAdminStationPreview(roleKey);
                    setStatusFilter('all');
                  }}
                  className={`min-h-[30px] px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    adminStationPreview === roleKey
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {adminTab === 'schedule' && staffRole === 'admin' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Card 1: Identitas & Alamat Klinik (Editable Custom Clinic Profile) */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 lg:p-7 space-y-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-teal-700" />
                <h3 className="text-lg lg:text-xl font-bold text-slate-900">
                  Identitas &amp; Alamat Klinik
                </h3>
              </div>
              <p className="text-sm text-slate-600">
                Sesuaikan nama klinik/praktik, alamat lengkap, dan jam pelayanan yang tampil di
                halaman pasien, layar antrian TV, serta kop surat RM &amp; laporan.
              </p>
            </div>

            <form onSubmit={handleSaveClinicProfile} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="clinic-name-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Nama Klinik / Praktik Dokter *
                </label>
                <input
                  id="clinic-name-input"
                  type="text"
                  required
                  minLength={2}
                  maxLength={MAX_CLINIC_NAME_LENGTH}
                  value={draftClinicName}
                  onChange={(e) => {
                    setProfileFeedback(null);
                    setDraftClinicName(e.target.value);
                  }}
                  placeholder="Contoh: Dr. H. Gunawan, MMRS"
                  className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="clinic-address-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Alamat Lengkap Klinik *
                </label>
                <textarea
                  id="clinic-address-input"
                  rows={2}
                  required
                  minLength={3}
                  maxLength={MAX_CLINIC_ADDRESS_LENGTH}
                  value={draftClinicAddress}
                  onChange={(e) => {
                    setProfileFeedback(null);
                    setDraftClinicAddress(e.target.value);
                  }}
                  placeholder="Contoh: Prupuh, Kec. Panceng, Kabupaten Gresik"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white resize-y"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="clinic-hours-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Jam Pelayanan *
                </label>
                <input
                  id="clinic-hours-input"
                  type="text"
                  required
                  minLength={3}
                  maxLength={MAX_CLINIC_HOURS_LENGTH}
                  value={draftClinicHours}
                  onChange={(e) => {
                    setProfileFeedback(null);
                    setDraftClinicHours(e.target.value);
                  }}
                  placeholder="Contoh: 06.00 – 21.00 WIB"
                  className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-1">
                <p className="font-semibold text-slate-900">Pratinjau Kop &amp; Header Klinik:</p>
                <p className="font-bold text-slate-900">
                  {draftClinicName.trim() || clinicProfile.clinicName}
                </p>
                <p className="inline-flex items-start gap-1.5 text-slate-600">
                  <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                  <span>{draftClinicAddress.trim() || clinicProfile.clinicAddress}</span>
                </p>
                <p className="text-slate-500">
                  Jam Buka: {draftClinicHours.trim() || clinicProfile.clinicHours}
                </p>
              </div>

              {profileFeedback && (
                <p
                  className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
                    profileFeedback.type === 'success'
                      ? 'text-teal-800 bg-teal-50 border-teal-200'
                      : 'text-rose-800 bg-rose-50 border-rose-200'
                  }`}
                >
                  {profileFeedback.text}
                </p>
              )}

              <button
                type="submit"
                disabled={profileBusy}
                className="min-h-[48px] px-6 py-3 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Save className="w-4 h-4" />
                <span>{profileBusy ? 'Menyimpan...' : 'Simpan Identitas Klinik'}</span>
              </button>
            </form>
          </section>

          {/* Card 2: Hari Buka Praktik */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 lg:p-7 space-y-5 lg:space-y-6">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Calendar className="w-5 h-5 text-teal-700" />
                <h3 className="text-lg lg:text-xl font-bold text-slate-900">
                  Pengaturan Hari Buka Praktik
                </h3>
              </div>
              <p className="text-sm text-slate-600">
                Pilih hari apa saja pasien dapat mengambil antrian (misal hanya Minggu, hanya
                Sabtu &amp; Minggu, atau setiap hari).
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setScheduleFeedback(null);
                  setDraftOpenDays([...DEFAULT_OPEN_DAYS]);
                }}
                className="min-h-[40px] lg:min-h-[42px] px-3.5 lg:px-4 py-1.5 text-xs lg:text-[13px] font-semibold rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 transition-colors"
              >
                Setiap Hari
              </button>
              <button
                type="button"
                onClick={() => {
                  setScheduleFeedback(null);
                  setDraftOpenDays([0]);
                }}
                className="min-h-[40px] lg:min-h-[42px] px-3.5 lg:px-4 py-1.5 text-xs lg:text-[13px] font-semibold rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 transition-colors"
              >
                Minggu Saja
              </button>
              <button
                type="button"
                onClick={() => {
                  setScheduleFeedback(null);
                  setDraftOpenDays([6, 0]);
                }}
                className="min-h-[40px] lg:min-h-[42px] px-3.5 lg:px-4 py-1.5 text-xs lg:text-[13px] font-semibold rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 transition-colors"
              >
                Sabtu &amp; Minggu Saja
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5 lg:gap-3">
              {WEEKDAY_OPTIONS.map((day) => {
                const active = draftOpenDays.includes(day.value);
                return (
                  <button
                    key={day.value}
                    type="button"
                    onClick={() => handleToggleDay(day.value)}
                    className={`min-h-[52px] lg:min-h-[68px] px-3 py-2.5 rounded-xl border text-sm lg:text-[15px] font-semibold transition-colors flex flex-col items-center justify-center ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{day.label}</span>
                    <span
                      className={`text-[11px] lg:text-xs font-normal ${active ? 'text-teal-100' : 'text-slate-400'}`}
                    >
                      {active ? 'Buka' : 'Tutup'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs lg:text-sm text-slate-700 space-y-1">
              <p className="font-semibold text-slate-900">Pratinjau Jadwal untuk Pasien:</p>
              <p>
                {formatOpenDaysSummary(draftOpenDays)} · {clinicProfile.clinicHours}
              </p>
            </div>

            {scheduleFeedback && (
              <p
                className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
                  scheduleFeedback.type === 'success'
                    ? 'text-teal-800 bg-teal-50 border-teal-200'
                    : 'text-rose-800 bg-rose-50 border-rose-200'
                }`}
              >
                {scheduleFeedback.text}
              </p>
            )}

            <button
              type="button"
              disabled={scheduleBusy}
              onClick={handleSaveSchedule}
              className="min-h-[48px] px-6 py-3 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-700/60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>{scheduleBusy ? 'Menyimpan...' : 'Simpan Jadwal Hari Buka'}</span>
            </button>
          </section>
        </div>
      )}

      {adminTab === 'emr' && (
        <RekamMedisView
          emrCache={emrByPhone}
          onEmrProfileSaved={upsertCachedEmrProfile}
          staffRole={staffRole}
          currentStaffName={staffDisplayName || formatAdminIdentity(user.email)}
          currentStaffUid={user.uid}
          currentSipNumber={staffSipNumber}
          clinicProfile={clinicProfile}
          statusLabels={STATUS_LABELS}
          statusClasses={STATUS_CLASSES}
          onOpenWalkInForPatient={(patient) => {
            setWalkInInitialPatient(patient);
            setWalkInModalOpen(true);
          }}
          mapRegistrationDoc={mapRegistrationDoc}
        />
      )}

      {adminTab === 'reports' && (
        <LaporanView
          defaultSessionDate={defaultSessionDate}
          emrByPhone={emrByPhone}
          ensureEmrLoadedForPhones={ensureEmrLoadedForPhones}
          clinicProfile={clinicProfile}
          statusLabels={STATUS_LABELS}
          mapRegistrationDoc={mapRegistrationDoc}
        />
      )}

      {adminTab === 'account' && (
        <StaffAccountSection
          user={user}
          staffRole={staffRole}
          currentDisplayName={staffDisplayName}
          currentSipNumber={staffSipNumber}
          actionBusy={actionBusy}
          onResetDemoData={async () => {
            setActionBusy(true);
            try {
              await resetAndSeedTenSamplePatients();
              setHistoryTargetPatient(null);
              closeWorkflowModal();
              setSelectedDate(defaultSessionDate);
              setAdminTab('queue');
              setActionMessage(
                'Seluruh data lama dihapus dan 10 pasien baru lengkap dengan Nomor RM, SOAP, ICD-10, & riwayat berhasil dibuat.'
              );
            } catch (error) {
              if (error instanceof Error && error.message.startsWith('{"error":')) {
                throw error;
              }
              handleFirestoreError(error, OperationType.WRITE, 'registrations');
            } finally {
              setActionBusy(false);
            }
          }}
        />
      )}

      {adminTab === 'queue' && (
        <>
          {/* Queue Controls Card */}
          <section className="no-print bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 lg:p-7 space-y-5 lg:space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 lg:gap-3">
                <input
                  type="date"
                  aria-label="Pilih tanggal sesi"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="min-h-[44px] lg:min-h-[46px] px-3 lg:px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  onClick={toggleVoiceEnabled}
                  className={`min-h-[44px] lg:min-h-[46px] px-3.5 lg:px-4 py-2 text-xs lg:text-[13px] font-semibold rounded-xl border inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    voiceEnabled
                      ? 'bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100'
                      : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  <span>{voiceEnabled ? 'Suara: Aktif (3x)' : 'Suara: Mati'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleClinicOpen}
                  disabled={actionBusy}
                  className={`min-h-[44px] lg:min-h-[46px] px-4 lg:px-4.5 py-2 text-xs lg:text-[13px] font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                    isClinicOpen
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                      : 'bg-rose-50 border-rose-200 text-rose-800 hover:bg-rose-100'
                  }`}
                >
                  {isClinicOpen ? 'Status: Pendaftaran Buka' : 'Status: Pendaftaran Tutup'}
                </button>
              </div>

              {staffRole !== 'apoteker' && (
                <button
                  type="button"
                  onClick={() => {
                    setWalkInInitialPatient(null);
                    setWalkInModalOpen(true);
                  }}
                  className="min-h-[44px] lg:min-h-[46px] px-4 lg:px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs lg:text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Daftar Antrian (Loket)</span>
                </button>
              )}
            </div>

            {/* Station Metrics & Quick Actions */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 pt-4 border-t border-slate-100 items-center">
              {/* Metrics by active role */}
              {effectiveRole === 'suster' && (
                <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                  <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-amber-800">Antri Suster</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-amber-900">
                      {counts.waiting}
                    </p>
                  </div>
                  <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-sky-800">Meja Suster</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-sky-900">
                      {currentInNursePatient
                        ? formatQueueNumber(currentInNursePatient.queueNumber)
                        : '—'}
                    </p>
                  </div>
                  <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-indigo-800">Siap Dokter</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-indigo-900">
                      {counts.ready_doctor}
                    </p>
                  </div>
                  <div
                    className={`rounded-xl p-3 lg:p-4 border ${
                      isDoctorRoomEmpty
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-teal-50 border-teal-200'
                    }`}
                  >
                    <p className="text-[11px] lg:text-xs text-slate-600">Ruang Dokter</p>
                    <p
                      className={`font-mono text-base sm:text-lg lg:text-xl font-bold tabular-nums ${
                        isDoctorRoomEmpty ? 'text-emerald-800' : 'text-teal-900'
                      }`}
                    >
                      {isDoctorRoomEmpty
                        ? 'Kosong'
                        : `No. ${formatQueueNumber(currentServingPatient.queueNumber)}`}
                    </p>
                  </div>
                </div>
              )}

              {effectiveRole === 'dokter' && (
                <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                  <div className="bg-teal-50/80 border border-teal-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-teal-800">Ruang Dokter</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-teal-900">
                      {currentServingPatient
                        ? formatQueueNumber(currentServingPatient.queueNumber)
                        : 'Kosong'}
                    </p>
                  </div>
                  <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-indigo-800">Siap Diperiksa</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-indigo-900">
                      {counts.ready_doctor}
                    </p>
                  </div>
                  <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-amber-800">Masih di Suster</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-amber-900">
                      {counts.waiting + counts.in_nurse}
                    </p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-slate-500">Ke Apotek/Selesai</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-slate-900">
                      {counts.ready_pharmacy + counts.in_pharmacy + counts.served}
                    </p>
                  </div>
                </div>
              )}

              {effectiveRole === 'apoteker' && (
                <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                  <div className="bg-violet-50/80 border border-violet-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-violet-800">Menunggu Obat</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-violet-900">
                      {counts.ready_pharmacy}
                    </p>
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-emerald-800">Di Apotek</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-emerald-900">
                      {currentInPharmacyPatient
                        ? formatQueueNumber(currentInPharmacyPatient.queueNumber)
                        : '—'}
                    </p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-slate-500">Lunas & Pulang</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-slate-900">
                      {counts.served}
                    </p>
                  </div>
                  <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-teal-800">Total Lunas</p>
                    <p className="font-mono text-sm sm:text-base lg:text-lg font-bold tabular-nums text-teal-900 truncate">
                      {formatRupiah(counts.revenueToday)}
                    </p>
                  </div>
                </div>
              )}

              {effectiveRole === 'admin' && (
                <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-slate-500">Total Daftar</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-slate-900">
                      {counts.total}
                    </p>
                  </div>
                  <div className="bg-sky-50/70 border border-sky-200/80 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-sky-800">Tunggu / Suster</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-sky-900">
                      {counts.waiting + counts.in_nurse}
                    </p>
                  </div>
                  <div className="bg-teal-50/80 border border-teal-200 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-teal-800">Siap / Di Dokter</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-teal-900">
                      {counts.ready_doctor + counts.serving}
                    </p>
                  </div>
                  <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-3 lg:p-4">
                    <p className="text-[11px] lg:text-xs text-emerald-800">Apotek / Selesai</p>
                    <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-emerald-900">
                      {counts.ready_pharmacy + counts.in_pharmacy + counts.served}
                    </p>
                  </div>
                </div>
              )}

              {/* Quick Call Action Buttons per Role */}
              <div className="lg:col-span-6 flex flex-wrap gap-2 lg:gap-3">
                {(effectiveRole === 'suster' || effectiveRole === 'admin') && (
                  <>
                    {currentInNursePatient ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openModalForStage(currentInNursePatient, 'nurse')}
                          className="flex-1 min-h-[48px] lg:min-h-[54px] px-4 lg:px-5 py-2.5 bg-sky-700 hover:bg-sky-800 text-white text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <Activity className="w-4 h-4 shrink-0" />
                          <span>
                            Isi Cek Suster: No. {formatQueueNumber(currentInNursePatient.queueNumber)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => speakForStatus(currentInNursePatient, 'suster')}
                          className="min-h-[48px] lg:min-h-[54px] px-3.5 lg:px-4 py-2.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Volume2 className="w-4 h-4" />
                          <span>Panggil Ulang (3x)</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={actionBusy || !nextWaitingPatient}
                        onClick={() =>
                          nextWaitingPatient &&
                          void handleSetStatus(nextWaitingPatient, 'in_nurse', {
                            openStageAfter: 'nurse',
                            voiceDestination: 'suster',
                          })
                        }
                        className="flex-1 min-h-[48px] lg:min-h-[54px] px-4 lg:px-5 py-2.5 bg-sky-700 hover:bg-sky-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Play className="w-4 h-4 shrink-0" />
                        <span>
                          {nextWaitingPatient
                            ? `Panggil Cek Suster: No. ${formatQueueNumber(nextWaitingPatient.queueNumber)}`
                            : 'Tidak Ada Antrian Suster'}
                        </span>
                      </button>
                    )}

                    {nextReadyDoctorPatient && isDoctorRoomEmpty && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleSetStatus(nextReadyDoctorPatient, 'serving', {
                            voiceDestination: 'dokter',
                            openStageAfter: effectiveRole === 'admin' ? 'doctor' : undefined,
                          })
                        }
                        className="min-h-[48px] lg:min-h-[54px] px-4 lg:px-5 py-2.5 bg-indigo-700 hover:bg-indigo-800 text-white text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Stethoscope className="w-4 h-4 shrink-0" />
                        <span>
                          Panggil ke Dokter: No. {formatQueueNumber(nextReadyDoctorPatient.queueNumber)}
                        </span>
                      </button>
                    )}
                  </>
                )}

                {effectiveRole === 'dokter' && (
                  <>
                    {currentServingPatient ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openModalForStage(currentServingPatient, 'doctor')}
                          className="flex-1 min-h-[48px] px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <Stethoscope className="w-4 h-4 shrink-0" />
                          <span>
                            Periksa & Tulis Resep: No.{' '}
                            {formatQueueNumber(currentServingPatient.queueNumber)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => speakForStatus(currentServingPatient, 'dokter')}
                          className="min-h-[48px] px-3.5 py-2.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Volume2 className="w-4 h-4" />
                          <span>Panggil Ulang (3x)</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={actionBusy || !nextReadyDoctorPatient}
                        onClick={() =>
                          nextReadyDoctorPatient &&
                          void handleSetStatus(nextReadyDoctorPatient, 'serving', {
                            openStageAfter: 'doctor',
                            voiceDestination: 'dokter',
                          })
                        }
                        className="flex-1 min-h-[48px] px-4 py-2.5 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Play className="w-4 h-4 shrink-0" />
                        <span>
                          {nextReadyDoctorPatient
                            ? `Panggil Masuk Dokter: No. ${formatQueueNumber(nextReadyDoctorPatient.queueNumber)}`
                            : 'Belum Ada Pasien Siap Dokter'}
                        </span>
                        <ChevronRight className="w-4 h-4 shrink-0" />
                      </button>
                    )}
                  </>
                )}

                {effectiveRole === 'apoteker' && (
                  <>
                    {currentInPharmacyPatient ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openModalForStage(currentInPharmacyPatient, 'pharmacy')}
                          className="flex-1 min-h-[48px] px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <Pill className="w-4 h-4 shrink-0" />
                          <span>
                            Obat & Pembayaran: No.{' '}
                            {formatQueueNumber(currentInPharmacyPatient.queueNumber)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => speakForStatus(currentInPharmacyPatient, 'apotek')}
                          className="min-h-[48px] px-3.5 py-2.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Volume2 className="w-4 h-4" />
                          <span>Panggil Ulang (3x)</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={actionBusy || !nextReadyPharmacyPatient}
                        onClick={() =>
                          nextReadyPharmacyPatient &&
                          void handleSetStatus(nextReadyPharmacyPatient, 'in_pharmacy', {
                            openStageAfter: 'pharmacy',
                            voiceDestination: 'apotek',
                          })
                        }
                        className="flex-1 min-h-[48px] px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Play className="w-4 h-4 shrink-0" />
                        <span>
                          {nextReadyPharmacyPatient
                            ? `Panggil Ambil Obat: No. ${formatQueueNumber(nextReadyPharmacyPatient.queueNumber)}`
                            : 'Belum Ada Antrian Obat'}
                        </span>
                        <ChevronRight className="w-4 h-4 shrink-0" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {voiceStatus?.isSpeaking && (
              <div className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950">
                <div className="flex items-center gap-2 min-w-0">
                  <Volume2 className="w-4 h-4 text-amber-700 shrink-0" />
                  <span className="font-semibold truncate">
                    Memanggil suara ({voiceStatus.currentRepeat}/{voiceStatus.totalRepeats}): No.{' '}
                    {formatQueueNumber(voiceStatus.queueNumber)} · {voiceStatus.patientName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => stopVoiceAnnouncement(setVoiceStatus)}
                  className="min-h-[36px] px-3 py-1 bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs font-semibold rounded-lg inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Hentikan</span>
                </button>
              </div>
            )}

            {voiceStatus?.errorMessage && (
              <div className="flex items-center justify-between gap-3 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 text-xs text-rose-900">
                <span>{voiceStatus.errorMessage}</span>
                <button
                  type="button"
                  onClick={() => setVoiceStatus(null)}
                  className="text-xs font-semibold underline shrink-0"
                >
                  Tutup
                </button>
              </div>
            )}

            {actionMessage && (
              <p className="text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-xl px-3.5 py-2">
                {actionMessage}
              </p>
            )}
          </section>

          {/* Filter & Patient List */}
          <section className="no-print bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 lg:p-7 space-y-4 lg:space-y-5">
            <div className="flex flex-col md:flex-row md:items-center lg:items-start justify-between gap-3 lg:gap-4">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto lg:overflow-visible lg:flex-wrap">
                {filterOptions.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`min-h-[38px] lg:min-h-[40px] px-3 lg:px-3.5 py-1.5 text-xs lg:text-[13px] font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative md:w-80 lg:w-80 xl:w-96 shrink-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama, No. RM, HP, ICD-10, desa..."
                  className="w-full min-h-[44px] lg:min-h-[46px] pl-10 pr-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                />
              </div>
            </div>

            {loadingList ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Memuat daftar pasien terdaftar...
              </div>
            ) : filteredRegistrations.length === 0 ? (
              <div className="py-12 text-center space-y-3 border border-dashed border-slate-200 rounded-xl px-4">
                <Users className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-semibold text-slate-700">
                  {registrations.length === 0
                    ? 'Belum ada pasien mendaftar pada tanggal ini.'
                    : 'Tidak ada pasien yang cocok dengan filter.'}
                </p>
                {registrations.length === 0 && staffRole === 'admin' && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={async () => {
                      setActionBusy(true);
                      try {
                        await resetAndSeedTenSamplePatients();
                        setSelectedDate(defaultSessionDate);
                        setActionMessage(
                          '10 pasien sample lengkap dengan Nomor RM, SOAP, ICD-10 & riwayat berhasil dibuat.'
                        );
                      } catch (error) {
                        handleFirestoreError(error, OperationType.WRITE, 'registrations');
                      } finally {
                        setActionBusy(false);
                      }
                    }}
                    className="min-h-[42px] px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>{actionBusy ? 'Menyiapkan Data...' : 'Muat 10 Sample Pasien & RM'}</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {paginatedRegistrations.map((patient) => {
                  const patientEmr = patient.phone ? emrByPhone.get(patient.phone) : undefined;
                  const displayRm = patient.rmNumber || patientEmr?.rmNumber || '';
                  const bmiInfo = calculateBmi(patient.weightKg, patient.heightCm);
                  const hasVitalsOrNurseNote = Boolean(
                    patient.anamnesis ||
                      patient.bloodPressure ||
                      patient.bodyTemperature ||
                      patient.bloodSugar ||
                      patient.heartRate ||
                      patient.respiratoryRate ||
                      patient.spo2 ||
                      patient.weightKg ||
                      patient.heightCm ||
                      patient.examinationNote
                  );
                  const hasDoctorSoap = Boolean(
                    patient.icd10Code ||
                      patient.icd10Name ||
                      patient.doctorDiagnosis ||
                      patient.medicalAction ||
                      patient.prescription ||
                      patient.followUpNote
                  );

                  const isExpanded = Boolean(expandedPatientIds[patient.id]);

                  return (
                  <div key={patient.id} className="py-1.5">
                    {/* Compact Summary Header Row (click anywhere or the dropdown button to expand) */}
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => togglePatientExpanded(patient.id)}
                      className={`w-full py-3 lg:py-3.5 px-2.5 sm:px-3.5 rounded-xl flex items-center justify-between gap-3 sm:gap-4 text-left transition-colors ${
                        isExpanded ? 'bg-slate-50/90' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <div className="flex items-start sm:items-center gap-3.5 lg:gap-4 min-w-0 flex-1">
                        <div className="w-11 h-11 lg:w-12 lg:h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                          <span className="font-mono text-base lg:text-lg font-bold tabular-nums text-slate-900">
                            {formatQueueNumber(patient.queueNumber)}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <h3 className="text-base lg:text-[17px] font-bold text-slate-900 truncate">
                              {patient.patientName}
                            </h3>
                            {displayRm && (
                              <span className="font-mono text-[11px] lg:text-xs font-semibold px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-teal-800 tabular-nums">
                                {displayRm}
                              </span>
                            )}
                            <span
                              className={`text-xs font-semibold px-2 py-0.5 rounded-md border ${STATUS_CLASSES[patient.status]}`}
                            >
                              {STATUS_LABELS[patient.status]}
                            </span>
                            {patient.isLocked && (
                              <span
                                title={`Dikunci oleh ${patient.lockedByName || 'Petugas'}`}
                                className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-900 inline-flex items-center gap-1"
                              >
                                <Lock className="w-3 h-3" />
                                Terkunci
                              </span>
                            )}
                            {patient.paymentStatus === 'paid' && (
                              <span className="text-[11px] lg:text-xs font-semibold px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800">
                                Lunas {formatRupiah(patient.totalPayment)}
                              </span>
                            )}
                          </div>
                          <p className="text-xs lg:text-[13px] text-slate-500 leading-snug">
                            {patient.gender ? `${patient.gender} · ` : ''}
                            {patientEmr?.insuranceType && patientEmr.insuranceType !== 'Umum'
                              ? `${patientEmr.insuranceType} · `
                              : ''}
                            {patient.phone ? (
                              <>
                                WA/HP:{' '}
                                <span className="font-mono font-medium text-slate-700 tabular-nums">
                                  {patient.phone}
                                </span>{' '}
                                ·{' '}
                              </>
                            ) : null}
                            Desa {patient.village}, Kec. Panceng · Daftar pukul{' '}
                            <span className="tabular-nums">{formatTimeWib(patient.createdAt)}</span>
                            {patient.ticketCode ? (
                              <>
                                {' '}
                                · Kode Tiket:{' '}
                                <span className="font-mono font-semibold text-slate-700">
                                  {patient.ticketCode}
                                </span>
                              </>
                            ) : null}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`min-h-[38px] px-3 lg:px-3.5 py-1.5 rounded-xl border text-xs lg:text-[13px] font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors ${
                          isExpanded
                            ? 'bg-teal-50 border-teal-200 text-teal-800'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <span>{isExpanded ? 'Tutup' : 'Detail & Aksi'}</span>
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-200 ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </span>
                    </button>

                    {/* Expandable Dropdown Detail & Actions */}
                    {isExpanded && (
                      <div className="mt-1.5 mb-3 mx-1 sm:ml-[66px] lg:ml-[74px] sm:mr-2 bg-slate-50/70 border border-slate-200 rounded-xl p-4 lg:p-5 space-y-3.5">
                        {patientEmr?.allergies && (
                          <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 inline-flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                            <span>Alergi: {patientEmr.allergies}</span>
                          </p>
                        )}

                        <p className="text-sm lg:text-[15px] text-slate-800 leading-snug">
                          <strong className="font-semibold text-slate-900">Keluhan:</strong>{' '}
                          {patient.complaint}
                        </p>

                        {(hasVitalsOrNurseNote || hasDoctorSoap) && (
                          <div
                            className={
                              hasVitalsOrNurseNote && hasDoctorSoap
                                ? 'grid grid-cols-1 xl:grid-cols-2 gap-3 items-start'
                                : 'space-y-2.5'
                            }
                          >
                            {/* Subjective & Objective (Nurse Vitals) Summary */}
                            {hasVitalsOrNurseNote && (
                              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs lg:text-[13px] text-slate-700 space-y-1">
                                {patient.anamnesis && (
                                  <p className="text-slate-700">
                                    <strong className="text-slate-900">Anamnesis (S):</strong>{' '}
                                    {patient.anamnesis}
                                  </p>
                                )}
                                {(patient.bloodPressure ||
                                  patient.bodyTemperature ||
                                  patient.heartRate ||
                                  patient.respiratoryRate ||
                                  patient.spo2 ||
                                  patient.bloodSugar ||
                                  patient.weightKg ||
                                  patient.heightCm) && (
                                  <p className="font-medium text-slate-800 tabular-nums">
                                    {[
                                      patient.bloodPressure
                                        ? `TD: ${patient.bloodPressure} mmHg`
                                        : '',
                                      patient.bodyTemperature
                                        ? `Suhu: ${patient.bodyTemperature} °C`
                                        : '',
                                      patient.heartRate ? `Nadi: ${patient.heartRate} x/mnt` : '',
                                      patient.respiratoryRate
                                        ? `RR: ${patient.respiratoryRate} x/mnt`
                                        : '',
                                      patient.spo2 ? `SpO2: ${patient.spo2}%` : '',
                                      patient.bloodSugar ? `GDS: ${patient.bloodSugar} mg/dL` : '',
                                      patient.weightKg ? `BB: ${patient.weightKg} kg` : '',
                                      patient.heightCm ? `TB: ${patient.heightCm} cm` : '',
                                      bmiInfo ? `IMT: ${bmiInfo.bmi} (${bmiInfo.category})` : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                )}
                                {patient.examinationNote && (
                                  <p className="text-slate-600">
                                    Catatan Objektif: {patient.examinationNote}
                                  </p>
                                )}
                                {patient.examinedAt && (
                                  <p className="text-[11px] text-slate-500 flex items-center gap-1">
                                    <Clock className="w-3 h-3 shrink-0" />
                                    <span>Cek Suster: {formatDateTimeWib(patient.examinedAt)}</span>
                                  </p>
                                )}
                              </div>
                            )}

                            {/* Assessment & Plan (Doctor SOAP) Summary */}
                            {hasDoctorSoap && (
                              <div className="bg-teal-50/70 border border-teal-200/80 rounded-lg px-3.5 py-2.5 text-xs lg:text-[13px] text-slate-700 space-y-0.5">
                                {(patient.icd10Code || patient.icd10Name) && (
                                  <p>
                                    <strong className="text-teal-950">ICD-10:</strong>{' '}
                                    <span className="font-mono font-semibold text-teal-900">
                                      {patient.icd10Code}
                                    </span>
                                    {patient.icd10Name ? ` · ${patient.icd10Name}` : ''}
                                  </p>
                                )}
                                {patient.doctorDiagnosis && (
                                  <p>
                                    <strong className="text-teal-950">Diagnosa (A):</strong>{' '}
                                    {patient.doctorDiagnosis}
                                  </p>
                                )}
                                {patient.medicalAction && (
                                  <p>
                                    <strong className="text-teal-950">Tindakan:</strong>{' '}
                                    {patient.medicalAction}
                                  </p>
                                )}
                                {patient.prescription && (
                                  <p>
                                    <strong className="text-teal-950">Resep / Terapi (P):</strong>{' '}
                                    {patient.prescription}
                                  </p>
                                )}
                                {patient.followUpNote && (
                                  <p>
                                    <strong className="text-teal-950">Anjuran:</strong>{' '}
                                    {patient.followUpNote}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Role-Aware Row Action Buttons */}
                        <div className="pt-2.5 border-t border-slate-200/80 flex flex-wrap items-center gap-2">
                          {patient.phone && (
                            <button
                              type="button"
                              onClick={() => setHistoryTargetPatient(patient)}
                              className="min-h-[42px] px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                            >
                              <FileText className="w-4 h-4" />
                              <span>Rekam Medis</span>
                            </button>
                          )}

                          {/* Waiting -> Suster/Admin */}
                          {patient.status === 'waiting' &&
                            (staffRole === 'admin' || staffRole === 'suster') && (
                              <>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() =>
                                    void handleSetStatus(patient, 'in_nurse', {
                                      openStageAfter: 'nurse',
                                      voiceDestination: 'suster',
                                    })
                                  }
                                  className="min-h-[42px] px-3.5 py-2 bg-sky-700 hover:bg-sky-800 text-white text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <UserCheck className="w-4 h-4" />
                                  <span>Panggil Suster</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleSetStatus(patient, 'skipped')}
                                  className="min-h-[42px] px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <SkipForward className="w-4 h-4" />
                                  <span>Lewati</span>
                                </button>
                              </>
                            )}

                          {/* In Nurse -> Suster/Admin */}
                          {patient.status === 'in_nurse' &&
                            (staffRole === 'admin' || staffRole === 'suster') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openModalForStage(patient, 'nurse')}
                                  className="min-h-[42px] px-3.5 py-2 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Activity className="w-4 h-4" />
                                  <span>Input Cek Suster</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => speakForStatus(patient, 'suster')}
                                  className="min-h-[42px] px-3 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Volume2 className="w-4 h-4" />
                                  <span>Panggil 3x</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleSetStatus(patient, 'ready_doctor')}
                                  className="min-h-[42px] px-3.5 py-2 bg-indigo-700 hover:bg-indigo-800 text-white text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Check className="w-4 h-4" />
                                  <span>Siap ke Dokter</span>
                                </button>
                              </>
                            )}

                          {/* Ready Doctor -> Suster (only if doctor room empty) & Dokter/Admin */}
                          {patient.status === 'ready_doctor' && (
                            <>
                              {(staffRole === 'admin' || staffRole === 'suster') && (
                                <button
                                  type="button"
                                  onClick={() => openModalForStage(patient, 'nurse')}
                                  className="min-h-[42px] px-3 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Activity className="w-4 h-4" />
                                  <span>Edit Tensi</span>
                                </button>
                              )}

                              {staffRole === 'suster' ? (
                                <button
                                  type="button"
                                  disabled={actionBusy || !isDoctorRoomEmpty}
                                  onClick={() =>
                                    void handleSetStatus(patient, 'serving', {
                                      voiceDestination: 'dokter',
                                    })
                                  }
                                  className="min-h-[42px] px-3.5 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Stethoscope className="w-4 h-4" />
                                  <span>
                                    {isDoctorRoomEmpty ? 'Panggil ke Dokter' : 'Ruang Dokter Terisi'}
                                  </span>
                                </button>
                              ) : staffRole === 'dokter' || staffRole === 'admin' ? (
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() =>
                                    void handleSetStatus(patient, 'serving', {
                                      openStageAfter: 'doctor',
                                      voiceDestination: 'dokter',
                                    })
                                  }
                                  className="min-h-[42px] px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Stethoscope className="w-4 h-4" />
                                  <span>Masuk Ruang Dokter</span>
                                </button>
                              ) : null}
                            </>
                          )}

                          {/* Serving (In Doctor Room) */}
                          {patient.status === 'serving' && (
                            <>
                              {(staffRole === 'admin' || staffRole === 'dokter') && (
                                <button
                                  type="button"
                                  onClick={() => openModalForStage(patient, 'doctor')}
                                  className="min-h-[42px] px-3.5 py-2 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Stethoscope className="w-4 h-4" />
                                  <span>Periksa & Resep</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => speakForStatus(patient, 'dokter')}
                                className="min-h-[42px] px-3 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                              >
                                <Volume2 className="w-4 h-4" />
                                <span>Panggil 3x</span>
                              </button>
                              {(staffRole === 'admin' || staffRole === 'dokter') && (
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleSetStatus(patient, 'ready_pharmacy')}
                                  className="min-h-[42px] px-3.5 py-2 bg-violet-700 hover:bg-violet-800 text-white text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Check className="w-4 h-4" />
                                  <span>Kirim ke Apotek</span>
                                </button>
                              )}
                            </>
                          )}

                          {/* Ready Pharmacy -> Apoteker / Admin */}
                          {patient.status === 'ready_pharmacy' &&
                            (staffRole === 'admin' || staffRole === 'apoteker') && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() =>
                                  void handleSetStatus(patient, 'in_pharmacy', {
                                    openStageAfter: 'pharmacy',
                                    voiceDestination: 'apotek',
                                  })
                                }
                                className="min-h-[42px] px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                              >
                                <Pill className="w-4 h-4" />
                                <span>Panggil Ambil Obat</span>
                              </button>
                            )}

                          {/* In Pharmacy -> Apoteker / Admin */}
                          {patient.status === 'in_pharmacy' &&
                            (staffRole === 'admin' || staffRole === 'apoteker') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openModalForStage(patient, 'pharmacy')}
                                  className="min-h-[42px] px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Banknote className="w-4 h-4" />
                                  <span>Obat & Bayar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => speakForStatus(patient, 'apotek')}
                                  className="min-h-[42px] px-3 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <Volume2 className="w-4 h-4" />
                                  <span>Panggil 3x</span>
                                </button>
                              </>
                            )}

                          {/* Served or Skipped */}
                          {(patient.status === 'served' || patient.status === 'skipped') && (
                            <>
                              {patient.status === 'served' && !patient.isLocked && (
                                <>
                                  {staffRole === 'admin' && (
                                    <button
                                      type="button"
                                      onClick={() => openModalForStage(patient, 'nurse')}
                                      className="min-h-[42px] px-3 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                    >
                                      <Activity className="w-4 h-4" />
                                      <span>Edit Cek</span>
                                    </button>
                                  )}
                                  {(staffRole === 'admin' || staffRole === 'dokter') && (
                                    <button
                                      type="button"
                                      onClick={() => openModalForStage(patient, 'doctor')}
                                      className="min-h-[42px] px-3 py-2 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                    >
                                      <Stethoscope className="w-4 h-4" />
                                      <span>Edit Resep</span>
                                    </button>
                                  )}
                                  {(staffRole === 'admin' || staffRole === 'apoteker') && (
                                    <button
                                      type="button"
                                      onClick={() => openModalForStage(patient, 'pharmacy')}
                                      className="min-h-[42px] px-3 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                    >
                                      <Banknote className="w-4 h-4" />
                                      <span>Edit Bayar</span>
                                    </button>
                                  )}
                                </>
                              )}
                              {!patient.isLocked && (
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => {
                                    const restoreStatus: RegistrationStatus =
                                      staffRole === 'dokter'
                                        ? 'ready_doctor'
                                        : staffRole === 'apoteker'
                                          ? 'ready_pharmacy'
                                          : 'waiting';
                                    void handleSetStatus(patient, restoreStatus);
                                  }}
                                  className="min-h-[42px] px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                >
                                  <RotateCcw className="w-4 h-4" />
                                  <span>Kembalikan</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
            {!loadingList && filteredRegistrations.length > 0 && (
              <div className="px-4 sm:px-6 lg:px-7 py-3.5 border-t border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-xs lg:text-[13px] text-slate-600 tabular-nums">
                  Menampilkan{' '}
                  <span className="font-semibold text-slate-900">
                    {queueStartIndex + 1}–
                    {Math.min(queueStartIndex + QUEUE_PAGE_SIZE, filteredRegistrations.length)}
                  </span>{' '}
                  dari{' '}
                  <span className="font-semibold text-slate-900">
                    {filteredRegistrations.length}
                  </span>{' '}
                  pasien
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeQueuePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Sebelumnya</span>
                  </button>

                  {Array.from({ length: totalQueuePages }, (_, idx) => idx + 1)
                    .filter((pageNum) => {
                      if (totalQueuePages <= 7) return true;
                      return (
                        pageNum === 1 ||
                        pageNum === totalQueuePages ||
                        Math.abs(pageNum - safeQueuePage) <= 1
                      );
                    })
                    .map((pageNum, idx, arr) => {
                      const prevPage = idx > 0 ? arr[idx - 1] : null;
                      const showEllipsis = prevPage !== null && pageNum - prevPage > 1;
                      const isActive = pageNum === safeQueuePage;
                      return (
                        <span key={pageNum} className="inline-flex items-center gap-1.5">
                          {showEllipsis && (
                            <span className="px-1 text-xs text-slate-400 select-none">…</span>
                          )}
                          <button
                            type="button"
                            onClick={() => setCurrentPage(pageNum)}
                            aria-current={isActive ? 'page' : undefined}
                            className={`min-w-[38px] min-h-[38px] px-2.5 rounded-xl text-xs font-mono font-semibold tabular-nums transition-colors ${
                              isActive
                                ? 'bg-teal-700 text-white border border-teal-700'
                                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {pageNum}
                          </button>
                        </span>
                      );
                    })}

                  <button
                    type="button"
                    disabled={safeQueuePage >= totalQueuePages}
                    onClick={() => setCurrentPage((p) => Math.min(totalQueuePages, p + 1))}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <ClinicWorkflowModals
        activeRole={effectiveRole}
        modalTarget={activeModalPatient}
        modalStage={editingStage}
        emrProfile={
          activeModalPatient?.phone ? emrByPhone.get(activeModalPatient.phone) ?? null : null
        }
        onCloseModal={closeWorkflowModal}
        modalBusy={modalBusy || actionBusy}
        modalFeedback={modalFeedback}
        onSaveNurse={handleSaveNurse}
        onSaveDoctor={handleSaveDoctor}
        onSavePharmacy={handleSavePharmacy}
        historyTargetPatient={historyTargetPatient}
        historyEmrProfile={
          historyTargetPatient?.phone ? emrByPhone.get(historyTargetPatient.phone) ?? null : null
        }
        onOpenHistory={(patient) => setHistoryTargetPatient(patient)}
        onCloseHistory={() => setHistoryTargetPatient(null)}
        onOpenStageFromHistory={(patient, stage) => openModalForStage(patient, stage)}
        patientHistoryRows={patientHistoryRows}
        loadingHistory={loadingHistory}
        canEditSelectedDateRow={(id) => {
          const row = registrations.find((r) => r.id === id);
          if (!row || row.isLocked) return false;
          if (staffRole === 'admin') return true;
          if (staffRole === 'suster') {
            return (
              row.status === 'waiting' ||
              row.status === 'in_nurse' ||
              row.status === 'ready_doctor'
            );
          }
          if (staffRole === 'dokter') {
            return (
              row.status === 'ready_doctor' ||
              row.status === 'serving' ||
              row.status === 'ready_pharmacy' ||
              row.status === 'served'
            );
          }
          if (staffRole === 'apoteker') {
            return (
              row.status === 'ready_pharmacy' ||
              row.status === 'in_pharmacy' ||
              row.status === 'served'
            );
          }
          return false;
        }}
        statusLabels={STATUS_LABELS}
        statusClasses={STATUS_CLASSES}
        currentDoctorSip={staffSipNumber}
        clinicProfile={clinicProfile}
        onOpenMedicalLetter={(visit, type) => setLetterModalTarget({ visit, type })}
      />

      <WalkInQueueModal
        isOpen={walkInModalOpen}
        sessionDate={selectedDate}
        initialPatient={walkInInitialPatient}
        existingEmrByPhone={emrByPhone}
        onEmrProfileSaved={upsertCachedEmrProfile}
        actorUid={user.uid}
        actorName={staffDisplayName || formatAdminIdentity(user.email)}
        actorRole={staffRole}
        onClose={() => {
          setWalkInModalOpen(false);
          setWalkInInitialPatient(null);
        }}
        onRegistered={(message) => {
          setWalkInModalOpen(false);
          setWalkInInitialPatient(null);
          setAdminTab('queue');
          setActionMessage(message);
        }}
      />

      <MedicalLetterModal
        open={Boolean(letterModalTarget)}
        initialType={letterModalTarget?.type ?? 'sick'}
        visit={letterModalTarget?.visit ?? null}
        patientProfile={
          letterModalTarget?.visit.phone
            ? emrByPhone.get(letterModalTarget.visit.phone) ?? null
            : null
        }
        clinicProfile={clinicProfile}
        currentDoctorName={staffDisplayName || formatAdminIdentity(user.email)}
        currentDoctorSip={staffSipNumber}
        actorUid={user.uid}
        actorName={staffDisplayName || formatAdminIdentity(user.email)}
        actorRole={staffRole}
        onClose={() => setLetterModalTarget(null)}
      />
    </div>
  );
}
