import { CLINIC_NAME } from '../constants/panceng';
import type { PatientEmrProfile, PatientRegistration } from '../types/queue';

export interface SatusehatNikCheckResult {
  valid: boolean;
  cleanNik: string;
  message?: string;
}

export interface SatusehatSandboxSyncResult {
  ihsNumber: string;
  encounterId: string;
  conditionId: string;
  syncedAtIso: string;
  endpointUrl: string;
  fhirBundle: Record<string, unknown>;
}

/**
 * Validates whether a patient has a complete 16-digit Indonesian NIK before
 * attempting SATUSEHAT synchronization.
 */
export function validateNikForSatusehat(nik?: string): SatusehatNikCheckResult {
  const cleanNik = (nik || '').replace(/\D/g, '').trim();
  if (!cleanNik) {
    return {
      valid: false,
      cleanNik: '',
      message:
        'NIK KTP pasien belum ada. Lengkapi dulu data pasien NIK (16 digit) di Edit Biodata sebelum melakukan sinkronisasi ke SATUSEHAT.',
    };
  }
  if (!/^\d{16}$/.test(cleanNik)) {
    return {
      valid: false,
      cleanNik,
      message: `NIK pasien baru ${cleanNik.length} digit. Lengkapi dulu data pasien NIK hingga 16 digit yang valid sebelum sync ke SATUSEHAT.`,
    };
  }
  return {
    valid: true,
    cleanNik,
  };
}

function stableHashDigits(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return String(Math.abs(hash >>> 0)).padStart(9, '0').slice(0, 9);
}

/**
 * Generates a deterministic SATUSEHAT Sandbox Patient IHS number from a valid 16-digit NIK.
 */
export function deriveSandboxIhsNumber(cleanNik: string): string {
  return `P100${stableHashDigits(cleanNik)}`;
}

/**
 * Builds an inspectable Kemenkes SATUSEHAT FHIR R4 Sandbox Bundle for a patient visit.
 */
