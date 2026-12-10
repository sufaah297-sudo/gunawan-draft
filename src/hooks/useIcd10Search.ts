import { useCallback, useEffect, useMemo, useState } from 'react';
import { auth } from '../firebase';
import {
  COMMON_ICD10_CODES,
  ICD10_CATALOG,
  ICD10_CATEGORIES,
  type Icd10Entry,
} from '../constants/emr';

const FAVORITE_ICD10_STORAGE_KEY = 'klinik_favorite_icd10_v1';
const MAX_FAVORITES = 16;

interface Icd10SearchResponse {
  items?: Icd10Entry[];
  totalMatches?: number;
  totalCatalogCount?: number;
  categories?: string[];
}

function loadStoredFavorites(): Icd10Entry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAVORITE_ICD10_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is Icd10Entry =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as Icd10Entry).code === 'string' &&
          typeof (item as Icd10Entry).name === 'string'
      )
      .slice(0, MAX_FAVORITES);
  } catch {
    return [];
  }
}

function saveStoredFavorites(items: Icd10Entry[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FAVORITE_ICD10_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function filterLocalIcd10(
  query: string,
  category: string,
  limit: number
): { items: Icd10Entry[]; totalMatches: number } {
  const q = query.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const pool =
    category === 'Semua'
      ? ICD10_CATALOG
      : ICD10_CATALOG.filter((item) => item.category === category);

  if (tokens.length === 0) {
    return {
      items: pool.slice(0, limit).map((item) => ({
        ...item,
        isNonSpecific: item.code.endsWith('.9') || item.code.length === 3,
      })),
      totalMatches: pool.length,
    };
  }

  const exactMatches: Icd10Entry[] = [];
  const prefixMatches: Icd10Entry[] = [];
  const generalMatches: Icd10Entry[] = [];

  for (const item of pool) {
    const codeLower = item.code.toLowerCase();
    const nameLower = item.name.toLowerCase();
    const catLower = item.category.toLowerCase();
    const allMatch = tokens.every(
      (token) =>
        codeLower.includes(token) ||
        nameLower.includes(token) ||
        catLower.includes(token)
    );
    if (!allMatch) continue;

    const enriched: Icd10Entry = {
      ...item,
      isNonSpecific: item.code.endsWith('.9') || item.code.length === 3,
    };
    if (codeLower === q) {
      exactMatches.push(enriched);
    } else if (codeLower.startsWith(q) || nameLower.startsWith(q)) {
      prefixMatches.push(enriched);
    } else {
      generalMatches.push(enriched);
    }
  }

  const combined = [...exactMatches, ...prefixMatches, ...generalMatches];
  return {
    items: combined.slice(0, limit),
    totalMatches: combined.length,
  };
}

export function useIcd10Search(options: {
  query: string;
  category?: string;
  limit?: number;
  enabled?: boolean;
}) {
  const { query, category = 'Semua', limit = 30, enabled = true } = options;

  const localFallback = useMemo(
    () => filterLocalIcd10(query, category, limit),
    [query, category, limit]
  );

  const [serverItems, setServerItems] = useState<Icd10Entry[] | null>(null);
  const [serverTotalMatches, setServerTotalMatches] = useState<number | null>(null);
  const [totalCatalogCount, setTotalCatalogCount] = useState<number>(ICD10_CATALOG.length);
  const [categories, setCategories] = useState<readonly string[]>(ICD10_CATEGORIES);
  const [searching, setSearching] = useState(false);
  const [isServerBacked, setIsServerBacked] = useState(false);

  const [favorites, setFavorites] = useState<Icd10Entry[]>(() => loadStoredFavorites());

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        setServerItems(null);
        setServerTotalMatches(null);
        setIsServerBacked(false);
        return;
      }

      setSearching(true);
      try {
        const idToken = await currentUser.getIdToken();
        const params = new URLSearchParams({
          q: query.trim(),
          category,
          limit: String(limit),
        });
        const resp = await fetch(`/api/icd10/search?${params.toString()}`, {
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
          signal: controller.signal,
        });

        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }

        const data = (await resp.json()) as Icd10SearchResponse;
        if (controller.signal.aborted) return;

        if (Array.isArray(data.items)) {
          setServerItems(data.items);
          setServerTotalMatches(
            typeof data.totalMatches === 'number' ? data.totalMatches : data.items.length
          );
          if (typeof data.totalCatalogCount === 'number' && data.totalCatalogCount > 0) {
            setTotalCatalogCount(data.totalCatalogCount);
          }
          if (Array.isArray(data.categories) && data.categories.length > 0) {
            setCategories(data.categories);
          }
          setIsServerBacked(true);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        // Gracefully fall back to bundled 2,208-entry offline catalog
        if (err instanceof Error && err.name !== 'AbortError') {
          setServerItems(null);
          setServerTotalMatches(null);
          setIsServerBacked(false);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 120);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, category, limit, enabled]);

  const toggleFavorite = useCallback((entry: Icd10Entry) => {
    const cleanCode = entry.code.trim().toUpperCase();
    if (!cleanCode) return;
    setFavorites((prev) => {
      const exists = prev.some((item) => item.code.toUpperCase() === cleanCode);
      const next = exists
        ? prev.filter((item) => item.code.toUpperCase() !== cleanCode)
        : [
            {
              code: cleanCode,
              name: entry.name.trim(),
              category: entry.category || 'Favorit',
              displayEn: entry.displayEn,
              isNonSpecific: entry.isNonSpecific,
            },
            ...prev,
          ].slice(0, MAX_FAVORITES);
      saveStoredFavorites(next);
      return next;
    });
  }, []);

  const favoriteCodeSet = useMemo(
    () => new Set(favorites.map((item) => item.code.toUpperCase())),
    [favorites]
  );

  const quickPickItems = useMemo(() => {
    const seen = new Set<string>();
    const merged: Icd10Entry[] = [];
    for (const fav of favorites) {
      const up = fav.code.toUpperCase();
      if (!seen.has(up)) {
        seen.add(up);
        merged.push(fav);
      }
    }
    for (const common of COMMON_ICD10_CODES) {
      const up = common.code.toUpperCase();
      if (!seen.has(up)) {
        seen.add(up);
        merged.push(common);
      }
      if (merged.length >= 14) break;
    }
    return merged;
  }, [favorites]);

  return {
    items: serverItems ?? localFallback.items,
    totalMatches: serverTotalMatches ?? localFallback.totalMatches,
    totalCatalogCount,
    categories,
    searching,
    isServerBacked,
    favorites,
    favoriteCodeSet,
    toggleFavorite,
    quickPickItems,
  };
}
