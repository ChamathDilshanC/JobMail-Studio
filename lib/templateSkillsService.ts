import { ResumeData } from '@/lib/resumeDataService';
import { Project } from '@/app/models/Project';
import { TemplateType } from '@/lib/templateTypes';

export type TemplateSkillsMap = Record<string, string[]>;

function storageKey(userId?: string | null, profileId?: string | null): string {
  return `templateSkills:${userId || 'guest'}:${profileId || 'default'}`;
}

function normalizeSkills(skills: string[]): string[] {
  return Array.from(
    new Map(
      skills
        .map(skill => skill.trim())
        .filter(Boolean)
        .map(skill => [skill.toLowerCase(), skill] as const)
    ).values()
  ).slice(0, 50);
}

export function loadTemplateSkills(
  userId?: string | null,
  profileId?: string | null
): TemplateSkillsMap {
  if (typeof window === 'undefined') return {};

  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey(userId, profileId)) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    return Object.fromEntries(
      Object.entries(parsed).flatMap(([templateId, skills]) =>
        Array.isArray(skills) && skills.every(skill => typeof skill === 'string')
          ? [[templateId, normalizeSkills(skills)]]
          : []
      )
    );
  } catch {
    return {};
  }
}

export function saveTemplateSkills(
  userId: string,
  profileId: string | undefined,
  templateId: TemplateType,
  skills: string[]
): TemplateSkillsMap {
  const current = loadTemplateSkills(userId, profileId);
  const next = {
    ...current,
    [templateId.toString()]: normalizeSkills(skills),
  };
  window.localStorage.setItem(storageKey(userId, profileId), JSON.stringify(next));
  return next;
}

export function resetTemplateSkills(
  userId: string,
  profileId: string | undefined,
  templateId: TemplateType
): TemplateSkillsMap {
  const current = loadTemplateSkills(userId, profileId);
  const templateKey = templateId.toString();
  const next = Object.fromEntries(
    Object.entries(current).filter(([key]) => key !== templateKey)
  );

  if (Object.keys(next).length > 0) {
    window.localStorage.setItem(storageKey(userId, profileId), JSON.stringify(next));
  } else {
    window.localStorage.removeItem(storageKey(userId, profileId));
  }

  return next;
}

export function getTemplateSkills(
  templateSkills: TemplateSkillsMap,
  templateId: TemplateType,
  fallbackSkills: string[]
): string[] {
  return templateSkills[templateId.toString()] || fallbackSkills;
}

export function withTemplateSkills(
  resumeData: ResumeData,
  templateSkills: TemplateSkillsMap,
  templateId: TemplateType
): ResumeData {
  return {
    ...resumeData,
    skills: {
      ...resumeData.skills,
      selectedSkills: getTemplateSkills(
        templateSkills,
        templateId,
        resumeData.skills?.selectedSkills || []
      ),
    },
  };
}

// ---------------------------------------------------------------------------
// Featured projects per template (templates with `featuredProjectsLimit`).
// Stored as ordered project keys; the order chosen is the order shown.
// ---------------------------------------------------------------------------

export type TemplateProjectsMap = Record<string, string[]>;

function projectsStorageKey(userId?: string | null, profileId?: string | null): string {
  return `templateProjects:${userId || 'guest'}:${profileId || 'default'}`;
}

export function getProjectKey(project: Project): string {
  return project.id || project.name;
}

export function loadTemplateProjects(
  userId?: string | null,
  profileId?: string | null
): TemplateProjectsMap {
  if (typeof window === 'undefined') return {};

  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(projectsStorageKey(userId, profileId)) || '{}'
    );
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, keys]) => Array.isArray(keys) && keys.every(key => typeof key === 'string')
      )
    ) as TemplateProjectsMap;
  } catch {
    return {};
  }
}

export function saveTemplateProjects(
  userId: string,
  profileId: string | undefined,
  templateId: TemplateType,
  projectKeys: string[]
): TemplateProjectsMap {
  const next = {
    ...loadTemplateProjects(userId, profileId),
    [templateId.toString()]: Array.from(new Set(projectKeys)),
  };
  window.localStorage.setItem(projectsStorageKey(userId, profileId), JSON.stringify(next));
  return next;
}

export function resetTemplateProjects(
  userId: string,
  profileId: string | undefined,
  templateId: TemplateType
): TemplateProjectsMap {
  const templateKey = templateId.toString();
  const next = Object.fromEntries(
    Object.entries(loadTemplateProjects(userId, profileId)).filter(
      ([key]) => key !== templateKey
    )
  );

  if (Object.keys(next).length > 0) {
    window.localStorage.setItem(projectsStorageKey(userId, profileId), JSON.stringify(next));
  } else {
    window.localStorage.removeItem(projectsStorageKey(userId, profileId));
  }

  return next;
}

/** Puts the template's chosen projects first, in the chosen order. Without a
 *  saved choice the profile's project order is kept. */
export function withTemplateProjects(
  resumeData: ResumeData,
  templateProjects: TemplateProjectsMap,
  templateId: TemplateType
): ResumeData {
  const keys = templateProjects[templateId.toString()];
  if (!keys || keys.length === 0) return resumeData;

  const projects = resumeData.projects || [];
  const chosen = keys
    .map(key => projects.find(project => getProjectKey(project) === key))
    .filter((project): project is Project => Boolean(project));
  if (chosen.length === 0) return resumeData;

  return { ...resumeData, projects: chosen };
}
