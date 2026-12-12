import { FormEvent, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { INCOME_CATEGORIES, Income, Property } from '../types';
import { formatAmountInput, parseAmount, todayYmd } from '../utils';
import { addIncome, deleteIncome, updateIncome } from '../sync';
import { Modal } from './Modal';

interface Props {
  income: Income | null;
  properties: Property[];
  onClose: () => void;
}

export function IncomeForm({ income, properties, onClose }: Props) {
  const isEditing = !!income?.id;
  const [propertyId, setPropertyId] = useState<string | null>(
    income?.propertyId ?? null,
  );
  const [category, setCategory] = useState(
    income?.category ?? INCOME_CATEGORIES[0],
  );
  const [amountStr, setAmountStr] = useState(
    income ? formatAmountInput(String(income.amount)) : '',
  );
  const [date, setDate] = useState(income?.date ?? todayYmd());
  const [notes, setNotes] = useState(income?.notes ?? '');
  const [submitting, setSubmitting] = useState(false);

  // 기본 분류 + 예전에 직접 입력했던 분류를 칩으로 보여준다
  const allIncomes = useLiveQuery(() => db.incomes.toArray()) ?? [];
  const categoryChips = useMemo(() => {
    const set = new Set<string>(INCOME_CATEGORIES);
    allIncomes.forEach((i) => i.category && set.add(i.category));
    return Array.from(set);
  }, [allIncomes]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(amountStr);
    if (!amount) {
      alert('금액을 입력해주세요');
      return;
    }
    const data = {
      propertyId,
      category: category.trim() || '기타 수입',
      amount,
      date,
      notes: notes.trim() || undefined,
    };
    setSubmitting(true);
    try {
      if (isEditing && income?.id) await updateIncome(income.id, data);
      else await addIncome(data);
      onClose();
    } catch (err) {
      alert(
        '저장 실패: ' + (err instanceof Error ? err.message : '알 수 없는 오류'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!income?.id) return;
    if (!confirm('이 수입을 삭제할까요?')) return;
    setSubmitting(true);
    try {
      await deleteIncome(income.id);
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
    <Modal title={isEditing ? '기타 수입 수정' : '기타 수입 추가'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form">
        <p className="muted small" style={{ margin: 0 }}>
          예약 외에 계좌로 들어온 돈, 환급금 등을 기록해요.
        </p>
        <label>
          분류
          <div className="quick-chips">
            {categoryChips.map((c) => (
              <button
                key={c}
                type="button"
                className={`quick-chip ${category === c ? 'active' : ''}`}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            required
            placeholder="직접 입력 (예: 세금 환급, 지원금…)"
            autoComplete="off"
          />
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
          입금일
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </label>
        <label>
          숙소
          <select
            value={propertyId ?? ''}
            onChange={(e) =>
              setPropertyId(e.target.value === '' ? null : e.target.value)
            }
          >
            <option value="">공통 (특정 숙소 아님)</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          메모
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="입금자, 사유 등"
          />
        </label>

        <div className="form-actions">
          {isEditing && (
            <button
              type="button"
              className="btn"
              style={{ color: 'var(--neg)' }}
              onClick={handleDelete}
              disabled={submitting}
            >
              삭제
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={onClose}
            disabled={submitting}
          >
            취소
          </button>
          <button type="submit" className="btn primary" disabled={submitting}>
            {submitting ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
