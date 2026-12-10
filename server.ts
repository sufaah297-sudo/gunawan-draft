import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();

interface FirebaseAppletConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string {
  try {
    const configPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
      if (parsed.projectId && typeof parsed.projectId === 'string') {
        return parsed.projectId.trim();
      }
    }
  } catch (err) {
    console.warn('Gagal membaca firebase-applet-config.json:', err);
  }
  return (process.env.FIREBASE_PROJECT_ID || '').trim();
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Gagal mengambil sertifikat verifikasi token (${resp.status}).`);
  }

  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = now + Math.max(60, maxAgeSeconds) * 1000;
  return cachedCerts;
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Format token otentikasi tidak valid.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Algoritma atau KID token tidak didukung.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sesi login telah berakhir. Silakan muat ulang halaman.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Waktu penerbitan token tidak valid.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Identitas pengguna pada token tidak valid.');
  }

  if (FIREBASE_PROJECT_ID) {
    if (payload.aud !== FIREBASE_PROJECT_ID) {
      throw new Error('Token tidak sesuai dengan proyek aplikasi.');
    }
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      throw new Error('Penerbit token tidak sesuai.');
    }
  }

  const certs = await getGooglePublicCerts();
  const pem = certs[header.kid];
  if (!pem) {
    throw new Error('Sertifikat verifikasi token tidak ditemukan.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureBuf = decodeBase64Url(signatureB64);

  if (!verifier.verify(pem, signatureBuf)) {
    throw new Error('Tanda tangan token otentikasi tidak valid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function clampStr(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

interface RawIcd10DiskEntry {
  c: string;
  n: string;
  e: string;
  k: string;
  a?: string;
}

interface IndexedIcd10Entry {
  code: string;
  name: string;
  displayEn: string;
  category: string;
  isNonSpecific: boolean;
  codeLower: string;
  nameLower: string;
  searchLower: string;
}

let cachedIcd10Catalog: IndexedIcd10Entry[] | null = null;
let cachedIcd10Categories: string[] = [];

function getIcd10MasterCatalog(): {
  entries: IndexedIcd10Entry[];
  categories: string[];
} {
  if (cachedIcd10Catalog) {
    return { entries: cachedIcd10Catalog, categories: cachedIcd10Categories };
  }

  try {
    const filePath = path.resolve(ROOT_DIR, 'data', 'icd10-kemenkes.json');
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as RawIcd10DiskEntry[];
      const catSet = new Set<string>();
      cachedIcd10Catalog = parsed.map((row) => {
        const code = String(row.c || '').trim().toUpperCase();
        const name = String(row.n || '').trim();
        const displayEn = String(row.e || row.n || '').trim();
        const category = String(row.k || 'Lainnya').trim();
        const alt = row.a ? String(row.a).trim() : '';
        catSet.add(category);
        return {
          code,
          name,
          displayEn,
          category,
          isNonSpecific: code.endsWith('.9') || code.length === 3,
          codeLower: code.toLowerCase(),
          nameLower: name.toLowerCase(),
          searchLower: `${code} ${name} ${displayEn} ${alt} ${category}`.toLowerCase(),
        };
      });
      cachedIcd10Categories = Array.from(catSet);
      return { entries: cachedIcd10Catalog, categories: cachedIcd10Categories };
    }
  } catch (err) {
    console.warn('Gagal memuat master data ICD-10 Kemenkes:', err);
  }

  cachedIcd10Catalog = [];
  cachedIcd10Categories = [];
  return { entries: cachedIcd10Catalog, categories: cachedIcd10Categories };
}

interface IncomingPatientContext {
  rmNumber?: unknown;
  patientName?: unknown;
  gender?: unknown;
  ageYears?: unknown;
  bloodType?: unknown;
  allergies?: unknown;
  chronicConditions?: unknown;
  insuranceType?: unknown;
}

interface IncomingVisitContext {
  sessionDate?: unknown;
  queueNumber?: unknown;
  status?: unknown;
  complaint?: unknown;
  anamnesis?: unknown;
  bloodPressure?: unknown;
  bodyTemperature?: unknown;
  bloodSugar?: unknown;
  heartRate?: unknown;
  respiratoryRate?: unknown;
  spo2?: unknown;
  weightKg?: unknown;
  heightCm?: unknown;
  examinationNote?: unknown;
  icd10Code?: unknown;
  icd10Name?: unknown;
  doctorDiagnosis?: unknown;
  medicalAction?: unknown;
  prescription?: unknown;
  followUpNote?: unknown;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '120kb' }));

app.get('/api/icd10/search', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({
        error: 'Otentikasi petugas diperlukan untuk mencari katalog ICD-10.',
      });
      return;
    }

    try {
      await verifyFirebaseIdToken(token);
    } catch (authErr) {
      res.status(401).json({
        error:
          authErr instanceof Error
            ? authErr.message
            : 'Sesi otentikasi tidak valid. Silakan login ulang.',
      });
      return;
    }

    const q = clampStr(req.query.q, 80).toLowerCase();
    const categoryFilter = clampStr(req.query.category, 50);
    const rawLimit = Number.parseInt(String(req.query.limit || '30'), 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(60, rawLimit)) : 30;

    const { entries, categories } = getIcd10MasterCatalog();
    const pool =
      categoryFilter && categoryFilter !== 'Semua'
        ? entries.filter((item) => item.category === categoryFilter)
        : entries;

    if (!q) {
      res.json({
        items: pool.slice(0, limit).map((item) => ({
          code: item.code,
          name: item.name,
          displayEn: item.displayEn,
          category: item.category,
          isNonSpecific: item.isNonSpecific,
        })),
        totalMatches: pool.length,
        totalCatalogCount: entries.length,
        categories,
      });
      return;
    }

    const tokens = q.split(/\s+/).filter(Boolean).slice(0, 6);
    const exactMatches: IndexedIcd10Entry[] = [];
    const codePrefixMatches: IndexedIcd10Entry[] = [];
    const namePrefixMatches: IndexedIcd10Entry[] = [];
    const generalMatches: IndexedIcd10Entry[] = [];

    for (const item of pool) {
      if (!tokens.every((t) => item.searchLower.includes(t))) continue;

      if (item.codeLower === q) {
        exactMatches.push(item);
      } else if (item.codeLower.startsWith(q)) {
        codePrefixMatches.push(item);
      } else if (item.nameLower.startsWith(q)) {
        namePrefixMatches.push(item);
      } else {
        generalMatches.push(item);
      }
    }

    const combined = [
      ...exactMatches,
      ...codePrefixMatches,
      ...namePrefixMatches,
      ...generalMatches,
    ];

    res.json({
      items: combined.slice(0, limit).map((item) => ({
        code: item.code,
        name: item.name,
        displayEn: item.displayEn,
        category: item.category,
        isNonSpecific: item.isNonSpecific,
      })),
      totalMatches: combined.length,
      totalCatalogCount: entries.length,
      categories,
    });
  } catch (err) {
    console.error('ICD-10 search error:', err);
    res.status(500).json({ error: 'Gagal mencari katalog ICD-10 di server.' });
  }
});

app.post('/api/ai-diagnosis-analysis', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({
        error: 'Otentikasi petugas diperlukan untuk menjalankan analisa AI klinis.',
      });
      return;
    }

    try {
      await verifyFirebaseIdToken(token);
    } catch (authErr) {
      res.status(401).json({
        error:
          authErr instanceof Error
            ? authErr.message
            : 'Sesi otentikasi tidak valid. Silakan login ulang.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Layanan AI belum dikonfigurasi. Pastikan GEMINI_API_KEY telah diatur di Settings > Secrets.',
      });
      return;
    }

    const body = req.body as {
      patient?: IncomingPatientContext;
      visits?: IncomingVisitContext[];
      clinicalFocus?: unknown;
    };

    if (!body || typeof body !== 'object' || !body.patient || !Array.isArray(body.visits)) {
      res.status(400).json({
        error: 'Data profil pasien dan riwayat kunjungan tidak lengkap.',
      });
      return;
    }

    const sanitizedPatient = {
      rmNumber: clampStr(body.patient.rmNumber, 20),
      patientName: clampStr(body.patient.patientName, 80) || 'Pasien',
      gender: clampStr(body.patient.gender, 20),
      ageYears:
        typeof body.patient.ageYears === 'number' && Number.isFinite(body.patient.ageYears)
          ? Math.max(0, Math.min(130, Math.round(body.patient.ageYears)))
          : null,
      bloodType: clampStr(body.patient.bloodType, 10),
      allergies: clampStr(body.patient.allergies, 250) || 'Tidak ada catatan alergi',
      chronicConditions:
        clampStr(body.patient.chronicConditions, 250) || 'Tidak ada catatan penyakit kronis',
      insuranceType: clampStr(body.patient.insuranceType, 40),
    };

    const sanitizedVisits = body.visits.slice(0, 20).map((v) => ({
      sessionDate: clampStr(v?.sessionDate, 16),
      queueNumber:
        typeof v?.queueNumber === 'number' && Number.isFinite(v.queueNumber)
          ? v.queueNumber
          : undefined,
      status: clampStr(v?.status, 30),
      complaint: clampStr(v?.complaint, 300),
      anamnesis: clampStr(v?.anamnesis, 600),
      vitals: {
        bloodPressure: clampStr(v?.bloodPressure, 30),
        bodyTemperature: clampStr(v?.bodyTemperature, 20),
        bloodSugar: clampStr(v?.bloodSugar, 30),
        heartRate: clampStr(v?.heartRate, 15),
        respiratoryRate: clampStr(v?.respiratoryRate, 15),
        spo2: clampStr(v?.spo2, 10),
        weightKg: clampStr(v?.weightKg, 10),
        heightCm: clampStr(v?.heightCm, 10),
      },
      examinationNote: clampStr(v?.examinationNote, 500),
      icd10Code: clampStr(v?.icd10Code, 15),
      icd10Name: clampStr(v?.icd10Name, 150),
      doctorDiagnosis: clampStr(v?.doctorDiagnosis, 500),
      medicalAction: clampStr(v?.medicalAction, 300),
      prescription: clampStr(v?.prescription, 600),
      followUpNote: clampStr(v?.followUpNote, 400),
    }));

    if (sanitizedVisits.length === 0) {
      res.status(400).json({
        error: 'Pasien belum memiliki riwayat kunjungan untuk dianalisa.',
      });
      return;
    }

    const clinicalFocus = clampStr(body.clinicalFocus, 300);

    const promptPayload = {
      patientProfile: sanitizedPatient,
      chronologicalVisitsNewestFirst: sanitizedVisits,
      doctorAdditionalQuestion: clinicalFocus || null,
    };

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analisa riwayat rekam medis pasien berikut dan susun ringkasan pendukung keputusan klinis untuk dokter praktik umum:\n\n${JSON.stringify(promptPayload, null, 2)}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'Anda adalah asisten pendukung keputusan klinis (Clinical Decision Support) untuk dokter praktik umum di klinik Indonesia. Analisa secara objektif, ringkas, dan berbasis bukti berdasarkan riwayat keluhan, tanda vital serial, diagnosa ICD-10 terdahulu, resep obat, alergi obat, dan penyakit kronis pasien. Jangan pernah mengarang fakta klinis yang tidak ada pada data. Selalu perhatikan alergi pasien sebelum memberi catatan obat. Gunakan bahasa Indonesia medis yang profesional dan mudah dipindai dokter.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            clinicalSummary: {
              type: Type.STRING,
              description:
                'Ringkasan pola klinis pasien (2-4 kalimat) yang menyoroti perkembangan keluhan utama, kronisitas, dan respon terapi antar kunjungan.',
            },
            vitalTrends: {
              type: Type.ARRAY,
              description:
                'Observasi tren tanda vital dan gula darah dari kunjungan lama ke terbaru (maksimal 5 poin).',
              items: {
                type: Type.OBJECT,
                properties: {
                  parameter: {
                    type: Type.STRING,
                    description: 'Nama parameter seperti Tekanan Darah, Gula Darah Sewaktu, Suhu, SpO2, atau Berat Badan.',
                  },
                  observation: {
                    type: Type.STRING,
                    description: 'Perbandingan angka/tren singkat antar tanggal kunjungan.',
                  },
                  status: {
                    type: Type.STRING,
                    description: "Harus salah satu dari: 'normal', 'perlu_perhatian', atau 'waspada'.",
                  },
                },
                required: ['parameter', 'observation', 'status'],
              },
            },
            differentialDiagnoses: {
              type: Type.ARRAY,
              description:
                'Daftar 2 sampai 4 kandidat diagnosa atau diagnosa banding paling relevan beserta kode ICD-10 standar.',
              items: {
                type: Type.OBJECT,
                properties: {
                  icd10Code: {
                    type: Type.STRING,
                    description: 'Kode ICD-10 yang akurat, misalnya E11.9, I10, J06.9, K30.',
                  },
                  conditionName: {
                    type: Type.STRING,
                    description: 'Nama kondisi atau diagnosa dalam bahasa Indonesia/medis standar.',
                  },
                  likelihood: {
                    type: Type.STRING,
                    description: "Harus salah satu dari: 'Tinggi', 'Sedang', atau 'Pertimbangkan'.",
                  },
                  reasoning: {
                    type: Type.STRING,
                    description: 'Alasan klinis singkat merujuk pada gejala, TTV, atau riwayat kunjungan.',
                  },
                },
                required: ['icd10Code', 'conditionName', 'likelihood', 'reasoning'],
              },
            },
            drugSafetyAlerts: {
              type: Type.ARRAY,
              description:
                'Peringatan keamanan obat/alergi/kontraindikasi (maksimal 4 poin). Jika tidak ada alergi/risiko khusus, tulis catatan keamanan standar.',
              items: { type: Type.STRING },
            },
            recommendedWorkupAndPlan: {
              type: Type.ARRAY,
              description:
                'Saran pemeriksaan fisik terfokus, cek penunjang (GDS/lab), evaluasi terapi, atau edukasi lanjutan (maksimal 5 poin).',
              items: { type: Type.STRING },
            },
            redFlags: {
              type: Type.ARRAY,
              description:
                'Tanda bahaya klinis yang perlu dipantau atau dievaluasi ulang pada kunjungan ini/berikutnya (maksimal 4 poin).',
              items: { type: Type.STRING },
            },
            disclaimer: {
              type: Type.STRING,
              description:
                'Pernyataan singkat bahwa analisa AI bersifat pendukung keputusan klinis dan keputusan akhir tetap berada pada dokter pemeriksa.',
            },
          },
          required: [
            'clinicalSummary',
            'vitalTrends',
            'differentialDiagnoses',
            'drugSafetyAlerts',
            'recommendedWorkupAndPlan',
            'redFlags',
            'disclaimer',
          ],
        },
      },
    });

    const rawText = (response.text || '').trim();
    if (!rawText) {
      res.status(502).json({
        error: 'Asisten AI tidak mengembalikan hasil analisa. Silakan coba ulangi.',
      });
      return;
    }

    const parsed = JSON.parse(rawText) as {
      differentialDiagnoses?: Array<Record<string, unknown>>;
      [key: string]: unknown;
    };
    if (Array.isArray(parsed.differentialDiagnoses)) {
      const { entries } = getIcd10MasterCatalog();
      const byCode = new Map(entries.map((entry) => [entry.code, entry]));
      parsed.differentialDiagnoses = parsed.differentialDiagnoses.map((item) => {
        const code = typeof item?.icd10Code === 'string' ? item.icd10Code.trim().toUpperCase() : '';
        const matched = byCode.get(code);
        return matched
          ? {
              ...item,
              icd10Code: matched.code,
              displayEn: matched.displayEn,
            }
          : item;
      });
    }
    res.json({
      analysis: parsed,
      analyzedVisitsCount: sanitizedVisits.length,
      generatedAtIso: new Date().toISOString(),
    });
  } catch (err) {
    console.error('AI diagnosis analysis error:', err);
    const msg = err instanceof Error ? err.message : String(err);
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      res.status(429).json({
        error: 'Kuota permintaan AI sedang penuh. Coba beberapa saat lagi atau periksa kunci API di Settings > Secrets.',
      });
      return;
    }
    if (/403|400|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
      res.status(403).json({
        error: 'Kunci Gemini API tidak valid atau tidak memiliki izin. Silakan periksa Settings > Secrets.',
      });
      return;
    }
    res.status(500).json({
      error: 'Terjadi kendala saat menganalisa riwayat medis dengan AI. Silakan coba lagi.',
    });
  }
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  res.status(500).json({ error: 'Terjadi kesalahan internal server.' });
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