export function buildSatusehatFhirBundle(
  patient: PatientEmrProfile,
  visit: PatientRegistration,
  ihsNumber: string,
  encounterId: string,
  conditionId: string,
  clinicName?: string
): Record<string, unknown> {
  const activeClinicName = clinicName?.trim() || CLINIC_NAME;
  const visitStartIso = visit.createdAt
    ? visit.createdAt.toISOString()
    : `${visit.sessionDate}T08:00:00+07:00`;
  const visitEndIso = visit.doctorExaminedAt
    ? visit.doctorExaminedAt.toISOString()
    : new Date().toISOString();

  const icdCode = (visit.icd10Code || 'Z00.0').trim();
  const icdDisplay = (
    visit.icd10DisplayEn ||
    visit.icd10Name ||
    visit.doctorDiagnosis ||
    visit.complaint ||
    'General medical examination'
  ).trim();

  const entries: Array<Record<string, unknown>> = [
    {
      fullUrl: `urn:uuid:${encounterId}`,
      resource: {
        resourceType: 'Encounter',
        id: encounterId,
        status: 'finished',
        class: {
          system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
          code: 'AMB',
          display: 'ambulatory',
        },
        subject: {
          reference: `Patient/${ihsNumber}`,
          display: patient.patientName,
        },
        participant: [
          {
            individual: {
              reference: `Practitioner/${visit.doctorUid || 'N10000001'}`,
              display: visit.doctorName || activeClinicName,
            },
          },
        ],
        period: {
          start: visitStartIso,
          end: visitEndIso,
        },
        serviceProvider: {
          reference: 'Organization/SBX-KLINIK-CUSTOM',
          display: activeClinicName,
        },
      },
      request: {
        method: 'POST',
        url: 'Encounter',
      },
    },
    {
      fullUrl: `urn:uuid:${conditionId}`,
      resource: {
        resourceType: 'Condition',
        id: conditionId,
        clinicalStatus: {
          coding: [
            {
              system:
                'http://terminology.hl7.org/CodeSystem/condition-clinical',
              code: 'active',
              display: 'Active',
            },
          ],
        },
        category: [
          {
            coding: [
              {
                system:
                  'http://terminology.hl7.org/CodeSystem/condition-category',
                code: 'encounter-diagnosis',
                display: 'Encounter Diagnosis',
              },
            ],
          },
        ],
        code: {
          coding: [
            {
              system: 'http://hl7.org/fhir/sid/icd-10',
              code: icdCode,
              display: icdDisplay,
            },
          ],
        },
        subject: {
          reference: `Patient/${ihsNumber}`,
          display: patient.patientName,
        },
        encounter: {
          reference: `Encounter/${encounterId}`,
        },
      },
      request: {
        method: 'POST',
        url: 'Condition',
      },
    },
  ];

  if (Array.isArray(visit.secondaryDiagnoses) && visit.secondaryDiagnoses.length > 0) {
    visit.secondaryDiagnoses.slice(0, 5).forEach((sec, idx) => {
      const secCode = (sec.code || '').trim();
      if (!secCode) return;
      const secConditionId = `${conditionId}-sec-${idx + 1}`;
      entries.push({
        fullUrl: `urn:uuid:${secConditionId}`,
        resource: {
          resourceType: 'Condition',
          id: secConditionId,
          clinicalStatus: {
            coding: [
              {
                system:
                  'http://terminology.hl7.org/CodeSystem/condition-clinical',
                code: 'active',
                display: 'Active',
              },
            ],
          },
          category: [
            {
              coding: [
                {
                  system:
                    'http://terminology.hl7.org/CodeSystem/condition-category',
                  code: 'encounter-diagnosis',
                  display: 'Encounter Diagnosis',
                },
              ],
            },
          ],
          code: {
            coding: [
              {
                system: 'http://hl7.org/fhir/sid/icd-10',
                code: secCode,
                display: (sec.displayEn || sec.name || secCode).trim(),
              },
            ],
          },
          subject: {
            reference: `Patient/${ihsNumber}`,
            display: patient.patientName,
          },
          encounter: {
            reference: `Encounter/${encounterId}`,
          },
        },
        request: {
          method: 'POST',
          url: 'Condition',
        },
      });
    });
  }

  if (visit.bodyTemperature?.trim()) {
    const tempVal = Number.parseFloat(visit.bodyTemperature.replace(',', '.'));
    if (!Number.isNaN(tempVal)) {
      entries.push({
        fullUrl: `urn:uuid:obs-temp-${visit.id}`,
        resource: {
          resourceType: 'Observation',
          status: 'final',
          category: [
            {
              coding: [
                {
                  system:
                    'http://terminology.hl7.org/CodeSystem/observation-category',
                  code: 'vital-signs',
                  display: 'Vital Signs',
                },
              ],
            },
          ],
          code: {
            coding: [
              {
                system: 'http://loinc.org',
                code: '8310-5',
                display: 'Body temperature',
              },
            ],
          },
          subject: { reference: `Patient/${ihsNumber}` },
          encounter: { reference: `Encounter/${encounterId}` },
          valueQuantity: {
            value: tempVal,
            unit: 'C',
            system: 'http://unitsofmeasure.org',
            code: 'Cel',
          },
        },
        request: {
          method: 'POST',
          url: 'Observation',
        },
      });
    }
  }

  return {
    resourceType: 'Bundle',
    type: 'transaction',
    meta: {
      tag: [
        {
          system: 'https://fhir.kemkes.go.id/id/sandbox-mode',
          code: 'SANDBOX',
          display: 'SATUSEHAT Sandbox Simulation',
        },
      ],
    },
    entry: entries,
  };
}

/**
 * Simulates a Kemenkes SATUSEHAT FHIR R4 Sandbox sync after validating patient's 16-digit NIK.
 */
export async function syncVisitToSatusehatSandbox(
  patient: PatientEmrProfile,
  visit: PatientRegistration,
  clinicName?: string
): Promise<SatusehatSandboxSyncResult> {
  const nikCheck = validateNikForSatusehat(patient.nik);
  if (!nikCheck.valid) {
    throw new Error(nikCheck.message || 'NIK KTP pasien belum lengkap.');
  }

  // Realistic sandbox round-trip delay
  await new Promise((resolve) => window.setTimeout(resolve, 450));

  const ihsNumber =
    patient.satusehatIhsNumber?.trim() || deriveSandboxIhsNumber(nikCheck.cleanNik);
  const suffix = stableHashDigits(`${visit.id}:${nikCheck.cleanNik}`).slice(0, 6);
  const encounterId = `enc-sbx-${visit.sessionDate.replace(/-/g, '')}-${visit.queueNumber}-${suffix}`;
  const conditionId = `cond-sbx-${visit.sessionDate.replace(/-/g, '')}-${visit.queueNumber}-${suffix}`;
  const syncedAtIso = new Date().toISOString();

  const fhirBundle = buildSatusehatFhirBundle(
    patient,
    visit,
    ihsNumber,
    encounterId,
    conditionId,
    clinicName
  );

  return {
    ihsNumber,
    encounterId,
    conditionId,
    syncedAtIso,
    endpointUrl: 'https://api-satusehat-stg.dto.kemkes.go.id/fhir-r4/v1',
    fhirBundle,
  };
}
