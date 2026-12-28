import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { Session } from '../../shared/workspace';
import { matchingSlashSkills } from './composer-skills';
import type { SkillsSnapshot } from '../../shared/skills';

export function useComposerSkills(session: Session | undefined, skillsSnapshot: SkillsSnapshot | null,
  draft: string, setDraft: (value: string) => void, messageInput: RefObject<HTMLTextAreaElement | null>) {
  const [pinnedBySession, setPinnedBySession] = useState<Record<string, string[]>>({});
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const effectivePinnedSkills = useMemo(() => {
    if (!session) return [];
    const ids = pinnedBySession[session.id] ?? [];
    if (!skillsSnapshot) return [];
    return ids.filter((id) => skillsSnapshot.skills.some((skill) => skill.id === id && skill.installed && skill.enabled));
  }, [session, pinnedBySession, skillsSnapshot]);

  const slashMatches = useMemo(() => (
    slashDismissed || !skillsSnapshot ? [] : matchingSlashSkills(draft, skillsSnapshot.skills)
  ), [draft, slashDismissed, skillsSnapshot]);

  useEffect(() => {
    setSlashIndex(0);
    if (!draft.startsWith('/')) setSlashDismissed(false);
  }, [draft]);

  function selectSlashSkill(id: string) {
    setDraft(`/${id} `);
    setSlashDismissed(true);
    messageInput.current?.focus();
  }

  function togglePinSkill(id: string) {
    if (!session) return;
    setPinnedBySession((current) => {
      const list = current[session.id] ?? [];
      if (list.includes(id)) return { ...current, [session.id]: list.filter((item) => item !== id) };
      if (list.length >= 5) return current;
      return { ...current, [session.id]: [...list, id] };
    });
  }

  return { effectivePinnedSkills, slashMatches, slashIndex, setSlashIndex, setSlashDismissed, selectSlashSkill, togglePinSkill };
}
