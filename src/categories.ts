import { EXPENSE_CATEGORY_GROUPS } from './types';

// 사용자 정의 비용 카테고리 (대분류 → 소분류)
// 이 기기의 localStorage에 저장된다. 기본 카테고리(EXPENSE_CATEGORY_GROUPS)와
// 병합해서 사용하고, 대분류 매핑(resolveCategoryMajor)도 여기서 처리한다.

export interface CategoryGroup {
  major: string;
  items: string[];
}

const KEY = 'airbnb-ledger-custom-categories';

let cache: CategoryGroup[] | null = null;

export function loadCustomCategoryGroups(): CategoryGroup[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(parsed)
      ? parsed.filter(
          (g): g is CategoryGroup =>
            !!g &&
            typeof (g as CategoryGroup).major === 'string' &&
            Array.isArray((g as CategoryGroup).items),
        )
      : [];
  } catch {
    cache = [];
  }
  return cache;
}

function saveCustomCategoryGroups(groups: CategoryGroup[]): void {
  cache = groups;
  localStorage.setItem(KEY, JSON.stringify(groups));
}

export function addCustomCategory(major: string, item: string): void {
  const m = major.trim() || '기타';
  const it = item.trim();
  if (!it) return;
  // 기본 카테고리에 이미 있는 소분류는 커스텀으로 중복 등록하지 않음
  const defaults = new Set<string>(
    EXPENSE_CATEGORY_GROUPS.flatMap((g) => g.items),
  );
  if (defaults.has(it)) return;
  // 다른 대분류에 이미 있으면 옮김
  const groups = loadCustomCategoryGroups().map((g) => ({
    major: g.major,
    items: g.items.filter((x) => x !== it),
  }));
  const target = groups.find((g) => g.major === m);
  if (target) target.items.push(it);
  else groups.push({ major: m, items: [it] });
  saveCustomCategoryGroups(groups.filter((g) => g.items.length > 0));
}

export function removeCustomCategory(major: string, item: string): void {
  const groups = loadCustomCategoryGroups()
    .map((g) =>
      g.major === major
        ? { major: g.major, items: g.items.filter((x) => x !== item) }
        : g,
    )
    .filter((g) => g.items.length > 0);
  saveCustomCategoryGroups(groups);
}

// 기본 + 사용자 정의 그룹 병합. 같은 대분류면 소분류를 합친다.
export function getAllCategoryGroups(): CategoryGroup[] {
  const merged: CategoryGroup[] = EXPENSE_CATEGORY_GROUPS.map((g) => ({
    major: g.major,
    items: [...g.items],
  }));
  for (const g of loadCustomCategoryGroups()) {
    const target = merged.find((mg) => mg.major === g.major);
    if (target) {
      for (const it of g.items) {
        if (!target.items.includes(it)) target.items.push(it);
      }
    } else {
      merged.push({ major: g.major, items: [...g.items] });
    }
  }
  return merged;
}

export function getAllCategoryItems(): string[] {
  return getAllCategoryGroups().flatMap((g) => g.items);
}

// 소분류 → 대분류 (사용자 정의 포함). 미등록 항목은 '기타'.
export function resolveCategoryMajor(category: string): string {
  for (const g of getAllCategoryGroups()) {
    if (g.items.includes(category)) return g.major;
  }
  return '기타';
}
