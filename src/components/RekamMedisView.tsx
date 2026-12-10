import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  AlertTriangle,
  BrainCircuit,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  FileCheck2,
  FileCode2,
  FileText,
  History,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Star,
  TrendingUp,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BLOOD_TYPES,
  calculateAgeYears,
  calculateBmi,
  formatBirthDateId,
  INSURANCE_TYPES,
} from '../constants/emr';
import { useIcd10Search } from '../hooks/useIcd10Search';
import {
  CLINIC_NAME,
  DEFAULT_CLINIC_PROFILE,
  formatDateTimeWib,
  formatQueueNumber,
  formatRupiah,
  formatSessionDateShort,
  isValidPhoneNumber,
  normalizePhoneNumber,
  PANCENG_VILLAGES,
  STAFF_ROLE_LABELS,
  type PancengVillage,
} from '../constants/panceng';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  MAX_ADDRESS_DETAIL_LENGTH,
  MAX_ALLERGIES_LENGTH,
  MAX_BPJS_NUMBER_LENGTH,
  MAX_CHRONIC_CONDITIONS_LENGTH,
  MAX_DOCTOR_DIAGNOSIS_LENGTH,
  MAX_DOCTOR_NAME_LENGTH,
  MAX_ICD10_CODE_LENGTH,
  MAX_ICD10_DISPLAY_EN_LENGTH,
  MAX_ICD10_NAME_LENGTH,
  MAX_NIK_LENGTH,
  MAX_PATIENT_NAME_LENGTH,
  MAX_SECONDARY_DIAGNOSES,
  MAX_SIP_NUMBER_LENGTH,
  MIN_PATIENT_NAME_LENGTH,
  type BloodType,
  type ClinicProfile,
  type InsuranceType,
  type MedicalAuditLog,
  type PatientEmrProfile,
  type PatientGender,
  type PatientRegistration,
  type RegistrationStatus,
  type SecondaryDiagnosisItem,
  type StaffRole,
} from '../types/queue';
import {
  AUDIT_ACTION_CLASSES,
  AUDIT_ACTION_LABELS,
  addAuditLogToBatch,
  mapAuditLogDoc,
  writeAuditLog,
} from '../utils/auditTrail';
import {
  fetchNextRmNumberFromServer,
  fetchSingleEmrProfile,
  mapEmrProfileDoc,
} from '../utils/emrCache';
import {
  buildSatusehatFhirBundle,
  deriveSandboxIhsNumber,
  syncVisitToSatusehatSandbox,
  validateNikForSatusehat,
} from '../utils/satusehatSandbox';
import {
  AiDiagnosisAssistant,
  type AiDiagnosisAnalysisResult,
  type AiDifferentialDiagnosisItem,
} from './AiDiagnosisAssistant';
import { MedicalLetterModal, type MedicalLetterType } from './MedicalLetterModal';

interface RekamMedisViewProps {
  emrCache: Map<string, PatientEmrProfile>;
  onEmrProfileSaved: (profile: PatientEmrProfile) => void;
  staffRole: StaffRole;
  currentStaffName: string;
  currentStaffUid: string;
  currentSipNumber: string;
  clinicProfile?: ClinicProfile;
  statusLabels: Record<RegistrationStatus, string>;
  statusClasses: Record<RegistrationStatus, string>;
  onOpenWalkInForPatient: (patient: PatientEmrProfile | null) => void;
  mapRegistrationDoc: (docSnap: {
    id: string;
    data: () => Record<string, any>;
  }) => PatientRegistration;
}

type EmrFilter = 'all' | 'allergies' | 'chronic' | 'bpjs';
type DossierSubTab = 'soap' | 'icd10' | 'satusehat' | 'audit';

