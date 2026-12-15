import { describe, expect, it } from 'vitest';
import { suggestProfileId, suggestTemplate } from '@/lib/jobs/prefill';
import { TemplateType } from '@/lib/templateTypes';

const roleTemplate = (position: string) => suggestTemplate(position);

describe('suggestTemplate', () => {
  it('prefers a template made for the same role, however the title is written', () => {
    const intern = roleTemplate('Intern Software Engineer');
    expect(intern).not.toBeNull();
    expect(roleTemplate('Software Engineering Internship')).toBe(intern);
    expect(roleTemplate('Associate Software Engineer')).not.toBe(intern);
  });

  it('uses the entry-level template for other internships and traineeships', () => {
    expect(roleTemplate('Marketing Intern')).toBe(TemplateType.ENTRY_LEVEL_APPLICATION);
    expect(roleTemplate('Trainee Accountant')).toBe(TemplateType.ENTRY_LEVEL_APPLICATION);
  });

  it('keeps the user’s choice for anything else', () => {
    expect(roleTemplate('Senior Product Manager')).toBeNull();
    expect(roleTemplate('International Sales Manager')).toBeNull();
  });
});

describe('suggestProfileId', () => {
  const profiles = [
    { profileId: 'main', profileName: 'My resume' },
    { profileId: 'qa', profileName: 'QA' },
    { profileId: 'front', profileName: 'Frontend Developer' },
  ];

  it('picks the profile whose name fits the role', () => {
    expect(suggestProfileId('Front-End Developer', profiles)).toBe('front');
    expect(suggestProfileId('Quality Assurance Engineer', profiles)).toBe('qa');
  });

  it('keeps the default when nothing fits or two fit equally', () => {
    expect(suggestProfileId('Accountant', profiles)).toBeNull();
    expect(suggestProfileId('Accountant', [])).toBeNull();
    const equal = [
      { profileId: '1', profileName: 'Software Engineer' },
      { profileId: '2', profileName: 'Engineer, Software' },
    ];
    expect(suggestProfileId('Software Engineer', equal)).toBeNull();
  });
});
