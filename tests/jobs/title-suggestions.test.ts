import { afterEach, describe, expect, it, vi } from 'vitest';

const { fromService } = vi.hoisted(() => ({ fromService: vi.fn() }));
vi.mock('@/lib/skillsApiClient', async original => ({
  ...(await original<typeof import('@/lib/skillsApiClient')>()),
  getPositionSuggestions: fromService,
}));

import { titleKey } from '@/lib/jobs/matchTitle';
import { fetchTitles, MAX_SUGGESTIONS, suggestTitles } from '@/lib/jobs/titleSuggestions';
import { COMMON_POSITIONS } from '@/lib/skillsApiClient';

afterEach(() => fromService.mockReset());

describe('job title suggestions', () => {
  it('waits for two characters', () => {
    expect(suggestTitles('', [], [])).toEqual([]);
    expect(suggestTitles('s', [], [])).toEqual([]);
  });

  it('offers titles and the levels of the best one', () => {
    const titles = suggestTitles('software eng', ['Software Engineer'], []);
    expect(titles[0]).toBe('Software Engineer');
    expect(titles).toEqual(
      expect.arrayContaining([
        'Software Engineer Intern',
        'Associate Software Engineer',
        'Senior Software Engineer',
      ])
    );
    expect(titles.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
  });

  it.each([
    ['intern', 'Software Engineer Intern'],
    ['intern soft', 'Software Engineer Intern'],
    ['qa intern', 'QA Engineer Intern'],
    ['associate front', 'Associate Frontend Developer'],
    ['senior acc', 'Senior Accountant'],
  ])('applies the level in "%s"', (query, expected) => {
    expect(suggestTitles(query, [], [])).toContain(expected);
  });

  it.each(['soft', 'data', 'intern qa', 'manager'])(
    'adds titles from the API below the others for "%s", so nothing moves',
    query => {
      const before = suggestTitles(query, [], []);
      const after = suggestTitles(query, ['Software Developer', 'Marine Biologist'], []);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.join()).toContain('Marine Biologist');
    }
  );

  it('offers titles that only the API has', () => {
    expect(suggestTitles('marine', ['Marine Biologist'], [])[0]).toBe('Marine Biologist');
    expect(suggestTitles('intern marine', ['Marine Biologist'], [])).toEqual([
      'Marine Biologist Intern',
    ]);
  });

  it('leaves out titles that mean the same as a saved one', () => {
    const titles = suggestTitles('software', [], ['Intern Software Engineer', 'software developer']);
    expect(titles).not.toContain('Software Engineer Intern');
    expect(titles).not.toContain('Software Developer');
    expect(new Set(titles.map(titleKey)).size).toBe(titles.length);
  });

  it('offers nothing for an unknown title, so the user can still type any title', () => {
    expect(suggestTitles('zzzz', [], [])).toEqual([]);
  });

  it('asks the API once per role, without the level', async () => {
    fromService.mockResolvedValue(['Software Engineer']);
    expect(await fetchTitles('intern softw')).toEqual(['Software Engineer']);
    expect(await fetchTitles('Senior Softw')).toEqual(['Software Engineer']);
    expect(fromService.mock.calls).toEqual([['softw']]);
    expect(await fetchTitles('intern')).toEqual([]);
    expect(fromService).toHaveBeenCalledTimes(1);
  });

  it('has no repeated title in the built-in list', () => {
    expect(new Set(COMMON_POSITIONS).size).toBe(COMMON_POSITIONS.length);
  });
});
