import { FormEvent, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { Expense, ExpenseCategory, Property } from '../types';
import {
  addCustomCategory,
  getAllCategoryGroups,
  resolveCategoryMajor,
} from '../categories';
import {
  formatAmountInput,
  getRecentCategories,
  loadPrefs,
  parseAmount,
  savePrefs,
  todayYmd,
  trackRecentCategory,
} from '../utils';
import { addExpense, deleteExpense, updateExpense } from '../sync';
import { Modal } from './Modal';

interface Props {
  expense: Expense | null;
  properties: Property[];
  onClose: () => void;
}

export function ExpenseForm({ expense, properties, onClose }: Props) {
  const prefs = loadPrefs();
  const initialPropId =
    expense?.propertyId !== undefined
      ? expense.propertyId
      : prefs.lastExpensePropertyId !== undefined
        ? prefs.lastExpensePropertyId
        : null;

  const [propertyId, setPropertyId] = useState<string | null>(initialPropId);
  const [category, setCategory] = useState<ExpenseCategory>(
    expense?.category ?? '',
  );

  const allExpenses = useLiveQuery(() => db.expenses.toArray()) ?? [];
  const [groups, setGroups] = useState(() => getAllCategoryGroups());
  const categorySuggestions = useMemo(() => {
    const set = new Set<string>(groups.flatMap((g) => g.items));
    allExpenses.forEach((e) => {
      if (e.category) set.add(e.category);
    });
    return Array.from(set);
  }, [allExpenses, groups]);

  const recentCategories = useMemo(() => getRecentCategories(3), []);
  const knownItems = useMemo(
    () => new Set<string>(groups.flatMap((g) => g.items)),
    [groups],
  );
  // 등록된 소분류가 아니면(사용자 직접 입력값) 처음부터 직접입력 모드
  const [customMode, setCustomMode] = useState(
    () => !!expense?.category && !knownItems.has(expense.category),
  );
  // 직접입력 시 새 카테고리가 소속될 대분류
  const [customMajor, setCustomMajor] = useState(() =>
    expense?.category ? resolveCategoryMajor(expense.category) : '기타',
  );
  const [newMajorMode, setNewMajorMode] = useState(false);
  const [newMajor, setNewMajor] = useState('');
  // 복사 모드: 기존 비용의 값을 그대로 채운 채 '새 비용'으로 저장
  const [copyMode, setCopyMode] = useState(false);
  const isEditing = !!expense?.id && !copyMode;
  const [amountStr, setAmountStr] = useState(
    expense ? formatAmountInput(String(expense.amount)) : '',
  );
  const [date, setDate] = useState(expense?.date ?? todayYmd());
  const [notes, setNotes] = useState(expense?.notes ?? '');
  const [keepOpen, setKeepOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(amountStr);
    const data = {
      propertyId,
      category,
      amount,
      date,
      notes: notes.trim() || undefined,
    };

    setSubmitting(true);
    try {
      // 직접 입력한 새 카테고리는 선택한 대분류 아래에 등록
      const trimmedCategory = category.trim();
      if (customMode && trimmedCategory && !knownItems.has(trimmedCategory)) {
        const major = newMajorMode
          ? newMajor.trim() || '기타'
          : customMajor;
        addCustomCategory(major, trimmedCategory);
        setGroups(getAllCategoryGroups());
      }

      if (isEditing && expense?.id) {
        await updateExpense(expense.id, data);
      } else {
        await addExpense(data);
      }
      savePrefs({
        lastCategory: category,
        lastExpensePropertyId: propertyId,
      });
      trackRecentCategory(category);

      if (keepOpen && !isEditing) {
        setAmountStr('');
        setNotes('');
      } else {
        onClose();
      }
    } catch (err) {
      alert(
        '저장 실패: ' + (err instanceof Error ? err.message : '알 수 없는 오류'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!expense?.id) return;
    if (!confirm('이 비용을 삭제할까요?')) return;
    setSubmitting(true);
    try {
      await deleteExpense(expense.id);
      onClose();
    } catch (err) {
      alert(
        '삭제 실패: ' + (err instanceof Error ? err.message : '알 수 없는 오류'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={isEditing ? '비용 수정' : copyMode ? '비용 복사' : '비용 추가'}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="form">
        {copyMode && (
          <p
            className="muted small"
            style={{ margin: 0 }}
          >
            기존 비용을 복사한 새 항목이에요. 날짜는 오늘로 바꿔뒀어요.
          </p>
        )}
        <label>
          숙소
          <select
            value={propertyId === null ? '' : propertyId}
            onChange={(e) =>
              setPropertyId(e.target.value === '' ? null : e.target.value)
            }
          >
            <option value="">공통 (모든 숙소)</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          카테고리
          {recentCategories.length > 0 && (
            <div className="quick-chips">
              {recentCategories.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`quick-chip ${category === c ? 'active' : ''}`}
                  onClick={() => {
                    setCategory(c);
                    setCustomMode(!knownItems.has(c));
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
          {customMode ? (
            <>
              <div style={{ display: 'flex', gap: 8 }}>
                {newMajorMode ? (
                  <>
                    <input
                      type="text"
                      value={newMajor}
                      onChange={(e) => setNewMajor(e.target.value)}
                      placeholder="새 대분류 이름 (예: 인건비)"
                      autoComplete="off"
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setNewMajorMode(false)}
                    >
                      목록
                    </button>
                  </>
                ) : (
                  <select
                    value={customMajor}
                    onChange={(e) => {
                      if (e.target.value === '__new_major__') {
                        setNewMajorMode(true);
                        setNewMajor('');
                      } else {
                        setCustomMajor(e.target.value);
                      }
                    }}
                    style={{ flex: 1 }}
                  >
                    {groups.map((g) => (
                      <option key={g.major} value={g.major}>
                        대분류: {g.major}
                      </option>
                    ))}
                    <option value="__new_major__">+ 새 대분류…</option>
                  </select>
                )}
              </div>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                list="cat-suggestions"
                required
                placeholder="소분류 이름 (예: 청소비, 광고비…)"
                autoComplete="off"
              />
              {category.trim() && !knownItems.has(category.trim()) && (
                <p className="muted small" style={{ margin: '4px 0 0' }}>
                  저장하면 '
                  {newMajorMode ? newMajor.trim() || '기타' : customMajor}'
                  대분류 아래 카테고리로 등록돼요.
                </p>
              )}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setCustomMode(false);
                  setCategory('');
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--ink-muted)',
                  fontSize: 12,
                  cursor: 'pointer',
                  padding: '4px 0 0',
                  textAlign: 'left',
                }}
              >
                ← 목록에서 선택
              </button>
            </>
          ) : (
            <select
              value={category}
              required
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setCustomMode(true);
                  setCategory('');
                } else {
                  setCategory(e.target.value);
                }
              }}
            >
              <option value="" disabled>
                카테고리 선택…
              </option>
              {groups.map((g) => (
                <optgroup key={g.major} label={g.major}>
                  {g.items.map((it) => (
                    <option key={it} value={it}>
                      {it}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value="__custom__">+ 직접 입력…</option>
            </select>
          )}
          <datalist id="cat-suggestions">
            {categorySuggestions.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label>
          금액 (KRW)
          <div className="amount-input">
            <input
              type="text"
              inputMode="numeric"
              value={amountStr}
              onChange={(e) => setAmountStr(formatAmountInput(e.target.value))}
              required
              autoFocus
              placeholder="0"
            />
            <span className="amount-suffix">원</span>
          </div>
        </label>
        <label>
          날짜
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </label>
        <label>
          메모
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
          />
        </label>

        {!isEditing && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={keepOpen}
              onChange={(e) => setKeepOpen(e.target.checked)}
            />
            <span>이어서 추가하기 (저장 후 폼 유지)</span>
          </label>
        )}

        <div className="form-actions">
          {isEditing && (
            <>
              <button
                type="button"
                className="btn"
                style={{ color: 'var(--neg)' }}
                onClick={handleDelete}
                disabled={submitting}
              >
                삭제
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setCopyMode(true);
                  setDate(todayYmd());
                }}
                disabled={submitting}
              >
                복사
              </button>
            </>
          )}
          <button
            type="button"
            className="btn"
            onClick={onClose}
            disabled={submitting}
          >
            취소
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={submitting}
          >
            {submitting ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
