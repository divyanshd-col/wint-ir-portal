'use client';

import { useEffect, useMemo, useState } from 'react';
import Skeleton from '@/components/shell/Skeleton';
import { Badge, Group, INPUT, MUTED, Row, SearchBox, Segmented, Switch, Table } from './kit';

interface Skill {
  id: string;
  name: string;
  description: string;
  category: string;
}

interface PersonaWithSkills {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  skills: string[];
}

interface SkillsManagerProps {
  showToast: (msg: string) => void;
}

export default function SkillsManager({ showToast }: SkillsManagerProps) {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [personas, setPersonas] = useState<PersonaWithSkills[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedPersonaId, setSelectedPersonaId] = useState<string>('tl');
  const [viewMode, setViewMode] = useState<'persona' | 'matrix'>('persona');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [togglingKeys, setTogglingKeys] = useState<Record<string, boolean>>({});

  const fetchSkillsData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/skills');
      if (!res.ok) {
        throw new Error('Failed to load skills');
      }
      const data = await res.json();
      setSkills(data.skills || []);
      setPersonas(data.personas || []);
    } catch (err: any) {
      setError(err.message || 'Error loading permissions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSkillsData();
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    skills.forEach(s => set.add(s.category));
    return Array.from(set);
  }, [skills]);

  const activePersona = useMemo(() => {
    return personas.find(p => p.id === selectedPersonaId) || personas[0];
  }, [personas, selectedPersonaId]);

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skills.filter(s => {
      const matchesSearch = !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q) || s.description.toLowerCase().includes(q);
      const matchesCategory = selectedCategory === 'all' || s.category === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [skills, search, selectedCategory]);

  const skillsByCategory = useMemo(() => {
    const map: Record<string, Skill[]> = {};
    for (const s of filteredSkills) {
      if (!map[s.category]) map[s.category] = [];
      map[s.category].push(s);
    }
    return map;
  }, [filteredSkills]);

  const toggleSkill = async (personaId: string, skillId: string, currentEnabled: boolean) => {
    const key = `${personaId}:${skillId}`;
    if (togglingKeys[key]) return;

    // Prevent removing skills:manage:access from admin persona
    if (personaId === 'admin' && skillId === 'skills:manage:access' && currentEnabled) {
      showToast('Cannot remove skill management permission from Administrator');
      return;
    }


    const nextEnabled = !currentEnabled;

    // Optimistic UI update
    setPersonas(prev => prev.map(p => {
      if (p.id !== personaId) return p;
      const newSkills = nextEnabled
        ? Array.from(new Set([...p.skills, skillId]))
        : p.skills.filter(id => id !== skillId);
      return { ...p, skills: newSkills };
    }));

    setTogglingKeys(prev => ({ ...prev, [key]: true }));

    try {
      const res = await fetch('/api/admin/skills', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaId,
          skillId,
          enabled: nextEnabled,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update skill');
      }

      // Sync updated skills from server
      if (data.skills) {
        setPersonas(prev => prev.map(p => {
          if (p.id !== personaId) return p;
          return { ...p, skills: data.skills };
        }));
      }

      const personaName = personas.find(p => p.id === personaId)?.name || personaId;
      const skillName = skills.find(s => s.id === skillId)?.name || skillId;
      showToast(`${skillName} ${nextEnabled ? 'enabled' : 'disabled'} for ${personaName}`);
    } catch (err: any) {
      // Rollback optimistic update
      setPersonas(prev => prev.map(p => {
        if (p.id !== personaId) return p;
        const rolledBack = currentEnabled
          ? Array.from(new Set([...p.skills, skillId]))
          : p.skills.filter(id => id !== skillId);
        return { ...p, skills: rolledBack };
      }));
      showToast(err.message || 'Update failed');
    } finally {
      setTogglingKeys(prev => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
    }
  };

  if (loading) return <div className="py-10"><Skeleton label="Loading skills" /></div>;
  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--fail-soft)] px-4 py-3 text-sm text-[var(--fail)]">
        {error}
        <button type="button" onClick={fetchSkillsData} className="ui-btn ui-btn-sm">Try again</button>
      </div>
    );
  }

  const toggle = (p: PersonaWithSkills, s: Skill) => {
    const on = p.skills.includes(s.id);
    return <Switch label={`${s.name} for ${p.name}`} checked={on} disabled={!!togglingKeys[`${p.id}:${s.id}`]} onChange={() => toggleSkill(p.id, s.id, on)} />;
  };
  const none = <p className="py-10 text-center text-sm text-[var(--qa-text-3)]">No skills match your search.</p>;

  return (
    <Group
      title="Skills" sub="Turn each skill on or off for a role. Changes take effect immediately."
      action={<Segmented label="View" options={[['persona', 'By role'], ['matrix', 'All roles']] as const} value={viewMode} onChange={setViewMode} />}
    >
      <div className="space-y-6 pt-4">
        <div className="flex flex-wrap gap-3">
          <SearchBox value={search} onChange={setSearch} placeholder="Search skills by name, ID or description" />
          <select aria-label="Category" value={selectedCategory} onChange={e => setSelectedCategory(e.target.value)} className={INPUT}>
            <option value="all">All categories ({skills.length})</option>
            {categories.map(c => <option key={c} value={c}>{c} ({skills.filter(s => s.category === c).length})</option>)}
          </select>
        </div>

        {viewMode === 'persona' && activePersona && (
          <>
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              {personas.map(p => (
                <button key={p.id} type="button" onClick={() => setSelectedPersonaId(p.id)} aria-pressed={p.id === activePersona.id}
                  className={`rounded-xl border p-4 text-left ${p.id === activePersona.id ? 'border-[var(--qa-text)] bg-[var(--qa-gray-50)]' : 'border-[var(--qa-border)] hover:bg-[var(--qa-gray-50)]'}`}>
                  <span className="block text-sm font-medium text-[var(--qa-text)]">{p.name}</span>
                  <span className={`${MUTED} mt-0.5 block`}>{p.skills.length} of {skills.length} on</span>
                </button>
              ))}
            </div>
            {Object.entries(skillsByCategory).map(([category, list]) => (
              <section key={category}>
                <h3 className="border-b border-[var(--qa-border)] pb-2 text-xs font-medium text-[var(--qa-text-2)]">
                  {category} · {list.filter(s => activePersona.skills.includes(s.id)).length} of {list.length} on
                </h3>
                {list.map(s => <Row key={s.id} label={s.name} hint={<>{s.description} <code className="text-[11px]">{s.id}</code></>}>{toggle(activePersona, s)}</Row>)}
              </section>
            ))}
            {filteredSkills.length === 0 && none}
          </>
        )}

        {viewMode === 'matrix' && (
          <Table cols={['Skill', 'Category', ...personas.map(p => `${p.name} (${p.skills.length})`)]} empty={filteredSkills.length === 0 && none}>
            {filteredSkills.map(s => (
              <tr key={s.id}>
                <td className="min-w-64"><span className="font-medium">{s.name}</span><span className={`${MUTED} block`}>{s.description}</span></td>
                <td><Badge>{s.category}</Badge></td>
                {personas.map(p => <td key={p.id}>{toggle(p, s)}</td>)}
              </tr>
            ))}
          </Table>
        )}
      </div>
    </Group>
  );
}
