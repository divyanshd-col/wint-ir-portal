'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, ErrorText, Field, Group, INPUT, Row, Section, Switch, Table } from './kit';
import { CSAT_SIDE_LABELS, type CsatReasonCategoryDef, type CsatReasonSide } from '@/lib/csat-reason';

type CategoryItem = CsatReasonCategoryDef & { dbId: number };

const SIDE_TONE: Record<CsatReasonSide, 'warn' | 'good' | 'neutral'> = {
  our_side: 'warn',
  outside_control: 'good',
  other: 'neutral',
};

export default function CsatReviewSection({ onSaved }: { onSaved?: (msg: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [newLabel, setNewLabel] = useState('');
  const [newSide, setNewSide] = useState<CsatReasonSide>('outside_control');
  const [newDesc, setNewDesc] = useState('');
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/cx/csat-reviews/settings');
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not load CSAT Review settings.');
      } else {
        setAiEnabled(Boolean(data.aiEnabled));
        setCategories(Array.isArray(data.categories) ? data.categories : []);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not load CSAT Review settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleAi = async () => {
    const next = !aiEnabled;
    setToggling(true);
    setError(null);
    setAiEnabled(next);
    try {
      const res = await fetch('/api/cx/csat-reviews/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiEnabled: next }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiEnabled(!next);
        setError(data.error || 'Could not update AI setting.');
      } else {
        onSaved?.(next ? 'AI CSAT explanation turned on' : 'AI CSAT explanation turned off');
      }
    } catch (err: any) {
      setAiEnabled(!next);
      setError(err?.message || 'Could not update AI setting.');
    } finally {
      setToggling(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    setAdding(true);
    setError(null);
    try {
      const res = await fetch('/api/cx/csat-reviews/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: newLabel.trim(),
          side: newSide,
          description: newDesc.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not add category.');
      } else {
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        setNewLabel('');
        setNewDesc('');
        onSaved?.('Category added');
      }
    } catch (err: any) {
      setError(err?.message || 'Could not add category.');
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async (cat: CategoryItem) => {
    if (cat.dbId <= 0) return;
    setRemovingId(cat.dbId);
    setError(null);
    try {
      const res = await fetch(`/api/cx/csat-reviews/settings?id=${encodeURIComponent(String(cat.dbId))}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not remove category.');
      } else {
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        onSaved?.('Category removed');
      }
    } catch (err: any) {
      setError(err?.message || 'Could not remove category.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <Section
      title="CSAT Review"
      sub="Control automatic AI explanations for Bad and Could Be Better chats, and manage the categories available to TLs, Admins, and the AI."
    >
      <ErrorText>{error}</ErrorText>

      <Group title="AI Explanation" sub="Only runs on chats rated Bad or Could Be Better. Good and unrated chats are never tagged.">
        <Row
          label="Automatic AI CSAT explanation"
          hint={
            aiEnabled
              ? 'On — new Bad and Could Be Better chats automatically get a category and short explanation.'
              : 'Off — TLs can still request CSAT reviews manually and pick a category.'
          }
        >
          <Switch
            label="Automatic AI CSAT explanation"
            checked={aiEnabled}
            disabled={loading || toggling}
            onChange={handleToggleAi}
          />
        </Row>
      </Group>

      <Group
        title="Categories"
        sub="Changes take effect right away for TL/Admin dropdowns and future AI tagging. Past chats keep their saved label."
      >
        <div className="mt-4 space-y-5">
          <Table
            cols={['Category', 'Side', 'Guidance for AI', '']}
            empty={loading ? 'Loading categories…' : 'No categories found.'}
          >
            {categories.map(cat => (
              <tr key={cat.dbId > 0 ? cat.dbId : cat.id}>
                <td className="font-medium text-[var(--qa-text)]">{cat.label}</td>
                <td>
                  <Badge tone={SIDE_TONE[cat.side]}>{CSAT_SIDE_LABELS[cat.side]}</Badge>
                </td>
                <td className="text-xs text-[var(--qa-text-2)]">{cat.description || '—'}</td>
                <td className="text-right">
                  {cat.id === 'others' ? (
                    <span className="text-xs text-[var(--qa-text-3)]">Fallback</span>
                  ) : (
                    <button
                      type="button"
                      className="ui-btn ui-btn-sm"
                      disabled={removingId === cat.dbId || cat.dbId <= 0}
                      onClick={() => handleRemove(cat)}
                    >
                      {removingId === cat.dbId ? 'Removing…' : 'Remove'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>

          <form
            onSubmit={handleAdd}
            className="rounded-xl border border-[var(--qa-border)] bg-[var(--qa-card)] p-4 space-y-3"
          >
            <h3 className="card-title">Add category</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Category name *">
                <input
                  type="text"
                  value={newLabel}
                  onChange={e => setNewLabel(e.target.value)}
                  placeholder="e.g. App / Login Issue"
                  maxLength={120}
                  required
                  className={`${INPUT} w-full`}
                />
              </Field>
              <Field label="Side">
                <select
                  value={newSide}
                  onChange={e => setNewSide(e.target.value as CsatReasonSide)}
                  className={`${INPUT} w-full`}
                >
                  <option value="our_side">Our Side</option>
                  <option value="outside_control">Outside Agent&apos;s Control</option>
                  <option value="other">Fallback</option>
                </select>
              </Field>
            </div>
            <Field label="Short description (helps AI pick this category)">
              <input
                type="text"
                value={newDesc}
                onChange={e => setNewDesc(e.target.value)}
                placeholder="Briefly describe when this category should be used…"
                maxLength={400}
                className={`${INPUT} w-full`}
              />
            </Field>
            <div className="flex justify-end">
              <button
                type="submit"
                className="ui-btn ui-btn-primary ui-btn-sm"
                disabled={adding || !newLabel.trim()}
              >
                {adding ? 'Adding…' : 'Add category'}
              </button>
            </div>
          </form>
        </div>
      </Group>
    </Section>
  );
}
