'use client';

import { useState, useMemo } from 'react';
import { Pager, ShowingCount, usePaging } from '@/components/quality/TablePaging';
import { Badge, ErrorText, Field, INPUT, SearchBox, Section, Segmented, Table, UnsavedBar, useSaveConfig } from './kit';
import Modal from '@/components/shell/Modal';
import {
  type CsatBifurcationEntry,
  DEFAULT_CSAT_BIFURCATION,
  makeBifurcationKey,
} from '@/lib/csat-bifurcation';

interface Props {
  initial: CsatBifurcationEntry[];
  onSaved: (msg: string) => void;
}

export default function CsatBifurcationSection({ initial, onSaved }: Props) {
  const [items, setItems] = useState<CsatBifurcationEntry[]>(() => {
    return Array.isArray(initial) && initial.length > 0 ? initial : DEFAULT_CSAT_BIFURCATION;
  });
  const [savedItems, setSavedItems] = useState<CsatBifurcationEntry[]>(() => {
    return Array.isArray(initial) && initial.length > 0 ? initial : DEFAULT_CSAT_BIFURCATION;
  });
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'solvable' | 'unsolvable'>('all');
  const { saving, error, save } = useSaveConfig(onSaved);

  // New mapping form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newDisp, setNewDisp] = useState('');
  const [newSubDisp, setNewSubDisp] = useState('');
  const [newType, setNewType] = useState<'solvable' | 'unsolvable'>('solvable');

  const solvableCount = useMemo(() => items.filter(i => i.type === 'solvable').length, [items]);
  const unsolvableCount = useMemo(() => items.filter(i => i.type === 'unsolvable').length, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(item => {
      if (filterType !== 'all' && item.type !== filterType) return false;
      if (!q) return true;
      return (
        item.disposition.toLowerCase().includes(q) ||
        item.subDisposition.toLowerCase().includes(q)
      );
    });
  }, [items, search, filterType]);

  const paging = usePaging(filteredItems, `${filterType}|${search}`);

  const changed = useMemo(() => {
    const saved = new Map(savedItems.map(i => [makeBifurcationKey(i.disposition, i.subDisposition), i.type]));
    return items.filter(i => saved.get(makeBifurcationKey(i.disposition, i.subDisposition)) !== i.type).length;
  }, [items, savedItems]);

  const toggleType = (disposition: string, subDisposition: string) => {
    const key = makeBifurcationKey(disposition, subDisposition);
    setItems(prev =>
      prev.map(item => {
        if (makeBifurcationKey(item.disposition, item.subDisposition) === key) {
          return {
            ...item,
            type: item.type === 'solvable' ? 'unsolvable' : 'solvable',
          };
        }
        return item;
      })
    );
  };

  const handleAddNew = (e: React.FormEvent) => {
    e.preventDefault();
    const d = newDisp.trim();
    const s = newSubDisp.trim();
    if (!d || !s) return;

    const key = makeBifurcationKey(d, s);
    const existingIdx = items.findIndex(i => makeBifurcationKey(i.disposition, i.subDisposition) === key);

    if (existingIdx >= 0) {
      setItems(prev => {
        const next = [...prev];
        next[existingIdx] = { disposition: d, subDisposition: s, type: newType };
        return next;
      });
    } else {
      setItems(prev => [{ disposition: d, subDisposition: s, type: newType }, ...prev]);
    }

    setNewDisp('');
    setNewSubDisp('');
    setShowAddForm(false);
  };

  const handleSave = async (dataToSave = items) => {
    if (await save({ csatBifurcationMap: dataToSave }, 'CSAT bifurcation saved')) { setSavedItems(dataToSave); setItems(dataToSave); }
  };

  const handleResetToDefaults = () => {
    if (confirm('Reset all dispositions to default solvable/unsolvable mappings?')) {
      handleSave(DEFAULT_CSAT_BIFURCATION);
    }
  };

  return (
    <Section
      title="CSAT Bifurcation" sub="Whether a bad rating on each disposition was something we could have solved."
      action={(
        <div className="flex gap-2">
          <button type="button" onClick={handleResetToDefaults} disabled={saving} className="ui-btn">Reset to defaults</button>
          <button type="button" onClick={() => setShowAddForm(true)} className="ui-btn ui-btn-primary">Add mapping</button>
        </div>
      )}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="Mapping" value={filterType} onChange={setFilterType} options={[['all', `All (${items.length})`], ['solvable', `Solvable (${solvableCount})`], ['unsolvable', `Unsolvable (${unsolvableCount})`]] as const} />
          <SearchBox value={search} onChange={setSearch} placeholder="Search dispositions" />
          <ShowingCount shown={paging.pageItems.length} total={paging.total} pageSize={paging.pageSize} onPageSize={paging.setPageSize} />
        </div>
        <ErrorText>{error}</ErrorText>
        <Table cols={['Disposition', 'Sub-disposition', 'Mapping', '']} empty={filteredItems.length === 0 && 'No matching dispositions.'} footer={<Pager page={paging.page} pages={paging.pages} onPage={paging.setPage} />}>
          {paging.pageItems.map(item => {
            const solvable = item.type === 'solvable';
            return (
              <tr key={makeBifurcationKey(item.disposition, item.subDisposition)}>
                <td className="font-medium">{item.disposition}</td>
                <td>{item.subDisposition}</td>
                <td><Badge tone={solvable ? 'good' : 'warn'}>{solvable ? 'Solvable' : 'Unsolvable'}</Badge></td>
                <td className="text-right">
                  <button type="button" onClick={() => toggleType(item.disposition, item.subDisposition)} className="ui-btn ui-btn-sm" aria-label={`Mark ${item.subDisposition} ${solvable ? 'unsolvable' : 'solvable'}`}>
                    Mark {solvable ? 'unsolvable' : 'solvable'}
                  </button>
                </td>
              </tr>
            );
          })}
        </Table>
        <UnsavedBar count={changed} saving={saving} onSave={() => handleSave()} onDiscard={() => setItems(savedItems)} />
      </div>

      {showAddForm && (
        <Modal title="Add mapping" sub="An existing pair is replaced." onClose={() => setShowAddForm(false)}>
          <form onSubmit={handleAddNew} className="space-y-4">
            <Field label="Disposition"><input type="text" required value={newDisp} onChange={e => setNewDisp(e.target.value)} placeholder="KYC" className={`${INPUT} w-full`} /></Field>
            <Field label="Sub-disposition"><input type="text" required value={newSubDisp} onChange={e => setNewSubDisp(e.target.value)} placeholder="Bank account linking issues" className={`${INPUT} w-full`} /></Field>
            <Field label="Mapping">
              <select value={newType} onChange={e => setNewType(e.target.value as 'solvable' | 'unsolvable')} className={`${INPUT} w-full`}>
                <option value="solvable">Solvable</option>
                <option value="unsolvable">Unsolvable</option>
              </select>
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddForm(false)} className="ui-btn">Cancel</button>
              <button type="submit" className="ui-btn ui-btn-primary">Add</button>
            </div>
          </form>
        </Modal>
      )}
    </Section>
  );
}