function formatShortWibDateTime(date: Date | null, sessionDate: string): string {
  if (!date) return formatSessionDateShort(sessionDate);
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const EMR_PAGE_SIZE = 20;
const SOAP_PAGE_SIZE = 3;
const ICD10_PAGE_SIZE = 10;
const SATUSEHAT_PAGE_SIZE = 10;

export function RekamMedisView({
  emrCache,
  onEmrProfileSaved,
  staffRole,
  currentStaffName,
  currentStaffUid,
  currentSipNumber,
  clinicProfile = DEFAULT_CLINIC_PROFILE,
  statusLabels,
  statusClasses,
  onOpenWalkInForPatient,
  mapRegistrationDoc,
}: RekamMedisViewProps) {
  const canEditEmr =
    staffRole === 'admin' || staffRole === 'suster' || staffRole === 'dokter';
  const canEditDiagnosis = staffRole === 'admin' || staffRole === 'dokter';
  const canSyncSatusehat =
    staffRole === 'admin' || staffRole === 'dokter' || staffRole === 'suster';

  const [searchQuery, setSearchQuery] = useState('');
  const [activeSearchTerm, setActiveSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState<EmrFilter>('all');
  const [directoryPage, setDirectoryPage] = useState(1);
  const [directoryProfiles, setDirectoryProfiles] = useState<PatientEmrProfile[]>([]);
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [emrStats, setEmrStats] = useState({
    total: 0,
    withAllergy: 0,
    withChronic: 0,
    withBpjs: 0,
  });
  const pageCacheRef = useRef<
    Map<
      string,
      {
        items: PatientEmrProfile[];
        lastDoc: QueryDocumentSnapshot | null;
        hasMore: boolean;
      }
    >
  >(new Map());
  const [selectedPhone, setSelectedPhone] = useState<string>('');
  const [dossierTab, setDossierTab] = useState<DossierSubTab>('icd10');

  const [visits, setVisits] = useState<PatientRegistration[]>([]);
  const [loadingVisits, setLoadingVisits] = useState(false);
  const [auditLogs, setAuditLogs] = useState<MedicalAuditLog[]>([]);
  const [loadingAuditLogs, setLoadingAuditLogs] = useState(false);
  const [lockingVisitId, setLockingVisitId] = useState<string | null>(null);
  const [letterModalTarget, setLetterModalTarget] = useState<{
    visit: PatientRegistration;
    type: MedicalLetterType;
  } | null>(null);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isCreatingNewRm, setIsCreatingNewRm] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [shouldFocusNik, setShouldFocusNik] = useState(false);
  const nikInputRef = useRef<HTMLInputElement | null>(null);

  const [profileFeedback, setProfileFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // SATUSEHAT Sandbox feedback & state
  const [syncingVisitId, setSyncingVisitId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [satusehatFeedback, setSatusehatFeedback] = useState<{
    type: 'success' | 'error' | 'nik_missing';
    text: string;
  } | null>(null);
  const [expandedFhirVisitId, setExpandedFhirVisitId] = useState<string | null>(
    null
  );
  const [expandedSoapIds, setExpandedSoapIds] = useState<
    Record<string, boolean>
  >({});
  const [soapPage, setSoapPage] = useState(1);
  const [icd10Page, setIcd10Page] = useState(1);
  const [satusehatPage, setSatusehatPage] = useState(1);

  // Quick ICD-10 diagnosis add/edit inside RME
  const [quickIcdSearch, setQuickIcdSearch] = useState('');
  const [quickIcdCategory, setQuickIcdCategory] = useState('Semua');
  const [showQuickIcdResults, setShowQuickIcdResults] = useState(false);
  const [showAddDiagPanel, setShowAddDiagPanel] = useState(false);
  const [targetVisitIdForDiag, setTargetVisitIdForDiag] = useState('');
  const [diagPickMode, setDiagPickMode] = useState<'primary' | 'secondary'>('primary');
  const [diagIcdCode, setDiagIcdCode] = useState('');
  const [diagIcdName, setDiagIcdName] = useState('');
  const [diagIcdDisplayEn, setDiagIcdDisplayEn] = useState('');
  const [diagSecondaryList, setDiagSecondaryList] = useState<SecondaryDiagnosisItem[]>([]);
  const [diagClinicalNote, setDiagClinicalNote] = useState('');
  const [savingDiag, setSavingDiag] = useState(false);

  // AI Clinical Diagnosis Assistant state
  const [aiAssistantOpen, setAiAssistantOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<AiDiagnosisAnalysisResult | null>(null);
  const [aiAnalyzedVisitsCount, setAiAnalyzedVisitsCount] = useState(0);
  const [aiGeneratedAtIso, setAiGeneratedAtIso] = useState<string | null>(null);

  // Form states for Edit / Create Master RM
  const [formPhone, setFormPhone] = useState('');
  const [formName, setFormName] = useState('');
  const [formGender, setFormGender] = useState<PatientGender>('Laki-laki');
  const [formVillage, setFormVillage] = useState<PancengVillage>('Prupuh');
  const [formNik, setFormNik] = useState('');
  const [formBirthDate, setFormBirthDate] = useState('');
  const [formBloodType, setFormBloodType] = useState<BloodType>('-');
  const [formAddressDetail, setFormAddressDetail] = useState('');
  const [formAllergies, setFormAllergies] = useState('');
  const [formChronic, setFormChronic] = useState('');
  const [formInsurance, setFormInsurance] = useState<InsuranceType>('Umum');
  const [formBpjs, setFormBpjs] = useState('');

  useEffect(() => {
    if (shouldFocusNik && (isEditingProfile || isCreatingNewRm)) {
      const timer = window.setTimeout(() => {
        nikInputRef.current?.focus();
        nikInputRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
        setShouldFocusNik(false);
      }, 80);
      return () => window.clearTimeout(timer);
    }
  }, [shouldFocusNik, isEditingProfile, isCreatingNewRm]);

  const loadEmrStats = useCallback(async () => {
    try {
      const colRef = collection(db, 'patientEmrProfiles');
      const [totalSnap, allergySnap, chronicSnap, bpjsSnap] = await Promise.all([
        getCountFromServer(colRef),
        getCountFromServer(query(colRef, where('allergies', '!=', ''))),
        getCountFromServer(query(colRef, where('chronicConditions', '!=', ''))),
        getCountFromServer(query(colRef, where('insuranceType', '==', 'BPJS Kesehatan'))),
      ]);
      setEmrStats({
        total: totalSnap.data().count,
        withAllergy: allergySnap.data().count,
        withChronic: chronicSnap.data().count,
        withBpjs: bpjsSnap.data().count,
      });
    } catch (error) {
      console.warn('Gagal memuat ringkasan RME:', error);
    }
  }, []);

  const loadDirectoryPage = useCallback(
    async (targetPage: number, targetFilter: EmrFilter, bypassCache = false) => {
      const cacheKey = `${targetFilter}:${targetPage}`;
      const cached = !bypassCache ? pageCacheRef.current.get(cacheKey) : undefined;
      if (cached) {
        setDirectoryProfiles(cached.items);
        setHasNextPage(cached.hasMore);
        setDirectoryPage(targetPage);
        setLoadingDirectory(false);
        return;
      }

      const prevCursor =
        targetPage > 1
          ? pageCacheRef.current.get(`${targetFilter}:${targetPage - 1}`)?.lastDoc ?? null
          : null;

      setLoadingDirectory(true);
      try {
        const colRef = collection(db, 'patientEmrProfiles');
        const constraints = [];
        if (targetFilter === 'bpjs') {
          constraints.push(where('insuranceType', '==', 'BPJS Kesehatan'));
        } else if (targetFilter === 'allergies') {
          constraints.push(where('allergies', '!=', ''), orderBy('allergies', 'asc'));
        } else if (targetFilter === 'chronic') {
          constraints.push(
            where('chronicConditions', '!=', ''),
            orderBy('chronicConditions', 'asc')
          );
        } else {
          constraints.push(orderBy('rmNumber', 'asc'));
        }

        if (prevCursor) {
          constraints.push(startAfter(prevCursor));
        }
        constraints.push(limit(EMR_PAGE_SIZE + 1));

        const snap = await getDocs(query(colRef, ...constraints));
        const hasMore = snap.docs.length > EMR_PAGE_SIZE;
        const pageDocs = hasMore ? snap.docs.slice(0, EMR_PAGE_SIZE) : snap.docs;
        const items = pageDocs.map((d) => mapEmrProfileDoc(d));
        items.forEach((profile) => onEmrProfileSaved(profile));

        const lastDoc = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;
        pageCacheRef.current.set(cacheKey, { items, lastDoc, hasMore });

        setDirectoryProfiles(items);
        setHasNextPage(hasMore);
        setDirectoryPage(targetPage);
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'patientEmrProfiles');
      } finally {
        setLoadingDirectory(false);
      }
    },
    [onEmrProfileSaved]
  );

  useEffect(() => {
    void loadEmrStats();
  }, [loadEmrStats]);

  useEffect(() => {
    if (activeSearchTerm) return;
    void loadDirectoryPage(1, filterMode);
  }, [filterMode, activeSearchTerm, loadDirectoryPage]);

  const handleSearchSubmit = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    const raw = searchQuery.trim();
    if (!raw) {
      setActiveSearchTerm('');
      await loadDirectoryPage(1, filterMode, true);
      return;
    }

    setActiveSearchTerm(raw);
    setLoadingDirectory(true);
    try {
      const colRef = collection(db, 'patientEmrProfiles');
      const resultMap = new Map<string, PatientEmrProfile>();
      const normalizedDigits = normalizePhoneNumber(raw);
      const qLower = raw.toLowerCase();

      // 1. Direct phone lookup (1 read)
      if (isValidPhoneNumber(normalizedDigits)) {
        const direct = await fetchSingleEmrProfile(normalizedDigits);
        if (direct) resultMap.set(direct.phone, direct);
      }

      // 2. RM Number prefix query
      const rmMatch = raw.toUpperCase().match(/^(?:RM-?)?(\d{1,6})$/);
      if (raw.toUpperCase().startsWith('RM') || rmMatch) {
        const rmPrefix = raw.toUpperCase().startsWith('RM-')
          ? raw.toUpperCase()
          : rmMatch
            ? `RM-${rmMatch[1].padStart(4, '0')}`
            : raw.toUpperCase();
        const rmSnap = await getDocs(
          query(
            colRef,
            where('rmNumber', '>=', rmPrefix),
            where('rmNumber', '<=', `${rmPrefix}\uf8ff`),
            limit(EMR_PAGE_SIZE)
          )
        );
        rmSnap.docs.forEach((d) => {
          const item = mapEmrProfileDoc(d);
          resultMap.set(item.phone, item);
        });
      }

      // 3. NIK prefix query if numeric >= 6 digits
      if (/^\d{6,16}$/.test(raw) && !raw.startsWith('08')) {
        const nikSnap = await getDocs(
          query(
            colRef,
            where('nik', '>=', raw),
            where('nik', '<=', `${raw}\uf8ff`),
            limit(EMR_PAGE_SIZE)
          )
        );
        nikSnap.docs.forEach((d) => {
          const item = mapEmrProfileDoc(d);
          resultMap.set(item.phone, item);
        });
      }

      // 4. Village exact match if matches any Panceng village
      const matchedVillage = PANCENG_VILLAGES.find((v) =>
        v.toLowerCase().includes(qLower)
      );
      if (matchedVillage) {
        const vSnap = await getDocs(
          query(colRef, where('village', '==', matchedVillage), limit(EMR_PAGE_SIZE))
        );
        vSnap.docs.forEach((d) => {
          const item = mapEmrProfileDoc(d);
          resultMap.set(item.phone, item);
        });
      }

      // 5. Patient name prefix query (Title Case & raw)
      if (resultMap.size === 0) {
        const titlePrefix = raw
          .split(/\s+/)
          .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
          .join(' ');
        const namePrefixes = Array.from(new Set([titlePrefix, raw]));
        for (const prefix of namePrefixes) {
          const nameSnap = await getDocs(
            query(
              colRef,
              where('patientName', '>=', prefix),
              where('patientName', '<=', `${prefix}\uf8ff`),
              limit(EMR_PAGE_SIZE)
            )
          );
          nameSnap.docs.forEach((d) => {
            const item = mapEmrProfileDoc(d);
            resultMap.set(item.phone, item);
          });
        }
      }

      // 6. Bounded fallback (max 50 docs) for substring matches (e.g. middle/last name, allergy text)
      if (resultMap.size === 0) {
        const fallbackSnap = await getDocs(
          query(colRef, orderBy('updatedAt', 'desc'), limit(50))
        );
        fallbackSnap.docs.forEach((d) => {
          const item = mapEmrProfileDoc(d);
          if (
            item.rmNumber.toLowerCase().includes(qLower) ||
            item.patientName.toLowerCase().includes(qLower) ||
            item.phone.toLowerCase().includes(qLower) ||
            item.village.toLowerCase().includes(qLower) ||
            (item.nik || '').toLowerCase().includes(qLower) ||
            (item.allergies || '').toLowerCase().includes(qLower) ||
            (item.chronicConditions || '').toLowerCase().includes(qLower)
          ) {
            resultMap.set(item.phone, item);
          }
        });
      }

      const foundList = Array.from(resultMap.values()).filter((p) => {
        if (filterMode === 'allergies') return Boolean(p.allergies?.trim());
        if (filterMode === 'chronic') return Boolean(p.chronicConditions?.trim());
        if (filterMode === 'bpjs') return p.insuranceType === 'BPJS Kesehatan';
        return true;
      });
      foundList.forEach((p) => onEmrProfileSaved(p));
      setDirectoryProfiles(foundList);
      setHasNextPage(false);
      setDirectoryPage(1);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'patientEmrProfiles');
    } finally {
      setLoadingDirectory(false);
    }
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setActiveSearchTerm('');
    pageCacheRef.current.clear();
    void loadDirectoryPage(1, filterMode, true);
  };

  // Select first patient automatically when list loads
  useEffect(() => {
    if (!selectedPhone && directoryProfiles.length > 0 && !isCreatingNewRm) {
      setSelectedPhone(directoryProfiles[0].phone);
    }
  }, [directoryProfiles, selectedPhone, isCreatingNewRm]);

  const selectedPatient = useMemo(
    () =>
      directoryProfiles.find((p) => p.phone === selectedPhone) ??
      (selectedPhone ? emrCache.get(selectedPhone) ?? null : null),
    [directoryProfiles, emrCache, selectedPhone]
  );

  const loadPatientAuditLogs = async (phone: string) => {
    setLoadingAuditLogs(true);
    try {
      const aq = query(
        collection(db, 'medicalAuditLogs'),
        where('patientPhone', '==', phone),
        limit(100)
      );
      const snap = await getDocs(aq);
      const logs = snap.docs.map((d) => mapAuditLogDoc(d));
      logs.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      setAuditLogs(logs);
    } catch (error) {
      console.warn('Gagal memuat jejak audit:', error);
    } finally {
      setLoadingAuditLogs(false);
    }
  };

  // Load chronological SOAP visits & audit logs whenever selected patient changes
  useEffect(() => {
    setSatusehatFeedback(null);
    setShowAddDiagPanel(false);
    setShowQuickIcdResults(false);
    setQuickIcdSearch('');
    setQuickIcdCategory('Semua');
    setDiagPickMode('primary');
    setDiagIcdCode('');
    setDiagIcdName('');
    setDiagIcdDisplayEn('');
    setDiagSecondaryList([]);
    setDiagClinicalNote('');
    setExpandedFhirVisitId(null);
    setSoapPage(1);
    setIcd10Page(1);
    setSatusehatPage(1);
    setAiAssistantOpen(false);
    setAiLoading(false);
    setAiError(null);
    setAiAnalysis(null);
    setAiAnalyzedVisitsCount(0);
    setAiGeneratedAtIso(null);

    if (!selectedPatient) {
      setVisits([]);
      setAuditLogs([]);
      return;
    }

    let cancelled = false;
    const loadVisits = async () => {
      setLoadingVisits(true);
      try {
        const q = query(
          collection(db, 'registrations'),
          where('phone', '==', selectedPatient.phone),
          limit(50)
        );
        const snap = await getDocs(q);
        if (cancelled) return;
        const rows = snap.docs.map((d) => mapRegistrationDoc(d));
        rows.sort((a, b) => {
          const dateCmp = b.sessionDate.localeCompare(a.sessionDate);
          if (dateCmp !== 0) return dateCmp;
          const timeA = a.createdAt?.getTime() ?? 0;
          const timeB = b.createdAt?.getTime() ?? 0;
          if (timeB !== timeA) return timeB - timeA;
          return b.queueNumber - a.queueNumber;
        });
        setVisits(rows);
        setExpandedSoapIds(rows.length > 0 ? { [rows[0].id]: true } : {});
        const firstEditable = rows.find((r) => !r.isLocked) ?? rows[0];
        if (firstEditable) {
          setTargetVisitIdForDiag(firstEditable.id);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'registrations');
      } finally {
        if (!cancelled) setLoadingVisits(false);
      }
    };

    void loadVisits();
    void loadPatientAuditLogs(selectedPatient.phone);
    return () => {
      cancelled = true;
    };
  }, [selectedPatient, mapRegistrationDoc]);

  const {
    items: quickIcdMatches,
    totalMatches: quickIcdTotalMatches,
    totalCatalogCount: icdCatalogTotalCount,
    categories: icdCatalogCategories,
    searching: quickIcdSearching,
    isServerBacked: quickIcdServerBacked,
    favoriteCodeSet,
    toggleFavorite,
    quickPickItems,
  } = useIcd10Search({
    query: quickIcdSearch,
    category: quickIcdCategory,
    limit: 30,
    enabled: dossierTab === 'icd10' && (showQuickIcdResults || showAddDiagPanel),
  });

  const handlePickQuickIcdEntry = (entry: {
    code: string;
    name: string;
    displayEn?: string;
  }) => {
    const cleanCode = entry.code.trim().toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH);
    const cleanName = entry.name.trim().slice(0, MAX_ICD10_NAME_LENGTH);
    const cleanEn = (entry.displayEn || '').trim().slice(0, MAX_ICD10_DISPLAY_EN_LENGTH);

    if (diagPickMode === 'secondary') {
      if (cleanCode && cleanCode !== diagIcdCode.trim().toUpperCase()) {
        setDiagSecondaryList((prev) => {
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
      setShowQuickIcdResults(false);
      setShowAddDiagPanel(true);
      return;
    }

    setDiagIcdCode(cleanCode);
    setDiagIcdName(cleanName);
    setDiagIcdDisplayEn(cleanEn);
    setDiagClinicalNote(cleanName);
    setShowQuickIcdResults(false);
    setShowAddDiagPanel(true);
  };

  const startEditPatient = (
    patient: PatientEmrProfile,
    focusNikAfterOpen = false
  ) => {
    setIsCreatingNewRm(false);
    setIsEditingProfile(true);
    setProfileFeedback(null);
    setShouldFocusNik(focusNikAfterOpen);
    setFormPhone(patient.phone);
    setFormName(patient.patientName);
    setFormGender(patient.gender);
    setFormVillage(patient.village);
    setFormNik(patient.nik || '');
    setFormBirthDate(patient.birthDate || '');
    setFormBloodType(patient.bloodType || '-');
    setFormAddressDetail(patient.addressDetail || '');
    setFormAllergies(patient.allergies || '');
    setFormChronic(patient.chronicConditions || '');
    setFormInsurance(patient.insuranceType || 'Umum');
    setFormBpjs(patient.bpjsNumber || '');
  };

  const startCreateNewRm = () => {
    setIsCreatingNewRm(true);
    setIsEditingProfile(false);
    setProfileFeedback(null);
    setShouldFocusNik(false);
    setFormPhone('');
    setFormName('');
    setFormGender('Laki-laki');
    setFormVillage('Prupuh');
    setFormNik('');
    setFormBirthDate('');
    setFormBloodType('-');
    setFormAddressDetail('');
    setFormAllergies('');
    setFormChronic('');
    setFormInsurance('Umum');
    setFormBpjs('');
  };

  const handleSaveMasterRm = async (e: FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);

    const normalizedPhone = normalizePhoneNumber(formPhone);
    if (!isValidPhoneNumber(normalizedPhone)) {
      setProfileFeedback({
        type: 'error',
        text: 'Nomor HP/WA tidak valid (9–15 angka).',
      });
      return;
    }

    const cleanName = formName.trim().slice(0, MAX_PATIENT_NAME_LENGTH);
    if (cleanName.length < MIN_PATIENT_NAME_LENGTH) {
      setProfileFeedback({
        type: 'error',
        text: 'Nama pasien minimal 2 huruf.',
      });
      return;
    }

    const cleanNik = formNik.replace(/\D/g, '').slice(0, MAX_NIK_LENGTH);
    if (cleanNik.length > 0 && cleanNik.length !== 16) {
      setProfileFeedback({
        type: 'error',
        text: 'NIK harus 16 digit angka (atau kosongkan jika belum ada).',
      });
      return;
    }

    setSavingProfile(true);
    try {
      if (isCreatingNewRm) {
        const existingSnap = await getDoc(
          doc(db, 'patientEmrProfiles', normalizedPhone)
        );
        if (existingSnap.exists()) {
          setProfileFeedback({
            type: 'error',
            text: 'Nomor HP ini sudah memiliki Nomor Rekam Medis. Silakan cari nomor HP tersebut di daftar pasien.',
          });
          setSavingProfile(false);
          return;
        }
      }

      const knownRms = directoryProfiles.map((p) => p.rmNumber);
      const rmNumber = isCreatingNewRm
        ? await fetchNextRmNumberFromServer(knownRms)
        : selectedPatient?.rmNumber ||
          (await fetchNextRmNumberFromServer(knownRms));

      const batch = writeBatch(db);
      const emrRef = doc(db, 'patientEmrProfiles', normalizedPhone);
      const emrPayload = {
        phone: normalizedPhone,
        rmNumber,
        patientName: cleanName,
        gender: formGender,
        village: formVillage,
        nik: cleanNik,
        birthDate: formBirthDate.trim().slice(0, 10),
        bloodType: formBloodType,
        addressDetail: formAddressDetail
          .trim()
          .slice(0, MAX_ADDRESS_DETAIL_LENGTH),
        allergies: formAllergies.trim().slice(0, MAX_ALLERGIES_LENGTH),
        chronicConditions: formChronic
          .trim()
          .slice(0, MAX_CHRONIC_CONDITIONS_LENGTH),
        insuranceType: formInsurance,
        bpjsNumber: formBpjs.trim().slice(0, MAX_BPJS_NUMBER_LENGTH),
        updatedAt: serverTimestamp(),
      };

      if (isCreatingNewRm) {
        batch.set(emrRef, {
          ...emrPayload,
          createdAt: serverTimestamp(),
        });
      } else {
        batch.update(emrRef, emrPayload);
      }

      if (currentStaffUid) {
        addAuditLogToBatch(batch, {
          registrationId: normalizedPhone,
          patientPhone: normalizedPhone,
          patientName: cleanName,
          rmNumber,
          action: 'emr_profile_update',
          actorUid: currentStaffUid,
          actorName: currentStaffName || clinicProfile.clinicName || CLINIC_NAME,
          actorRole: staffRole,
          summary: isCreatingNewRm
            ? `Registrasi Master RM baru (${rmNumber})`
            : `Pembaruan biodata/NIK/alergi Master RM (${rmNumber})`,
          changedFields: ['patientName', 'nik', 'allergies', 'chronicConditions', 'insuranceType'],
        });
      }

      await batch.commit();
      const savedProfile: PatientEmrProfile = {
        phone: normalizedPhone,
        rmNumber,
        patientName: cleanName,
        gender: formGender,
        village: formVillage,
        nik: cleanNik,
        birthDate: formBirthDate.trim().slice(0, 10),
        bloodType: formBloodType,
        addressDetail: formAddressDetail
          .trim()
          .slice(0, MAX_ADDRESS_DETAIL_LENGTH),
        allergies: formAllergies.trim().slice(0, MAX_ALLERGIES_LENGTH),
        chronicConditions: formChronic
          .trim()
          .slice(0, MAX_CHRONIC_CONDITIONS_LENGTH),
        insuranceType: formInsurance,
        bpjsNumber: formBpjs.trim().slice(0, MAX_BPJS_NUMBER_LENGTH),
        satusehatIhsNumber: selectedPatient?.satusehatIhsNumber || '',
        createdAt: isCreatingNewRm
          ? new Date()
          : selectedPatient?.createdAt ?? new Date(),
        updatedAt: new Date(),
      };
      onEmrProfileSaved(savedProfile);
      pageCacheRef.current.clear();
      setDirectoryProfiles((prev) => {
        const exists = prev.some((p) => p.phone === normalizedPhone);
        if (exists) {
          return prev.map((p) =>
            p.phone === normalizedPhone ? savedProfile : p
          );
        }
        return [savedProfile, ...prev].slice(0, EMR_PAGE_SIZE);
      });
      void loadEmrStats();
      void loadPatientAuditLogs(normalizedPhone);
      setSelectedPhone(normalizedPhone);
      setIsCreatingNewRm(false);
      setIsEditingProfile(false);
      setSatusehatFeedback(null);
      setProfileFeedback({
        type: 'success',
        text: `Data Rekam Medis ${rmNumber} (${cleanName}) berhasil disimpan.${
          cleanNik.length === 16 ? ' NIK 16 digit siap untuk sinkronisasi SATUSEHAT.' : ''
        }`,
      });
    } catch (error) {
      try {
        handleFirestoreError(
          error,
          OperationType.WRITE,
          `patientEmrProfiles/${normalizedPhone}`
        );
      } catch {
        // Structured error logged above for diagnostics
      }
      setProfileFeedback({
        type: 'error',
        text: 'Gagal menyimpan data Rekam Medis. Pastikan Anda memiliki akses Dokter/Suster/Admin dan data sudah valid.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  // SATUSEHAT Sandbox single visit sync with strict NIK KTP check
  const handleSyncVisitSatusehat = async (visit: PatientRegistration) => {
    if (!selectedPatient) return;
    if (!canSyncSatusehat) {
      setSatusehatFeedback({
        type: 'error',
        text: 'Hanya Dokter, Suster, atau Admin yang dapat melakukan sinkronisasi SATUSEHAT.',
      });
      return;
    }

    const nikCheck = validateNikForSatusehat(selectedPatient.nik);
    if (!nikCheck.valid) {
      setSatusehatFeedback({
        type: 'nik_missing',
        text:
          nikCheck.message ||
          'NIK KTP pasien belum lengkap. Lengkapi dulu data pasien NIK sebelum sync ke SATUSEHAT.',
      });
      return;
    }

    setSyncingVisitId(visit.id);
    setSatusehatFeedback(null);
    try {
      const result = await syncVisitToSatusehatSandbox(
        selectedPatient,
        visit,
        clinicProfile.clinicName
      );
      const regRef = doc(db, 'registrations', visit.id);
      await updateDoc(regRef, {
        satusehatStatus: 'synced',
        satusehatMode: 'sandbox',
        satusehatEncounterId: result.encounterId,
        satusehatConditionId: result.conditionId,
        satusehatIhsNumber: result.ihsNumber,
        satusehatSyncedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const nowDate = new Date();
      setVisits((prev) =>
        prev.map((row) =>
          row.id === visit.id
            ? {
                ...row,
                satusehatStatus: 'synced',
                satusehatMode: 'sandbox',
                satusehatEncounterId: result.encounterId,
                satusehatConditionId: result.conditionId,
                satusehatIhsNumber: result.ihsNumber,
                satusehatSyncedAt: nowDate,
              }
            : row
        )
      );

      if (!selectedPatient.satusehatIhsNumber?.trim()) {
        try {
          const emrRef = doc(db, 'patientEmrProfiles', selectedPatient.phone);
          await updateDoc(emrRef, {
            satusehatIhsNumber: result.ihsNumber,
            updatedAt: serverTimestamp(),
          });
          const updatedProfile: PatientEmrProfile = {
            ...selectedPatient,
            satusehatIhsNumber: result.ihsNumber,
            updatedAt: new Date(),
          };
          onEmrProfileSaved(updatedProfile);
          setDirectoryProfiles((prev) =>
            prev.map((p) => (p.phone === updatedProfile.phone ? updatedProfile : p))
          );
        } catch (emrError) {
          try {
            handleFirestoreError(
              emrError,
              OperationType.UPDATE,
              `patientEmrProfiles/${selectedPatient.phone}`
            );
          } catch {
            // Logged separately from registration update
          }
        }
      }

      if (currentStaffUid) {
        await writeAuditLog({
          registrationId: visit.id,
          patientPhone: selectedPatient.phone,
          patientName: selectedPatient.patientName,
          rmNumber: selectedPatient.rmNumber,
          action: 'satusehat_sync',
          actorUid: currentStaffUid,
          actorName: (
            currentStaffName.trim() ||
            clinicProfile.clinicName?.trim() ||
            CLINIC_NAME
          ).slice(0, MAX_DOCTOR_NAME_LENGTH),
          actorRole: staffRole,
          summary: `Sync SATUSEHAT Sandbox berhasil (IHS: ${result.ihsNumber}, Encounter: ${result.encounterId})`,
          changedFields: ['satusehatStatus', 'satusehatEncounterId', 'satusehatIhsNumber'],
        });
        void loadPatientAuditLogs(selectedPatient.phone);
      }

      setSatusehatFeedback({
        type: 'success',
        text: `Berhasil sync ke SATUSEHAT Sandbox (IHS: ${result.ihsNumber} · Encounter: ${result.encounterId}).`,
      });
    } catch (error) {
      try {
        handleFirestoreError(
          error,
          OperationType.UPDATE,
          `registrations/${visit.id}`
        );
      } catch {
        // Logged
      }
      setSatusehatFeedback({
        type: 'error',
        text:
          error instanceof Error
            ? error.message
            : 'Gagal melakukan sinkronisasi ke SATUSEHAT Sandbox.',
      });
    } finally {
      setSyncingVisitId(null);
    }
  };

  // Sync all pending visits for selected patient (checks NIK first!)
  const handleSyncAllPendingSatusehat = async () => {
    if (!selectedPatient) return;
    const nikCheck = validateNikForSatusehat(selectedPatient.nik);
    if (!nikCheck.valid) {
      setSatusehatFeedback({
        type: 'nik_missing',
        text:
          nikCheck.message ||
          'NIK KTP pasien belum lengkap. Lengkapi dulu data pasien NIK sebelum sync ke SATUSEHAT.',
      });
      return;
    }

    const pending = visits.filter((v) => v.satusehatStatus !== 'synced');
    if (pending.length === 0) {
      setSatusehatFeedback({
        type: 'success',
        text: 'Semua kunjungan pasien ini sudah tersinkron ke SATUSEHAT Sandbox.',
      });
      return;
    }

    setSyncingAll(true);
    setSatusehatFeedback(null);
    try {
      let syncedCount = 0;
      let resolvedIhs = selectedPatient.satusehatIhsNumber?.trim() || '';

      for (const v of pending) {
        const res = await syncVisitToSatusehatSandbox(
          selectedPatient,
          v,
          clinicProfile.clinicName
        );
        resolvedIhs = res.ihsNumber;
        await updateDoc(doc(db, 'registrations', v.id), {
          satusehatStatus: 'synced',
          satusehatMode: 'sandbox',
          satusehatEncounterId: res.encounterId,
          satusehatConditionId: res.conditionId,
          satusehatIhsNumber: res.ihsNumber,
          satusehatSyncedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const nowDate = new Date();
        setVisits((prev) =>
          prev.map((row) =>
            row.id === v.id
              ? {
                  ...row,
                  satusehatStatus: 'synced',
                  satusehatMode: 'sandbox',
                  satusehatEncounterId: res.encounterId,
                  satusehatConditionId: res.conditionId,
                  satusehatIhsNumber: res.ihsNumber,
                  satusehatSyncedAt: nowDate,
                }
              : row
          )
        );
        syncedCount += 1;
      }

      if (resolvedIhs && !selectedPatient.satusehatIhsNumber?.trim()) {
        try {
          await updateDoc(doc(db, 'patientEmrProfiles', selectedPatient.phone), {
            satusehatIhsNumber: resolvedIhs,
            updatedAt: serverTimestamp(),
          });
          const updatedProfile: PatientEmrProfile = {
            ...selectedPatient,
            satusehatIhsNumber: resolvedIhs,
            updatedAt: new Date(),
          };
          onEmrProfileSaved(updatedProfile);
          setDirectoryProfiles((prev) =>
            prev.map((p) => (p.phone === updatedProfile.phone ? updatedProfile : p))
          );
        } catch (emrError) {
          try {
            handleFirestoreError(
              emrError,
              OperationType.UPDATE,
              `patientEmrProfiles/${selectedPatient.phone}`
            );
          } catch {
            // Logged separately
          }
        }
      }

      if (currentStaffUid) {
        await writeAuditLog({
          registrationId: pending[0].id,
          patientPhone: selectedPatient.phone,
          patientName: selectedPatient.patientName,
          rmNumber: selectedPatient.rmNumber,
          action: 'satusehat_sync',
          actorUid: currentStaffUid,
          actorName: (
            currentStaffName.trim() ||
            clinicProfile.clinicName?.trim() ||
            CLINIC_NAME
          ).slice(0, MAX_DOCTOR_NAME_LENGTH),
          actorRole: staffRole,
          summary: `Sync massal SATUSEHAT Sandbox (${syncedCount} kunjungan · IHS: ${resolvedIhs})`,
          changedFields: ['satusehatStatus', 'satusehatEncounterId', 'satusehatIhsNumber'],
        });
        void loadPatientAuditLogs(selectedPatient.phone);
      }

      setSatusehatFeedback({
        type: 'success',
        text: `${syncedCount} kunjungan berhasil disinkronkan ke SATUSEHAT Sandbox (IHS Pasien: ${resolvedIhs}).`,
      });
    } catch (error) {
      setSatusehatFeedback({
        type: 'error',
        text:
          error instanceof Error
            ? error.message
            : 'Sebagian data gagal disinkronkan ke SATUSEHAT Sandbox.',
      });
    } finally {
      setSyncingAll(false);
    }
  };

  // Permanently lock a visit's medical record (immutable in Firestore except SATUSEHAT metadata)
  const handleLockVisit = async (visit: PatientRegistration) => {
    if (!selectedPatient || !canEditEmr || visit.isLocked) return;
    if (!currentStaffUid) {
      setSatusehatFeedback({
        type: 'error',
        text: 'Sesi petugas belum siap. Silakan muat ulang halaman lalu coba lagi.',
      });
      return;
    }

    setLockingVisitId(visit.id);
    setSatusehatFeedback(null);
    const resolvedActorName = (
      currentStaffName.trim() ||
      clinicProfile.clinicName?.trim() ||
      CLINIC_NAME
    ).slice(0, MAX_DOCTOR_NAME_LENGTH);

    try {
      await updateDoc(doc(db, 'registrations', visit.id), {
        isLocked: true,
        lockedAt: serverTimestamp(),
        lockedByUid: currentStaffUid,
        lockedByName: resolvedActorName,
        updatedAt: serverTimestamp(),
      });

      const nowDate = new Date();
      setVisits((prev) => {
        const next = prev.map((row) =>
          row.id === visit.id
            ? {
                ...row,
                isLocked: true,
                lockedAt: nowDate,
                lockedByUid: currentStaffUid,
                lockedByName: resolvedActorName,
              }
            : row
        );
        if (targetVisitIdForDiag === visit.id) {
          const nextEditable = next.find((r) => !r.isLocked);
          if (nextEditable) {
            setTargetVisitIdForDiag(nextEditable.id);
          }
        }
        return next;
      });

      await writeAuditLog({
        registrationId: visit.id,
        patientPhone: selectedPatient.phone,
        patientName: selectedPatient.patientName,
        rmNumber: selectedPatient.rmNumber,
        action: 'lock_record',
        actorUid: currentStaffUid,
        actorName: resolvedActorName,
        actorRole: staffRole,
        summary: `Mengunci permanen RM kunjungan ${formatSessionDateShort(visit.sessionDate)} (Antrian No. ${formatQueueNumber(visit.queueNumber)})`,
        changedFields: ['isLocked', 'lockedAt', 'lockedByUid', 'lockedByName'],
      });
      void loadPatientAuditLogs(selectedPatient.phone);

      setSatusehatFeedback({
        type: 'success',
        text: `Rekam medis kunjungan ${formatSessionDateShort(visit.sessionDate)} berhasil dikunci permanen oleh ${resolvedActorName}.`,
      });
    } catch (error) {
      let alreadyLockedBy: string | null = null;
      try {
        const latestSnap = await getDoc(doc(db, 'registrations', visit.id));
        if (latestSnap.exists()) {
          const latest = mapRegistrationDoc(latestSnap);
          if (latest.isLocked) {
            alreadyLockedBy = latest.lockedByName || 'Petugas';
            setVisits((prev) =>
              prev.map((row) => (row.id === visit.id ? latest : row))
            );
          }
        }
      } catch {
        // Ignore follow-up diagnostic read error
      }

      if (alreadyLockedBy) {
        setSatusehatFeedback({
          type: 'success',
          text: `Rekam medis kunjungan ${formatSessionDateShort(visit.sessionDate)} sudah dikunci permanen sebelumnya oleh ${alreadyLockedBy}.`,
        });
      } else {
        try {
          handleFirestoreError(error, OperationType.UPDATE, `registrations/${visit.id}`);
        } catch {
          // Logged
        }
        setSatusehatFeedback({
          type: 'error',
          text: 'Gagal mengunci permanen rekam medis. Pastikan peran Anda memiliki akses.',
        });
      }
    } finally {
      setLockingVisitId(null);
    }
  };

  // Quick Save Diagnosis ICD-10 onto selected visit inside RME
  const handleSaveQuickDiagnosis = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEditDiagnosis) return;
    if (!currentStaffUid) {
      setSatusehatFeedback({
        type: 'error',
        text: 'Sesi petugas belum siap. Silakan muat ulang halaman lalu coba lagi.',
      });
      return;
    }
    const visit = visits.find((v) => v.id === targetVisitIdForDiag) ?? visits[0];
    if (!visit) {
      setSatusehatFeedback({
        type: 'error',
        text: 'Pasien belum memiliki kunjungan aktif. Klik "+ Daftarkan Antrian" terlebih dahulu.',
      });
      return;
    }

    if (visit.isLocked) {
      setSatusehatFeedback({
        type: 'error',
        text: 'Kunjungan ini sudah dikunci permanen dan diagnosanya tidak dapat diubah lagi.',
      });
      return;
    }

    const cleanCode = diagIcdCode
      .trim()
      .toUpperCase()
      .slice(0, MAX_ICD10_CODE_LENGTH);
    const cleanName = diagIcdName.trim().slice(0, MAX_ICD10_NAME_LENGTH);
    const cleanEn = diagIcdDisplayEn.trim().slice(0, MAX_ICD10_DISPLAY_EN_LENGTH);
    const cleanSecondary = diagSecondaryList
      .slice(0, MAX_SECONDARY_DIAGNOSES)
      .map((item) => ({
        code: item.code.trim().toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH),
        name: item.name.trim().slice(0, MAX_ICD10_NAME_LENGTH),
        ...(item.displayEn
          ? { displayEn: item.displayEn.trim().slice(0, MAX_ICD10_DISPLAY_EN_LENGTH) }
          : {}),
      }))
      .filter((item) => item.code && item.name);
    const cleanDiag = (diagClinicalNote || cleanName)
      .trim()
      .slice(0, MAX_DOCTOR_DIAGNOSIS_LENGTH);

    if (!cleanCode && !cleanName && !cleanDiag) {
      setSatusehatFeedback({
        type: 'error',
        text: 'Isi minimal Kode ICD-10 atau Nama Diagnosa.',
      });
      return;
    }

    const resolvedDoctorName = (
      currentStaffName.trim() ||
      clinicProfile.clinicName?.trim() ||
      CLINIC_NAME
    ).slice(0, MAX_DOCTOR_NAME_LENGTH);
    const resolvedDoctorSip = currentSipNumber.trim().slice(0, MAX_SIP_NUMBER_LENGTH);

    setSavingDiag(true);
    setSatusehatFeedback(null);
    try {
      await updateDoc(doc(db, 'registrations', visit.id), {
        icd10Code: cleanCode,
        icd10Name: cleanName,
        icd10DisplayEn: cleanEn,
        secondaryDiagnoses: cleanSecondary,
        doctorDiagnosis: cleanDiag,
        doctorName: resolvedDoctorName,
        doctorUid: currentStaffUid,
        doctorSip: resolvedDoctorSip,
        doctorExaminedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (selectedPatient) {
        const secSummary =
          cleanSecondary.length > 0
            ? ` + Penyerta: ${cleanSecondary.map((s) => s.code).join(', ')}`
            : '';
        await writeAuditLog({
          registrationId: visit.id,
          patientPhone: selectedPatient.phone,
          patientName: selectedPatient.patientName,
          rmNumber: selectedPatient.rmNumber,
          action: 'doctor_soap',
          actorUid: currentStaffUid,
          actorName: resolvedDoctorName,
          actorRole: staffRole,
          summary: `Input diagnosa ICD-10: ${cleanCode ? `${cleanCode} - ` : ''}${cleanName || cleanDiag}${secSummary}${resolvedDoctorSip ? ` (SIP ${resolvedDoctorSip})` : ''}`,
          changedFields: [
            'icd10Code',
            'icd10Name',
            ...(cleanEn ? ['icd10DisplayEn'] : []),
            ...(cleanSecondary.length > 0 ? ['secondaryDiagnoses'] : []),
            'doctorDiagnosis',
            'doctorName',
            ...(resolvedDoctorSip ? ['doctorSip'] : []),
          ],
        });
        void loadPatientAuditLogs(selectedPatient.phone);
      }

      const nowDate = new Date();
      setVisits((prev) =>
        prev.map((row) =>
          row.id === visit.id
            ? {
                ...row,
                icd10Code: cleanCode,
                icd10Name: cleanName,
                icd10DisplayEn: cleanEn,
                secondaryDiagnoses: cleanSecondary,
                doctorDiagnosis: cleanDiag,
                doctorName: resolvedDoctorName,
                doctorUid: currentStaffUid,
                doctorSip: resolvedDoctorSip,
                doctorExaminedAt: nowDate,
              }
            : row
        )
      );
      setShowAddDiagPanel(false);
      setDiagIcdCode('');
      setDiagIcdName('');
      setDiagIcdDisplayEn('');
      setDiagSecondaryList([]);
      setDiagPickMode('primary');
      setDiagClinicalNote('');
      setQuickIcdSearch('');
      setShowQuickIcdResults(false);
      setSatusehatFeedback({
        type: 'success',
        text: `Diagnosa ${cleanCode ? `${cleanCode} - ` : ''}${cleanName || cleanDiag}${cleanSecondary.length > 0 ? ` (+${cleanSecondary.length} penyerta)` : ''} berhasil disimpan ke kunjungan ${formatSessionDateShort(visit.sessionDate)}.`,
      });
    } catch (error) {
      let alreadyLocked = false;
      try {
        const latestSnap = await getDoc(doc(db, 'registrations', visit.id));
        if (latestSnap.exists()) {
          const latest = mapRegistrationDoc(latestSnap);
          if (latest.isLocked) {
            alreadyLocked = true;
            setVisits((prev) => {
              const next = prev.map((row) => (row.id === visit.id ? latest : row));
              const nextEditable = next.find((r) => !r.isLocked);
              if (nextEditable) {
                setTargetVisitIdForDiag(nextEditable.id);
              }
              return next;
            });
          }
        }
      } catch {
        // Ignore diagnostic read failure
      }

      if (alreadyLocked) {
        setSatusehatFeedback({
          type: 'error',
          text: `Kunjungan ${formatSessionDateShort(visit.sessionDate)} sudah dikunci permanen dan diagnosanya tidak dapat diubah lagi.`,
        });
      } else {
        try {
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `registrations/${visit.id}`
          );
        } catch {
          // Logged
        }
        setSatusehatFeedback({
          type: 'error',
          text: 'Gagal menyimpan diagnosa ke kunjungan. Pastikan status kunjungan dapat diubah oleh peran Anda.',
        });
      }
    } finally {
      setSavingDiag(false);
    }
  };

  const ageYears = calculateAgeYears(selectedPatient?.birthDate);
  const nikCheckCurrent = validateNikForSatusehat(selectedPatient?.nik);

  const handleRunAiDiagnosisAnalysis = async (clinicalFocus?: string) => {
    if (!selectedPatient || !canEditDiagnosis) return;
    setAiAssistantOpen(true);

    if (visits.length === 0) {
      setAiLoading(false);
      setAiAnalysis(null);
      setAiError('Pasien ini belum memiliki riwayat kunjungan medis untuk dianalisa.');
      return;
    }

    setAiLoading(true);
    setAiError(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Sesi otentikasi petugas tidak ditemukan. Silakan login ulang.');
      }

      const resp = await fetch('/api/ai-diagnosis-analysis', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          patient: {
            rmNumber: selectedPatient.rmNumber,
            patientName: selectedPatient.patientName,
            gender: selectedPatient.gender,
            ageYears,
            bloodType: selectedPatient.bloodType,
            allergies: selectedPatient.allergies,
            chronicConditions: selectedPatient.chronicConditions,
            insuranceType: selectedPatient.insuranceType,
          },
          visits: visits.slice(0, 20).map((v) => ({
            sessionDate: v.sessionDate,
            queueNumber: v.queueNumber,
            status: v.status,
            complaint: v.complaint,
            anamnesis: v.anamnesis,
            bloodPressure: v.bloodPressure,
            bodyTemperature: v.bodyTemperature,
            bloodSugar: v.bloodSugar,
            heartRate: v.heartRate,
            respiratoryRate: v.respiratoryRate,
            spo2: v.spo2,
            weightKg: v.weightKg,
            heightCm: v.heightCm,
            examinationNote: v.examinationNote,
            icd10Code: v.icd10Code,
            icd10Name: v.icd10Name,
            doctorDiagnosis: v.doctorDiagnosis,
            medicalAction: v.medicalAction,
            prescription: v.prescription,
            followUpNote: v.followUpNote,
          })),
          clinicalFocus: clinicalFocus || '',
        }),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        analysis?: AiDiagnosisAnalysisResult;
        analyzedVisitsCount?: number;
        generatedAtIso?: string;
        error?: string;
      };

      if (!resp.ok || !data.analysis) {
        throw new Error(
          data.error || `Gagal menjalankan analisa AI (${resp.status}).`
        );
      }

      setAiAnalysis(data.analysis);
      setAiAnalyzedVisitsCount(data.analyzedVisitsCount ?? visits.length);
      setAiGeneratedAtIso(data.generatedAtIso ?? new Date().toISOString());
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke layanan analisa AI klinis.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAiDiagnosis = (candidate: AiDifferentialDiagnosisItem) => {
    if (!canEditDiagnosis) return;
    const firstUnlocked = visits.find((v) => !v.isLocked);
    if (firstUnlocked) {
      setTargetVisitIdForDiag(firstUnlocked.id);
    }
    setDiagPickMode('primary');
    setDiagIcdCode(
      (candidate.icd10Code || '').trim().toUpperCase().slice(0, MAX_ICD10_CODE_LENGTH)
    );
    setDiagIcdName(
      (candidate.conditionName || '').trim().slice(0, MAX_ICD10_NAME_LENGTH)
    );
    setDiagIcdDisplayEn(
      (candidate.displayEn || '').trim().slice(0, MAX_ICD10_DISPLAY_EN_LENGTH)
    );
    setDiagSecondaryList(
      Array.isArray(firstUnlocked?.secondaryDiagnoses)
        ? firstUnlocked.secondaryDiagnoses.slice(0, MAX_SECONDARY_DIAGNOSES)
        : []
    );
    setDiagClinicalNote(
      (candidate.conditionName || candidate.reasoning || '')
        .trim()
        .slice(0, MAX_DOCTOR_DIAGNOSIS_LENGTH)
    );
    setDossierTab('icd10');
    setShowQuickIcdResults(false);
    setShowAddDiagPanel(true);
    setSatusehatFeedback({
      type: 'success',
      text: `Kandidat diagnosa [${candidate.icd10Code || '—'}] ${candidate.conditionName} telah diisikan ke form Diagnosa ICD-10. Silakan tinjau dan klik Simpan Diagnosa.`,
    });
  };
  const syncedVisitsCount = visits.filter(
    (v) => v.satusehatStatus === 'synced'
  ).length;
  const pendingVisitsCount = visits.length - syncedVisitsCount;
  const latestSummaryVisit = visits[0] ?? null;

  const totalSoapPages = Math.max(1, Math.ceil(visits.length / SOAP_PAGE_SIZE));
  const safeSoapPage = Math.min(soapPage, totalSoapPages);
  const paginatedSoapVisits = visits.slice(
    (safeSoapPage - 1) * SOAP_PAGE_SIZE,
    safeSoapPage * SOAP_PAGE_SIZE
  );

  const totalIcd10Pages = Math.max(1, Math.ceil(visits.length / ICD10_PAGE_SIZE));
  const safeIcd10Page = Math.min(icd10Page, totalIcd10Pages);
  const paginatedIcd10Visits = visits.slice(
    (safeIcd10Page - 1) * ICD10_PAGE_SIZE,
    safeIcd10Page * ICD10_PAGE_SIZE
  );

  const totalSatusehatPages = Math.max(
    1,
    Math.ceil(visits.length / SATUSEHAT_PAGE_SIZE)
  );
  const safeSatusehatPage = Math.min(satusehatPage, totalSatusehatPages);
  const paginatedSatusehatVisits = visits.slice(
    (safeSatusehatPage - 1) * SATUSEHAT_PAGE_SIZE,
    safeSatusehatPage * SATUSEHAT_PAGE_SIZE
  );

  const renderDossierPagination = (
    currentPage: number,
    totalPages: number,
    totalItems: number,
    pageSize: number,
    itemLabel: string,
    onPageChange: (page: number) => void
  ) => {
    if (totalItems <= pageSize) return null;
    const startIdx = (currentPage - 1) * pageSize + 1;
    const endIdx = Math.min(currentPage * pageSize, totalItems);
    return (
      <div className="no-print pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-slate-600">
        <p className="tabular-nums">
          Menampilkan{' '}
          <span className="font-semibold text-slate-900">
            {startIdx}–{endIdx}
          </span>{' '}
          dari <span className="font-semibold text-slate-900">{totalItems}</span>{' '}
          {itemLabel}
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            aria-label="Halaman sebelumnya"
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold text-slate-700 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Sebelumnya</span>
          </button>

          {Array.from({ length: totalPages }, (_, idx) => idx + 1)
            .filter((pageNum) => {
              if (totalPages <= 7) return true;
              return (
                pageNum === 1 ||
                pageNum === totalPages ||
                Math.abs(pageNum - currentPage) <= 1
              );
            })
            .map((pageNum, idx, arr) => {
              const prevPage = idx > 0 ? arr[idx - 1] : null;
              const showEllipsis = prevPage !== null && pageNum - prevPage > 1;
              const isActive = pageNum === currentPage;
              return (
                <span key={pageNum} className="inline-flex items-center gap-1.5">
                  {showEllipsis && (
                    <span className="px-1 text-slate-400 select-none">…</span>
                  )}
                  <button
                    type="button"
                    onClick={() => onPageChange(pageNum)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`min-w-[34px] min-h-[34px] px-2 rounded-lg font-mono font-semibold tabular-nums transition-colors ${
                      isActive
                        ? 'bg-teal-700 text-white border border-teal-700'
                        : 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200'
                    }`}
                  >
                    {pageNum}
                  </button>
                </span>
              );
            })}

          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            aria-label="Halaman berikutnya"
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold text-slate-700 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
          >
            <span>Berikutnya</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* EMR Summary Strip + Primary Action */}
      <section className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 lg:px-7 lg:py-6 space-y-4 lg:space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg lg:text-xl font-bold text-slate-900">
              Buku Induk &amp; Rekam Medis Elektronik (RME)
            </h3>
            <p className="text-xs lg:text-sm text-slate-500">
              Data pasien, rekam medis standar, dan integrasi SATUSEHAT (Sandbox)
            </p>
          </div>
          {canEditEmr && (
            <div className="flex flex-wrap items-center gap-2 lg:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={startCreateNewRm}
                className="min-h-[42px] lg:min-h-[44px] px-3.5 lg:px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Pasien Baru (RM)</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenWalkInForPatient(selectedPatient)}
                className="min-h-[42px] lg:min-h-[44px] px-4 lg:px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs lg:text-[13px] font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>+ Daftar Antrian Hari Ini</span>
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 lg:gap-4 pt-1">
          <div className="bg-slate-50/60 border border-slate-200 rounded-xl p-3.5 lg:p-4">
            <p className="text-[11px] lg:text-xs font-medium text-slate-500">
              Total Pasien (No. RM)
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-slate-900">
                {emrStats.total}
              </p>
              <TrendingUp className="w-4 h-4 text-teal-700" />
            </div>
          </div>

          <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3.5 lg:p-4">
            <p className="text-[11px] lg:text-xs font-medium text-rose-800">
              Memiliki Alergi
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-rose-900">
                {emrStats.withAllergy}
              </p>
              <span className="text-[11px] text-rose-700">Risiko Klinis</span>
            </div>
          </div>

          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 lg:p-4">
            <p className="text-[11px] lg:text-xs font-medium text-amber-800">
              Penyakit Kronis
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-amber-900">
                {emrStats.withChronic}
              </p>
              <span className="text-[11px] text-amber-800">Pantauan Rutin</span>
            </div>
          </div>

          <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3.5 lg:p-4">
            <p className="text-[11px] lg:text-xs font-medium text-sky-800">
              Peserta BPJS
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="font-mono text-xl lg:text-2xl font-bold tabular-nums text-sky-900">
                {emrStats.withBpjs}
              </p>
              <span className="text-[11px] text-sky-800">
                Jaminan Kesehatan
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Master-Detail EMR Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* Left: Patient Directory */}
        <section className="no-print lg:col-span-5 xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 lg:sticky lg:top-6 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-base font-bold text-slate-900">Daftar Pasien</h4>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400 tabular-nums">
                {activeSearchTerm
                  ? `${directoryProfiles.length} hasil`
                  : `${emrStats.total} pasien`}
              </span>
              <button
                type="button"
                onClick={() => {
                  pageCacheRef.current.clear();
                  void loadEmrStats();
                  if (activeSearchTerm) {
                    void handleSearchSubmit();
                  } else {
                    void loadDirectoryPage(directoryPage, filterMode, true);
                  }
                }}
                title="Muat ulang daftar pasien"
                className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  if (!val.trim() && activeSearchTerm) {
                    setActiveSearchTerm('');
                  }
                }}
                placeholder="Cari No. RM, nama, NIK, HP..."
                className="w-full min-h-[42px] pl-10 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={loadingDirectory}
              className="min-h-[42px] px-3 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              Cari
            </button>
            {activeSearchTerm && (
              <button
                type="button"
                onClick={handleClearSearch}
                title="Reset pencarian"
                className="min-h-[42px] px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </form>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                ['all', `Semua (${emrStats.total})`],
                ['allergies', `Alergi (${emrStats.withAllergy})`],
                ['chronic', `Kronis (${emrStats.withChronic})`],
                ['bpjs', `BPJS (${emrStats.withBpjs})`],
              ] as const
            ).map(([key, label]) => {
              const active = filterMode === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setFilterMode(key);
                    setActiveSearchTerm('');
                    setDirectoryPage(1);
                  }}
                  className={`min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? key === 'allergies'
                        ? 'bg-rose-50 border-rose-300 text-rose-800'
                        : key === 'chronic'
                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                          : key === 'bpjs'
                            ? 'bg-sky-50 border-sky-300 text-sky-800'
                            : 'bg-teal-50 border-teal-300 text-teal-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {loadingDirectory ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Memuat buku induk rekam medis...
            </div>
          ) : directoryProfiles.length === 0 ? (
            <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl">
              <Users className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">
                Tidak ada data pasien RM yang cocok.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {directoryProfiles.map((patient) => {
                  const isSelected =
                    !isCreatingNewRm && selectedPhone === patient.phone;
                  const pAge = calculateAgeYears(patient.birthDate);
                  const hasValidNik = validateNikForSatusehat(patient.nik).valid;
                  return (
                    <button
                      key={patient.phone}
                      type="button"
                      onClick={() => {
                        setIsCreatingNewRm(false);
                        setIsEditingProfile(false);
                        setProfileFeedback(null);
                        setSelectedPhone(patient.phone);
                      }}
                      className={`w-full text-left py-3 px-3.5 rounded-xl border transition-colors flex items-start justify-between gap-2.5 ${
                        isSelected
                          ? 'bg-teal-50/80 border-teal-500'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <span className="font-mono text-[11px] font-bold text-teal-800 block">
                          {patient.rmNumber}
                        </span>
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {patient.patientName}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {patient.gender}
                          {pAge !== null ? ` · ${pAge} thn` : ''} · Desa{' '}
                          {patient.village}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {patient.phone}
                          {patient.insuranceType === 'BPJS Kesehatan'
                            ? ' · BPJS'
                            : ''}
                          {!hasValidNik ? ' · NIK kosong' : ''}
                        </p>
                      </div>
                      {patient.allergies?.trim() && (
                        <span
                          title={`Alergi: ${patient.allergies}`}
                          className="text-[10px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md shrink-0"
                        >
                          Alergi
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {!activeSearchTerm && (
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-600">
                  <span className="tabular-nums">
                    {(directoryPage - 1) * EMR_PAGE_SIZE + 1}–
                    {(directoryPage - 1) * EMR_PAGE_SIZE +
                      directoryProfiles.length}{' '}
                    ({directoryProfiles.length} baris)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={directoryPage <= 1 || loadingDirectory}
                      onClick={() =>
                        void loadDirectoryPage(
                          Math.max(1, directoryPage - 1),
                          filterMode
                        )
                      }
                      aria-label="Halaman sebelumnya"
                      className="min-w-[34px] min-h-[34px] px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 inline-flex items-center justify-center transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-1.5 font-mono font-semibold text-slate-800 tabular-nums">
                      Hal {directoryPage}
                    </span>
                    <button
                      type="button"
                      disabled={!hasNextPage || loadingDirectory}
                      onClick={() =>
                        void loadDirectoryPage(directoryPage + 1, filterMode)
                      }
                      aria-label="Halaman berikutnya"
                      className="min-w-[34px] min-h-[34px] px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 inline-flex items-center justify-center transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* Right: Patient EMR Dossier or Create/Edit Form */}
        <section className="lg:col-span-7 xl:col-span-8 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 lg:p-7 space-y-5">
          {(isCreatingNewRm || isEditingProfile) && canEditEmr ? (
            <form onSubmit={handleSaveMasterRm} className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h4 className="text-base font-bold text-slate-900">
                    {isCreatingNewRm
                      ? 'Buat Rekam Medis Pasien Baru'
                      : `Edit Master Data · ${selectedPatient?.rmNumber}`}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Lengkapi biodata identitas, NIK (16 digit untuk SATUSEHAT),
                    penjamin, serta alergi &amp; riwayat kronis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingNewRm(false);
                    setIsEditingProfile(false);
                  }}
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Nomor HP / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    required
                    disabled={!isCreatingNewRm}
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="08123456xxxx"
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 disabled:opacity-70 border border-slate-300 rounded-xl font-mono text-sm text-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Nama Lengkap Pasien *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={MIN_PATIENT_NAME_LENGTH}
                    maxLength={MAX_PATIENT_NAME_LENGTH}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <span className="block text-xs font-semibold text-slate-700">
                    Jenis Kelamin *
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['Laki-laki', 'Perempuan'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setFormGender(g)}
                        className={`min-h-[42px] px-2 py-1.5 rounded-xl border text-xs font-semibold ${
                          formGender === g
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'bg-slate-50 border-slate-300 text-slate-700'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Tanggal Lahir
                  </label>
                  <input
                    type="date"
                    value={formBirthDate}
                    onChange={(e) => setFormBirthDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Golongan Darah
                  </label>
                  <select
                    value={formBloodType}
                    onChange={(e) =>
                      setFormBloodType(e.target.value as BloodType)
                    }
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900"
                  >
                    {BLOOD_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt === '-' ? 'Belum diketahui' : bt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    NIK KTP (16 Digit — Wajib untuk Sync SATUSEHAT)
                  </label>
                  <input
                    ref={nikInputRef}
                    type="text"
                    inputMode="numeric"
                    maxLength={MAX_NIK_LENGTH}
                    value={formNik}
                    onChange={(e) =>
                      setFormNik(e.target.value.replace(/\D/g, ''))
                    }
                    placeholder="3525xxxxxxxxxxxx (16 angka)"
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                  />
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {formNik.length}/16 digit
                  </p>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Desa (Kec. Panceng) *
                  </label>
                  <div className="relative">
                    <select
                      value={formVillage}
                      onChange={(e) =>
                        setFormVillage(e.target.value as PancengVillage)
                      }
                      className="w-full min-h-[42px] pl-3 pr-8 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 appearance-none"
                    >
                      {PANCENG_VILLAGES.map((d) => (
                        <option key={d} value={d}>
                          Desa {d}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Alamat Lengkap (Dusun / RT-RW)
                </label>
                <input
                  type="text"
                  maxLength={MAX_ADDRESS_DETAIL_LENGTH}
                  value={formAddressDetail}
                  onChange={(e) => setFormAddressDetail(e.target.value)}
                  placeholder="Contoh: Dusun Krajan RT 02 / RW 01"
                  className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Penjamin
                  </label>
                  <select
                    value={formInsurance}
                    onChange={(e) =>
                      setFormInsurance(e.target.value as InsuranceType)
                    }
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900"
                  >
                    {INSURANCE_TYPES.map((ins) => (
                      <option key={ins} value={ins}>
                        {ins}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    No. Kartu BPJS / Asuransi
                  </label>
                  <input
                    type="text"
                    maxLength={MAX_BPJS_NUMBER_LENGTH}
                    value={formBpjs}
                    onChange={(e) => setFormBpjs(e.target.value)}
                    placeholder="Kosongkan jika Umum"
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-rose-800">
                    Alergi Obat / Makanan (Penting)
                  </label>
                  <input
                    type="text"
                    maxLength={MAX_ALLERGIES_LENGTH}
                    value={formAllergies}
                    onChange={(e) => setFormAllergies(e.target.value)}
                    placeholder="Misal: Amoxicillin, Sulfa, Udang"
                    className="w-full min-h-[42px] px-3 py-2 bg-rose-50/40 border border-rose-200 rounded-xl text-xs text-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Riwayat Penyakit Kronis / Dahulu
                  </label>
                  <input
                    type="text"
                    maxLength={MAX_CHRONIC_CONDITIONS_LENGTH}
                    value={formChronic}
                    onChange={(e) => setFormChronic(e.target.value)}
                    placeholder="Misal: Hipertensi, Diabetes Mellitus"
                    className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>
              </div>

              {profileFeedback && (
                <p
                  className={`text-xs font-medium rounded-xl px-3.5 py-2 border ${
                    profileFeedback.type === 'success'
                      ? 'text-teal-800 bg-teal-50 border-teal-200'
                      : 'text-rose-800 bg-rose-50 border-rose-200'
                  }`}
                >
                  {profileFeedback.text}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={() => {
                    setIsCreatingNewRm(false);
                    setIsEditingProfile(false);
                  }}
                  className="min-h-[42px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="min-h-[42px] px-5 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-700/60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingProfile ? 'Menyimpan...' : 'Simpan Data RM'}</span>
                </button>
              </div>
            </form>
          ) : !selectedPatient ? (
            <div className="py-16 text-center space-y-2">
              <FileText className="w-9 h-9 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                Pilih pasien dari daftar untuk melihat Rekam Medis lengkap
              </p>
              <p className="text-xs text-slate-500">
                Atau klik &ldquo;+ Pasien Baru (RM)&rdquo; untuk mendaftarkan
                berkas rekam medis baru.
              </p>
            </div>
          ) : (
            <div className="space-y-4 emr-print-sheet">
              {/* Printable Clinic Header (visible only when printing) */}
              <div className="hidden print:flex justify-between items-start border-b-2 border-slate-900 pb-3 mb-4">
                <div>
                  <h1 className="text-lg font-bold">{clinicProfile.clinicName}</h1>
                  <p className="text-xs">{clinicProfile.clinicAddress}</p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-bold">RINGKASAN REKAM MEDIS ELEKTRONIK</p>
                  <p>No. RM: {selectedPatient.rmNumber}</p>
                </div>
              </div>

              {/* Dossier Header */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-[260px] flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-md">
                        {selectedPatient.rmNumber}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {selectedPatient.insuranceType || 'Umum'}
                        {selectedPatient.bpjsNumber
                          ? ` · ${selectedPatient.bpjsNumber}`
                          : ''}
                      </span>
                    </div>
                    <h4 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight leading-snug">
                      {selectedPatient.patientName}
                    </h4>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      {selectedPatient.gender}
                      {ageYears !== null ? ` · ${ageYears} tahun` : ''}
                      {selectedPatient.birthDate
                        ? ` (Lahir ${formatBirthDateId(selectedPatient.birthDate)})`
                        : ''}
                      {selectedPatient.bloodType &&
                      selectedPatient.bloodType !== '-'
                        ? ` · Gol. Darah ${selectedPatient.bloodType}`
                        : ''}
                    </p>
                  </div>

                  {canEditEmr && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
                      <button
                        type="button"
                        onClick={() => startEditPatient(selectedPatient, false)}
                        className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit Biodata</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenWalkInForPatient(selectedPatient)}
                        className="min-h-[38px] px-3.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                        <span>+ Daftarkan Antrian</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 no-print">
                  {canEditDiagnosis && (
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => void handleRunAiDiagnosisAnalysis()}
                      title="Analisa riwayat kunjungan & diagnosa pasien dengan asisten AI klinis"
                      className="min-h-[36px] px-3.5 py-1.5 bg-teal-50 hover:bg-teal-100 disabled:opacity-60 border border-teal-300 text-teal-900 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <BrainCircuit className={`w-3.5 h-3.5 text-teal-700 ${aiLoading ? 'animate-pulse' : ''}`} />
                      <span>{aiLoading ? 'Menganalisa...' : 'AI Analisa'}</span>
                    </button>
                  )}
                  {visits.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setLetterModalTarget({ visit: visits[0], type: 'sick' })
                      }
                      className="min-h-[36px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3.5 h-3.5 text-teal-700" />
                      <span>Surat Sakit / Rujukan</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[36px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Cetak RM</span>
                  </button>
                </div>
              </div>

              {profileFeedback && (
                <p
                  className={`text-xs font-medium rounded-xl px-3.5 py-2 border no-print ${
                    profileFeedback.type === 'success'
                      ? 'text-teal-800 bg-teal-50 border-teal-200'
                      : 'text-rose-800 bg-rose-50 border-rose-200'
                  }`}
                >
                  {profileFeedback.text}
                </p>
              )}

              {/* Identity Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs lg:text-[13px] pt-2 border-t border-slate-100">
                <div>
                  <span className="text-slate-500 block">
                    No. WhatsApp / HP
                  </span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {selectedPatient.phone}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">NIK</span>
                  {nikCheckCurrent.valid ? (
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {nikCheckCurrent.cleanNik}
                    </span>
                  ) : (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-amber-700 font-semibold">
                        Belum diisi (wajib untuk SATUSEHAT)
                      </span>
                      {canEditEmr && (
                        <button
                          type="button"
                          onClick={() => startEditPatient(selectedPatient, true)}
                          className="text-teal-700 hover:underline font-semibold no-print"
                        >
                          Isi NIK
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <span className="text-slate-500 block">Penjamin</span>
                  <span className="font-semibold text-slate-900">
                    {selectedPatient.insuranceType || 'Umum'}
                    {selectedPatient.bpjsNumber
                      ? ` (${selectedPatient.bpjsNumber})`
                      : ''}
                  </span>
                </div>
                <div className="sm:col-span-3">
                  <span className="text-slate-500 block">Alamat</span>
                  <span className="font-medium text-slate-900">
                    {selectedPatient.addressDetail
                      ? `${selectedPatient.addressDetail}, `
                      : ''}
                    Desa {selectedPatient.village}, Kec. Panceng, Kab. Gresik
                  </span>
                </div>
              </div>

              {/* Clinical Alerts: Allergies & Chronic Conditions */}
              <div
                className={`rounded-xl p-3.5 lg:p-4 border text-xs lg:text-[13px] space-y-1 ${
                  selectedPatient.allergies?.trim()
                    ? 'bg-rose-50 border-rose-200 text-rose-950'
                    : 'bg-amber-50/60 border-amber-200/80 text-amber-950'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Catatan Keamanan Klinis</span>
                </div>
                <p>
                  • <strong>Alergi Obat/Makanan:</strong>{' '}
                  {selectedPatient.allergies?.trim() ||
                    'Tidak ada catatan alergi'}
                </p>
                <p>
                  • <strong>Riwayat Penyakit Kronis:</strong>{' '}
                  {selectedPatient.chronicConditions?.trim() ||
                    'Tidak ada catatan kronis'}
                </p>
              </div>

              {canEditDiagnosis && (
                <AiDiagnosisAssistant
                  open={aiAssistantOpen}
                  loading={aiLoading}
                  error={aiError}
                  analysis={aiAnalysis}
                  analyzedVisitsCount={aiAnalyzedVisitsCount}
                  generatedAtIso={aiGeneratedAtIso}
                  patientName={selectedPatient.patientName}
                  rmNumber={selectedPatient.rmNumber}
                  canApplyDiagnosis={canEditDiagnosis}
                  hasUnlockedVisit={visits.some((v) => !v.isLocked)}
                  onRunAnalysis={(focus) => void handleRunAiDiagnosisAnalysis(focus)}
                  onApplyDiagnosis={handleApplyAiDiagnosis}
                  onClose={() => setAiAssistantOpen(false)}
                />
              )}

              {/* Dossier 3 Sub-Tabs (matching attached screenshot) */}
              <div className="no-print border-b border-slate-200 flex items-center gap-4 sm:gap-6 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setDossierTab('soap')}
                  className={`py-2.5 text-xs sm:text-[13px] font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    dossierTab === 'soap'
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Ringkasan &amp; SOAP
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab('icd10')}
                  className={`py-2.5 text-xs sm:text-[13px] font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    dossierTab === 'icd10'
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>Riwayat &amp; Diagnosa ICD-10</span>
                  <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                    SATUSEHAT
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab('satusehat')}
                  className={`py-2.5 text-xs sm:text-[13px] font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    dossierTab === 'satusehat'
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Riwayat SATUSEHAT (Eksternal)
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab('audit')}
                  className={`py-2.5 text-xs sm:text-[13px] font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    dossierTab === 'audit'
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Jejak Audit ({auditLogs.length})</span>
                </button>
              </div>

              {/* SATUSEHAT Feedback / NIK Validation Alert */}
              {satusehatFeedback && (
                <div
                  className={`no-print rounded-xl p-3.5 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    satusehatFeedback.type === 'success'
                      ? 'bg-teal-50 border-teal-200 text-teal-900'
                      : satusehatFeedback.type === 'nik_missing'
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {satusehatFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span className="font-medium leading-relaxed">
                      {satusehatFeedback.text}
                    </span>
                  </div>
                  {satusehatFeedback.type === 'nik_missing' && canEditEmr && (
                    <button
                      type="button"
                      onClick={() => startEditPatient(selectedPatient, true)}
                      className="min-h-[36px] px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg whitespace-nowrap shrink-0"
                    >
                      Lengkapi NIK Sekarang
                    </button>
                  )}
                </div>
              )}

              {/* SUB-TAB 1: RIWAYAT & DIAGNOSA ICD-10 (WITH SATUSEHAT SANDBOX SYNC) */}
              {dossierTab === 'icd10' && (
                <div className="space-y-4">
                  {/* Search ICD-10 & + Tambah Diagnosa row */}
                  <div className="no-print flex flex-col sm:flex-row gap-2 relative">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={quickIcdSearch}
                        onFocus={() => setShowQuickIcdResults(true)}
                        onChange={(e) => {
                          setQuickIcdSearch(e.target.value);
                          setShowQuickIcdResults(true);
                        }}
                        placeholder={`Cari & Tambah Kode Diagnosa ICD-10 (${icdCatalogTotalCount.toLocaleString('id-ID')} standar Kemenkes/WHO)...`}
                        className="w-full min-h-[40px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                      />
                      {showQuickIcdResults && (
                        <div className="absolute left-0 right-0 top-11 z-20 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                          <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5 text-[11px] font-semibold">
                                <button
                                  type="button"
                                  onClick={() => setDiagPickMode('primary')}
                                  className={`px-2 py-0.5 rounded-md ${
                                    diagPickMode === 'primary'
                                      ? 'bg-teal-700 text-white'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  Diagnosa Utama
                                </button>
                                <button
                                  type="button"
                                  disabled={diagSecondaryList.length >= MAX_SECONDARY_DIAGNOSES}
                                  onClick={() => setDiagPickMode('secondary')}
                                  className={`px-2 py-0.5 rounded-md disabled:opacity-40 ${
                                    diagPickMode === 'secondary'
                                      ? 'bg-teal-700 text-white'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  + Sekunder
                                </button>
                              </div>
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label="Filter bab ICD-10"
                                  value={quickIcdCategory}
                                  onChange={(e) => setQuickIcdCategory(e.target.value)}
                                  className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] text-slate-700"
                                >
                                  <option value="Semua">
                                    Semua Bab ({icdCatalogCategories.length})
                                  </option>
                                  {icdCatalogCategories.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => setShowQuickIcdResults(false)}
                                  className="text-slate-400 hover:text-slate-700 p-0.5"
                                  aria-label="Tutup hasil pencarian ICD-10"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {!quickIcdSearch.trim() && quickPickItems.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {quickPickItems.slice(0, 7).map((fav) => (
                                  <button
                                    key={fav.code}
                                    type="button"
                                    onClick={() => handlePickQuickIcdEntry(fav)}
                                    className="px-2 py-0.5 rounded-md bg-white hover:bg-teal-50 border border-slate-200 text-[11px] text-slate-700 inline-flex items-center gap-1"
                                  >
                                    {favoriteCodeSet.has(fav.code.toUpperCase()) && (
                                      <Star className="w-2.5 h-2.5 text-amber-500 fill-amber-400 shrink-0" />
                                    )}
                                    <span className="font-mono font-semibold text-teal-800">
                                      {fav.code}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                              <span>
                                {quickIcdSearching
                                  ? 'Mencari di master ICD-10 Kemenkes...'
                                  : `${quickIcdTotalMatches.toLocaleString('id-ID')} hasil · ${quickIcdServerBacked ? 'Master WHO/Kemenkes' : 'Katalog lokal'} (${icdCatalogTotalCount.toLocaleString('id-ID')} kode)`}
                              </span>
                            </div>
                          </div>

                          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                            {quickIcdMatches.length === 0 ? (
                              <div className="p-3 text-xs text-slate-500 flex items-center justify-between gap-2">
                                <span>Tidak ada di katalog.</span>
                                {canEditDiagnosis && quickIcdSearch.trim() && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDiagIcdName(
                                        quickIcdSearch
                                          .trim()
                                          .slice(0, MAX_ICD10_NAME_LENGTH)
                                      );
                                      setDiagIcdDisplayEn('');
                                      setDiagClinicalNote(quickIcdSearch.trim());
                                      setShowQuickIcdResults(false);
                                      setShowAddDiagPanel(true);
                                    }}
                                    className="text-teal-700 font-semibold hover:underline"
                                  >
                                    Ketik Diagnosa Manual
                                  </button>
                                )}
                              </div>
                            ) : (
                              quickIcdMatches.map((item) => {
                                const isFav = favoriteCodeSet.has(item.code.toUpperCase());
                                return (
                                  <div
                                    key={item.code}
                                    className="flex items-stretch hover:bg-teal-50/70 transition-colors"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => handlePickQuickIcdEntry(item)}
                                      className="flex-1 min-w-0 px-3 py-2 text-left flex items-start justify-between gap-2 text-xs"
                                    >
                                      <div className="min-w-0">
                                        <div className="truncate text-slate-800 font-medium">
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

                    {canEditDiagnosis && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={aiLoading}
                          onClick={() => void handleRunAiDiagnosisAnalysis()}
                          className="min-h-[40px] px-3.5 py-2 bg-teal-50 hover:bg-teal-100 disabled:opacity-60 border border-teal-300 text-teal-900 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <BrainCircuit className="w-4 h-4 text-teal-700" />
                          <span>{aiLoading ? 'Menganalisa...' : 'AI Analisa'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowQuickIcdResults(false);
                            setShowAddDiagPanel((p) => {
                              const nextOpen = !p;
                              if (nextOpen) {
                                const targetVisit =
                                  visits.find((v) => v.id === targetVisitIdForDiag) ??
                                  visits.find((v) => !v.isLocked) ??
                                  visits[0];
                                if (targetVisit && !diagIcdCode && !diagIcdName) {
                                  setDiagIcdCode(targetVisit.icd10Code || '');
                                  setDiagIcdName(targetVisit.icd10Name || '');
                                  setDiagIcdDisplayEn(targetVisit.icd10DisplayEn || '');
                                  setDiagSecondaryList(
                                    Array.isArray(targetVisit.secondaryDiagnoses)
                                      ? targetVisit.secondaryDiagnoses.slice(0, MAX_SECONDARY_DIAGNOSES)
                                      : []
                                  );
                                  setDiagClinicalNote(targetVisit.doctorDiagnosis || '');
                                }
                              }
                              return nextOpen;
                            });
                          }}
                          className="min-h-[40px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Tambah Diagnosa</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Quick Add / Edit Diagnosis Drawer */}
                  {showAddDiagPanel && canEditDiagnosis && (
                    <form
                      onSubmit={handleSaveQuickDiagnosis}
                      className="no-print bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900">
                          Input / Perbarui Diagnosa ICD-10 (Standar Kemenkes / Manual)
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowAddDiagPanel(false)}
                          className="text-slate-400 hover:text-slate-700"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {visits.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <div className="sm:col-span-12">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Simpan ke Kunjungan Tanggal
                            </label>
                            <select
                              value={targetVisitIdForDiag || visits[0].id}
                              onChange={(e) => {
                                const nextId = e.target.value;
                                setTargetVisitIdForDiag(nextId);
                                const nextVisit = visits.find((v) => v.id === nextId);
                                if (nextVisit) {
                                  setDiagIcdCode(nextVisit.icd10Code || '');
                                  setDiagIcdName(nextVisit.icd10Name || '');
                                  setDiagIcdDisplayEn(nextVisit.icd10DisplayEn || '');
                                  setDiagSecondaryList(
                                    Array.isArray(nextVisit.secondaryDiagnoses)
                                      ? nextVisit.secondaryDiagnoses.slice(0, MAX_SECONDARY_DIAGNOSES)
                                      : []
                                  );
                                  setDiagClinicalNote(nextVisit.doctorDiagnosis || '');
                                }
                              }}
                              className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                            >
                              {visits.map((v) => (
                                <option key={v.id} value={v.id} disabled={v.isLocked}>
                                  {formatSessionDateShort(v.sessionDate)} · No.{' '}
                                  {formatQueueNumber(v.queueNumber)} ({v.complaint})
                                  {v.isLocked ? ' — [Terkunci Permanen]' : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-4">
                            <input
                              type="text"
                              maxLength={MAX_ICD10_CODE_LENGTH}
                              value={diagIcdCode}
                              onChange={(e) => {
                                setDiagIcdCode(e.target.value.toUpperCase());
                                setDiagIcdDisplayEn('');
                              }}
                              placeholder="Kode primer (mis. I10)"
                              className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-xs font-semibold text-slate-900"
                            />
                          </div>
                          <div className="sm:col-span-8">
                            <input
                              type="text"
                              maxLength={MAX_ICD10_NAME_LENGTH}
                              value={diagIcdName}
                              onChange={(e) => setDiagIcdName(e.target.value)}
                              placeholder="Nama penyakit ICD-10 utama (bisa ketik sendiri)"
                              className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                            />
                          </div>
                          {(diagIcdDisplayEn || diagIcdCode.trim().endsWith('.9')) && (
                            <div className="sm:col-span-12 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-0.5">
                              {diagIcdDisplayEn ? (
                                <span className="truncate">
                                  Terminologi SATUSEHAT: <em className="not-italic font-medium text-slate-700">{diagIcdDisplayEn}</em>
                                </span>
                              ) : (
                                <span />
                              )}
                              {diagIcdCode.trim().endsWith('.9') && (
                                <span className="text-amber-700 font-medium">
                                  Kode umum (.9) — isi subkode spesifik bila tersedia
                                </span>
                              )}
                            </div>
                          )}
                          <div className="sm:col-span-12 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-600">
                                Diagnosa Sekunder / Penyerta ({diagSecondaryList.length}/{MAX_SECONDARY_DIAGNOSES})
                              </span>
                              {diagSecondaryList.length < MAX_SECONDARY_DIAGNOSES && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDiagPickMode('secondary');
                                    setShowQuickIcdResults(true);
                                  }}
                                  className="text-[11px] font-semibold text-teal-700 hover:underline inline-flex items-center gap-1"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Cari &amp; Tambah Penyerta</span>
                                </button>
                              )}
                            </div>
                            {diagSecondaryList.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {diagSecondaryList.map((sec) => (
                                  <span
                                    key={sec.code}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs text-slate-800"
                                  >
                                    <strong className="font-mono text-teal-800">{sec.code}</strong>
                                    <span className="max-w-[220px] truncate">{sec.name}</span>
                                    <button
                                      type="button"
                                      aria-label={`Hapus diagnosa sekunder ${sec.code}`}
                                      onClick={() =>
                                        setDiagSecondaryList((prev) =>
                                          prev.filter((row) => row.code !== sec.code)
                                        )
                                      }
                                      className="text-slate-400 hover:text-rose-600"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="sm:col-span-12">
                            <input
                              type="text"
                              maxLength={MAX_DOCTOR_DIAGNOSIS_LENGTH}
                              value={diagClinicalNote}
                              onChange={(e) =>
                                setDiagClinicalNote(e.target.value)
                              }
                              placeholder="Catatan diagnosa kerja dokter..."
                              className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                            />
                          </div>
                          <div className="sm:col-span-12 flex justify-end gap-2">
                            <button
                              type="submit"
                              disabled={savingDiag}
                              className="min-h-[38px] px-4 py-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>
                                {savingDiag ? 'Menyimpan...' : 'Simpan Diagnosa'}
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-600">
                          Pasien belum memiliki riwayat kunjungan. Klik{' '}
                          <strong>+ Daftarkan Antrian</strong> di atas dahulu.
                        </p>
                      )}
                    </form>
                  )}

                  {/* ICD-10 & SATUSEHAT Sync Table */}
                  {loadingVisits ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Memuat riwayat diagnosa ICD-10...
                    </p>
                  ) : visits.length === 0 ? (
                    <div className="py-8 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                      Belum ada riwayat diagnosa ICD-10 untuk pasien ini.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                        {paginatedIcd10Visits.map((v) => {
                          const isSynced = v.satusehatStatus === 'synced';
                          const isSyncingThis = syncingVisitId === v.id;
                          const diagLabel = v.icd10Code
                            ? `${v.icd10Code} - ${v.icd10Name || v.doctorDiagnosis || v.complaint}`
                            : v.doctorDiagnosis || `Keluhan: ${v.complaint}`;
                          const secList = Array.isArray(v.secondaryDiagnoses)
                            ? v.secondaryDiagnoses
                            : [];

                          const visitDoctorLabel =
                            v.doctorName?.trim() ||
                            (v.icd10Code ||
                            v.doctorDiagnosis ||
                            v.doctorExaminedAt
                              ? clinicProfile.clinicName || CLINIC_NAME
                              : '—');

                          return (
                            <div
                              key={v.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/70 transition-colors text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-slate-900 truncate">
                                  {diagLabel}
                                </p>
                                {secList.length > 0 && (
                                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                    Penyerta:{' '}
                                    {secList.map((s) => `${s.code} (${s.name})`).join(' · ')}
                                  </p>
                                )}
                                <p className="text-[11px] text-slate-500 mt-0.5 sm:hidden">
                                  {visitDoctorLabel} ·{' '}
                                  {formatShortWibDateTime(
                                    v.doctorExaminedAt || v.createdAt,
                                    v.sessionDate
                                  )}
                                </p>
                              </div>

                              <div className="hidden sm:block text-slate-600 shrink-0 w-36 truncate">
                                {visitDoctorLabel}
                              </div>

                              <div className="hidden sm:block font-mono text-[11px] text-slate-500 tabular-nums shrink-0 w-32">
                                {formatShortWibDateTime(
                                  v.doctorExaminedAt || v.createdAt,
                                  v.sessionDate
                                )}
                              </div>

                              <div className="shrink-0 no-print">
                                {isSynced ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const targetIdx = visits.findIndex(
                                        (item) => item.id === v.id
                                      );
                                      if (targetIdx >= 0) {
                                        setSatusehatPage(
                                          Math.floor(
                                            targetIdx / SATUSEHAT_PAGE_SIZE
                                          ) + 1
                                        );
                                      }
                                      setDossierTab('satusehat');
                                      setExpandedFhirVisitId(v.id);
                                    }}
                                    title="Lihat detail bundle FHIR SATUSEHAT Sandbox"
                                    className="min-h-[32px] px-2.5 py-1 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-800 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Synced (SATUSEHAT)</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isSyncingThis || syncingAll}
                                    onClick={() => void handleSyncVisitSatusehat(v)}
                                    title="Sinkronkan kunjungan ini ke SATUSEHAT Sandbox (cek NIK KTP)"
                                    className="min-h-[32px] px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
                                  >
                                    <RefreshCw
                                      className={`w-3.5 h-3.5 ${
                                        isSyncingThis ? 'animate-spin' : ''
                                      }`}
                                    />
                                    <span>
                                      {isSyncingThis
                                        ? 'Sync Sandbox...'
                                        : 'Pending Sync'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {renderDossierPagination(
                        safeIcd10Page,
                        totalIcd10Pages,
                        visits.length,
                        ICD10_PAGE_SIZE,
                        'diagnosa',
                        setIcd10Page
                      )}
                    </div>
                  )}

                  {/* Latest SOAP 1-line clinical preview (matching bottom bar of screenshot) */}
                  {latestSummaryVisit && (
                    <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-xs text-slate-700 leading-relaxed">
                      <span className="font-bold text-slate-900">S:</span>{' '}
                      {latestSummaryVisit.anamnesis ||
                        latestSummaryVisit.complaint}{' '}
                      <span className="font-bold text-slate-900 ml-2">O:</span>{' '}
                      {[
                        latestSummaryVisit.bloodPressure
                          ? `TD ${latestSummaryVisit.bloodPressure}`
                          : '',
                        latestSummaryVisit.bloodSugar
                          ? `GDS ${latestSummaryVisit.bloodSugar} mg/dL`
                          : '',
                        latestSummaryVisit.bodyTemperature
                          ? `Suhu ${latestSummaryVisit.bodyTemperature}°C`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(', ') || '—'}{' '}
                      <span className="font-bold text-slate-900 ml-2">A:</span>{' '}
                      {latestSummaryVisit.doctorDiagnosis ||
                        latestSummaryVisit.icd10Name ||
                        '—'}{' '}
                      <span className="font-bold text-slate-900 ml-2">P:</span>{' '}
                      {latestSummaryVisit.prescription ||
                        latestSummaryVisit.medicalAction ||
                        '—'}
                    </div>
                  )}
                </div>
              )}

              {/* SUB-TAB 2: RINGKASAN & SOAP LENGKAP */}
              {dossierTab === 'soap' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="text-sm lg:text-base font-bold text-slate-900">
                      Riwayat Kunjungan &amp; Catatan SOAP
                    </h5>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {visits.length} kunjungan tercatat
                    </span>
                  </div>

                  {loadingVisits ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Memuat riwayat kunjungan SOAP...
                    </p>
                  ) : visits.length === 0 ? (
                    <div className="py-8 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                      Belum ada catatan kunjungan pemeriksaan untuk pasien ini.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {paginatedSoapVisits.map((v, idx) => {
                        const globalIdx =
                          (safeSoapPage - 1) * SOAP_PAGE_SIZE + idx;
                        const bmi = calculateBmi(v.weightKg, v.heightCm);
                        const isSynced = v.satusehatStatus === 'synced';
                        const isSoapOpen = Boolean(expandedSoapIds[v.id]);
                        const visitDoctorLabel =
                          v.doctorName?.trim() ||
                          (v.icd10Code ||
                          v.doctorDiagnosis ||
                          v.doctorExaminedAt
                            ? clinicProfile.clinicName || CLINIC_NAME
                            : '');
                        const summaryLine = v.icd10Code
                          ? `[${v.icd10Code}] ${v.doctorDiagnosis || v.icd10Name || v.complaint}`
                          : v.doctorDiagnosis || v.complaint;

                        return (
                          <article
                            key={v.id}
                            className={`border rounded-xl bg-white overflow-hidden transition-colors ${
                              isSoapOpen
                                ? 'border-teal-200'
                                : 'border-slate-200'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2 px-4 py-3.5 lg:px-5 bg-slate-50/50 hover:bg-slate-50 transition-colors">
                              <button
                                type="button"
                                aria-expanded={isSoapOpen}
                                onClick={() =>
                                  setExpandedSoapIds((prev) => ({
                                    ...prev,
                                    [v.id]: !prev[v.id],
                                  }))
                                }
                                className="flex-1 min-w-0 text-left flex items-start justify-between gap-3 cursor-pointer"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-bold text-slate-900">
                                      {formatSessionDateShort(v.sessionDate)}
                                    </span>
                                    {globalIdx === 0 && (
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800">
                                        Terbaru
                                      </span>
                                    )}
                                    <span className="font-mono text-[11px] font-semibold text-slate-600">
                                      Antrian No.{' '}
                                      {formatQueueNumber(v.queueNumber)}
                                    </span>
                                    <span className="text-[11px] text-slate-400">
                                      · {formatDateTimeWib(v.createdAt)}
                                    </span>
                                    {visitDoctorLabel && (
                                      <span className="text-[11px] font-medium text-teal-800">
                                        · Dokter: {visitDoctorLabel}
                                        {v.doctorSip ? ` (SIP ${v.doctorSip})` : ''}
                                      </span>
                                    )}
                                  </div>
                                  {!isSoapOpen && (
                                    <p className="text-xs text-slate-600 truncate">
                                      {summaryLine}
                                    </p>
                                  )}
                                </div>
                                <ChevronDown
                                  className={`w-4 h-4 text-slate-400 shrink-0 mt-0.5 transition-transform duration-200 ${
                                    isSoapOpen ? 'rotate-180 text-teal-700' : ''
                                  }`}
                                />
                              </button>

                              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                                <span
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${statusClasses[v.status]}`}
                                >
                                  {statusLabels[v.status]}
                                </span>
                                {v.isLocked ? (
                                  <span
                                    title={`Dikunci oleh ${v.lockedByName || 'Petugas'} (${formatDateTimeWib(v.lockedAt ?? null)})`}
                                    className="text-[11px] font-semibold px-2 py-0.5 rounded-md border bg-amber-50 border-amber-300 text-amber-900 inline-flex items-center gap-1"
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span>Terkunci</span>
                                  </span>
                                ) : (
                                  canEditEmr && (
                                    <button
                                      type="button"
                                      disabled={lockingVisitId === v.id}
                                      onClick={() => void handleLockVisit(v)}
                                      title="Kunci permanen catatan medis kunjungan ini agar tidak dapat diubah lagi"
                                      className="no-print text-[11px] font-semibold px-2 py-0.5 rounded-md border bg-white hover:bg-amber-50 border-slate-300 hover:border-amber-300 text-slate-700 hover:text-amber-900 inline-flex items-center gap-1"
                                    >
                                      <Lock className="w-3 h-3" />
                                      <span>
                                        {lockingVisitId === v.id ? 'Mengunci...' : 'Kunci RM'}
                                      </span>
                                    </button>
                                  )
                                )}
                                {isSynced ? (
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md border bg-teal-50 border-teal-200 text-teal-800 inline-flex items-center gap-1">
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span className="hidden sm:inline">
                                      SATUSEHAT Sandbox
                                    </span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={syncingVisitId === v.id}
                                    onClick={() =>
                                      void handleSyncVisitSatusehat(v)
                                    }
                                    className="no-print text-[11px] font-semibold px-2 py-0.5 rounded-md border bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900 inline-flex items-center gap-1"
                                  >
                                    <CloudUpload className="w-3 h-3" />
                                    <span className="hidden sm:inline">
                                      {syncingVisitId === v.id
                                        ? 'Syncing...'
                                        : 'Sync SATUSEHAT'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>

                            <div
                              className={
                                isSoapOpen
                                  ? 'px-4 pb-4 pt-3 lg:px-5 lg:pb-5 border-t border-slate-100 grid grid-cols-1 gap-2 text-xs lg:text-[13px] leading-relaxed'
                                  : 'hidden print:grid print:px-4 print:pb-4 print:pt-3 print:border-t print:border-slate-100 grid-cols-1 gap-2 text-xs leading-relaxed'
                              }
                            >
                              <div>
                                <span className="font-bold text-slate-800">
                                  S (Subjective):{' '}
                                </span>
                                <span className="text-slate-700">
                                  {v.complaint}
                                </span>
                                {v.anamnesis && (
                                  <p className="text-slate-600 mt-0.5">
                                    Anamnesis: {v.anamnesis}
                                  </p>
                                )}
                              </div>

                              <div>
                                <span className="font-bold text-slate-800">
                                  O (Objective):{' '}
                                </span>
                                <span className="font-mono text-slate-800 tabular-nums">
                                  {[
                                    v.bloodPressure
                                      ? `TD ${v.bloodPressure} mmHg`
                                      : '',
                                    v.bodyTemperature
                                      ? `Suhu ${v.bodyTemperature}°C`
                                      : '',
                                    v.heartRate ? `Nadi ${v.heartRate}x/m` : '',
                                    v.respiratoryRate
                                      ? `RR ${v.respiratoryRate}x/m`
                                      : '',
                                    v.spo2 ? `SpO2 ${v.spo2}%` : '',
                                    v.bloodSugar
                                      ? `GDS ${v.bloodSugar} mg/dL`
                                      : '',
                                    v.weightKg ? `BB ${v.weightKg}kg` : '',
                                    v.heightCm ? `TB ${v.heightCm}cm` : '',
                                    bmi
                                      ? `IMT ${bmi.bmi} (${bmi.category})`
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || 'Belum ada data tanda vital'}
                                </span>
                                {v.examinationNote && (
                                  <p className="text-slate-600 mt-0.5">
                                    Pemeriksaan fisik: {v.examinationNote}
                                  </p>
                                )}
                              </div>

                              {(v.icd10Code || v.doctorDiagnosis) && (
                                <div className="space-y-0.5">
                                  <div>
                                    <span className="font-bold text-teal-900">
                                      A (Assessment):{' '}
                                    </span>
                                    {v.icd10Code && (
                                      <span className="font-mono font-semibold text-teal-800 mr-1">
                                        [{v.icd10Code}]
                                      </span>
                                    )}
                                    <span className="text-slate-800">
                                      {v.doctorDiagnosis || v.icd10Name}
                                    </span>
                                    {visitDoctorLabel && (
                                      <span className="text-slate-500 ml-1.5">
                                        — Dokter: {visitDoctorLabel}
                                        {v.doctorSip ? ` (SIP: ${v.doctorSip})` : ''}
                                      </span>
                                    )}
                                  </div>
                                  {Array.isArray(v.secondaryDiagnoses) &&
                                    v.secondaryDiagnoses.length > 0 && (
                                      <p className="text-slate-600">
                                        Diagnosa Penyerta:{' '}
                                        {v.secondaryDiagnoses
                                          .map((s) => `[${s.code}] ${s.name}`)
                                          .join(' · ')}
                                      </p>
                                    )}
                                </div>
                              )}

                              {(v.medicalAction ||
                                v.prescription ||
                                v.followUpNote) && (
                                <div className="space-y-0.5">
                                  <span className="font-bold text-teal-900">
                                    P (Plan):{' '}
                                  </span>
                                  {v.medicalAction && (
                                    <p className="text-slate-700">
                                      Tindakan: {v.medicalAction}
                                    </p>
                                  )}
                                  {v.prescription && (
                                    <p className="text-slate-800">
                                      Resep: {v.prescription}
                                    </p>
                                  )}
                                  {v.followUpNote && (
                                    <p className="text-slate-600">
                                      Edukasi: {v.followUpNote}
                                    </p>
                                  )}
                                </div>
                              )}

                              {v.totalPayment !== null &&
                                v.totalPayment !== undefined && (
                                  <p className="text-emerald-800 font-medium pt-1 border-t border-slate-100">
                                    Apotek: {formatRupiah(v.totalPayment)}
                                    {v.paymentStatus === 'paid'
                                      ? ' (Lunas)'
                                      : ''}
                                    {v.pharmacyNote
                                      ? ` · ${v.pharmacyNote}`
                                      : ''}
                                  </p>
                                )}

                              {v.isLocked && (
                                <p className="text-[11px] font-medium text-amber-900 bg-amber-50/80 border border-amber-200 rounded-lg px-2.5 py-1.5 inline-flex items-center gap-1.5">
                                  <Lock className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    Terkunci permanen oleh {v.lockedByName || 'Petugas'} ·{' '}
                                    {formatDateTimeWib(v.lockedAt ?? null)}
                                  </span>
                                </p>
                              )}

                              <div className="no-print pt-1 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLetterModalTarget({ visit: v, type: 'sick' })
                                  }
                                  className="min-h-[32px] px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1"
                                >
                                  <FileCheck2 className="w-3.5 h-3.5 text-teal-700" />
                                  <span>Surat Sakit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLetterModalTarget({ visit: v, type: 'referral' })
                                  }
                                  className="min-h-[32px] px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1"
                                >
                                  <FileText className="w-3.5 h-3.5 text-indigo-700" />
                                  <span>Surat Rujukan</span>
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                      {renderDossierPagination(
                        safeSoapPage,
                        totalSoapPages,
                        visits.length,
                        SOAP_PAGE_SIZE,
                        'kunjungan SOAP',
                        setSoapPage
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* SUB-TAB 3: RIWAYAT SATUSEHAT (EKSTERNAL - SANDBOX MODE) */}
              {dossierTab === 'satusehat' && (
                <div className="space-y-4">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h5 className="text-sm font-bold text-slate-900">
                          Integrasi SATUSEHAT Kemenkes · Mode Sandbox
                        </h5>
                        <p className="text-xs text-slate-500 font-mono mt-0.5">
                          api-satusehat-stg.dto.kemkes.go.id/fhir-r4/v1
                        </p>
                      </div>
                      {canSyncSatusehat && visits.length > 0 && (
                        <button
                          type="button"
                          disabled={syncingAll}
                          onClick={() => void handleSyncAllPendingSatusehat()}
                          className="min-h-[38px] px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <CloudUpload className="w-4 h-4" />
                          <span>
                            {syncingAll
                              ? 'Menyinkronkan...'
                              : `Sync Semua Pending (${pendingVisitsCount})`}
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200/80 text-xs">
                      <div>
                        <span className="text-slate-500 block">
                          Validasi NIK KTP
                        </span>
                        {nikCheckCurrent.valid ? (
                          <span className="font-mono font-bold text-teal-800">
                            ✓ {nikCheckCurrent.cleanNik} (Valid)
                          </span>
                        ) : (
                          <span className="font-semibold text-amber-700">
                            NIK belum lengkap (wajib 16 digit)
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="text-slate-500 block">
                          IHS Number (Sandbox)
                        </span>
                        <span className="font-mono font-semibold text-slate-900">
                          {selectedPatient.satusehatIhsNumber ||
                            (nikCheckCurrent.valid
                              ? `${deriveSandboxIhsNumber(nikCheckCurrent.cleanNik)} (siap)`
                              : '—')}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">
                          Status Pengiriman
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {syncedVisitsCount} tersinkron · {pendingVisitsCount}{' '}
                          pending
                        </span>
                      </div>
                    </div>
                  </div>

                  {visits.length === 0 ? (
                    <div className="py-8 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                      Belum ada riwayat kunjungan untuk dikirim ke SATUSEHAT.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {paginatedSatusehatVisits.map((v) => {
                        const isSynced = v.satusehatStatus === 'synced';
                        const isExpanded = expandedFhirVisitId === v.id;
                        const previewBundle = isExpanded
                          ? buildSatusehatFhirBundle(
                              selectedPatient,
                              v,
                              v.satusehatIhsNumber ||
                                (nikCheckCurrent.valid
                                  ? deriveSandboxIhsNumber(
                                      nikCheckCurrent.cleanNik
                                    )
                                  : 'P100-BELUM-VALID'),
                              v.satusehatEncounterId || `enc-sbx-${v.id}`,
                              v.satusehatConditionId || `cond-sbx-${v.id}`,
                              clinicProfile.clinicName
                            )
                          : null;

                        return (
                          <div
                            key={v.id}
                            className="border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="font-bold text-slate-900">
                                  {formatSessionDateShort(v.sessionDate)} · No.{' '}
                                  {formatQueueNumber(v.queueNumber)}
                                </p>
                                <p className="text-slate-600 mt-0.5">
                                  {v.icd10Code
                                    ? `${v.icd10Code} - ${v.icd10Name || v.doctorDiagnosis}`
                                    : v.doctorDiagnosis || v.complaint}
                                </p>
                              </div>

                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedFhirVisitId(
                                      isExpanded ? null : v.id
                                    )
                                  }
                                  className="min-h-[32px] px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg inline-flex items-center gap-1"
                                >
                                  <FileCode2 className="w-3.5 h-3.5" />
                                  <span>
                                    {isExpanded
                                      ? 'Tutup FHIR JSON'
                                      : 'Lihat FHIR R4'}
                                  </span>
                                </button>

                                {isSynced ? (
                                  <span className="min-h-[32px] px-2.5 py-1 bg-teal-50 border border-teal-200 text-teal-800 font-semibold rounded-lg inline-flex items-center gap-1">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Synced (Sandbox)</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={syncingVisitId === v.id}
                                    onClick={() =>
                                      void handleSyncVisitSatusehat(v)
                                    }
                                    className="min-h-[32px] px-3 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-semibold rounded-lg inline-flex items-center gap-1"
                                  >
                                    <RefreshCw
                                      className={`w-3.5 h-3.5 ${
                                        syncingVisitId === v.id
                                          ? 'animate-spin'
                                          : ''
                                      }`}
                                    />
                                    <span>Sync Sekarang</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {isSynced && (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-[11px] font-mono text-slate-600">
                                <span>
                                  Encounter: {v.satusehatEncounterId || '—'}
                                </span>
                                <span>
                                  Condition: {v.satusehatConditionId || '—'}
                                </span>
                                <span>
                                  Sync:{' '}
                                  {formatDateTimeWib(v.satusehatSyncedAt ?? null)}
                                </span>
                              </div>
                            )}

                            {isExpanded && previewBundle && (
                              <pre className="bg-slate-900 text-slate-100 p-3 rounded-lg overflow-x-auto text-[11px] font-mono leading-relaxed max-h-64">
                                {JSON.stringify(previewBundle, null, 2)}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                      {renderDossierPagination(
                        safeSatusehatPage,
                        totalSatusehatPages,
                        visits.length,
                        SATUSEHAT_PAGE_SIZE,
                        'riwayat SATUSEHAT',
                        setSatusehatPage
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* SUB-TAB 4: JEJAK AUDIT PERUBAHAN REKAM MEDIS */}
              {dossierTab === 'audit' && (
                <div className="space-y-3 no-print">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h5 className="text-sm lg:text-base font-bold text-slate-900">
                        Jejak Audit Rekam Medis (Audit Trail)
                      </h5>
                      <p className="text-xs text-slate-500">
                        Riwayat otomatis &amp; permanen setiap perubahan data medis pasien ini (tidak dapat dihapus/diubah).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingAuditLogs}
                      onClick={() => void loadPatientAuditLogs(selectedPatient.phone)}
                      className="min-h-[34px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${loadingAuditLogs ? 'animate-spin' : ''}`}
                      />
                      <span>Muat Ulang Log</span>
                    </button>
                  </div>

                  {loadingAuditLogs ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Memuat jejak audit perubahan RM...
                    </p>
                  ) : auditLogs.length === 0 ? (
                    <div className="py-8 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500 space-y-1">
                      <History className="w-7 h-7 text-slate-300 mx-auto" />
                      <p className="font-semibold text-slate-700">
                        Belum ada riwayat log audit untuk pasien ini.
                      </p>
                      <p>
                        Setiap pemeriksaan suster/dokter, penguncian RM, sinkronisasi SATUSEHAT, dan penerbitan surat akan tercatat otomatis di sini.
                      </p>
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                      {auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="px-4 py-3 text-xs space-y-1.5 hover:bg-slate-50/70 transition-colors"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                                  AUDIT_ACTION_CLASSES[log.action] ||
                                  'bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                              >
                                {AUDIT_ACTION_LABELS[log.action] || log.action}
                              </span>
                              <span className="font-semibold text-slate-900">
                                {log.actorName}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                ({STAFF_ROLE_LABELS[log.actorRole] || log.actorRole})
                              </span>
                            </div>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatDateTimeWib(log.createdAt)}
                            </span>
                          </div>
                          <p className="text-slate-700 leading-relaxed">{log.summary}</p>
                          {log.changedFields.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {log.changedFields.map((field) => (
                                <span
                                  key={field}
                                  className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200"
                                >
                                  {field}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <MedicalLetterModal
        open={Boolean(letterModalTarget)}
        initialType={letterModalTarget?.type ?? 'sick'}
        visit={letterModalTarget?.visit ?? null}
        patientProfile={selectedPatient}
        clinicProfile={clinicProfile}
        currentDoctorName={currentStaffName || clinicProfile.clinicName || CLINIC_NAME}
        currentDoctorSip={currentSipNumber}
        actorUid={currentStaffUid}
        actorName={currentStaffName || clinicProfile.clinicName || CLINIC_NAME}
        actorRole={staffRole}
        onClose={() => setLetterModalTarget(null)}
        onAuditLogged={() => {
          if (selectedPatient) {
            void loadPatientAuditLogs(selectedPatient.phone);
          }
        }}
      />
    </div>
  );
}
