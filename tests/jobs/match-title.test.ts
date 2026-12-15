import { describe, expect, it } from 'vitest';
import { MATCHER_VERSION, matchJobTitle, titleKey } from '@/lib/jobs/matchTitle';

const matches: [wanted: string, job: string][] = [
  ['Software Engineer', 'software  engineer'],
  ['Software Engineer Intern', 'Internship - Software Engineer'],
  ['Software Engineer Intern', 'Software Engineering Internship'],
  ['Software Engineer Intern', 'Intern Software Engineer'],
  ['Software Engineer Intern', 'Software Engineering Internship Programme'],
  ['Software Engineer', 'Software Engineers'],
  ['Frontend Developer', 'Front-End Developer (Flex-Time) (Remote/Global)'],
  ['Full Stack Developer', 'Full-Stack Developer'],
  ['DevOps Engineer', 'Dev Ops Engineer'],
  ['QA Engineer', 'Quality Assurance Engineer'],
  ['Senior Software Engineer', 'Senior Software Engineer, Remote - Contract'],
  ['Senior Software Engineer', 'Sr. Software Engineer'],
  ['Senior Software Engineer', 'Software Engineer (Senior)'],
  ['Junior Accountant', 'Jr Accountant'],
  ['Machine Learning Engineer', 'Remote Machine Learning Engineer'],
  ['Software Engineer', 'Software Engineer - Colombo'],
  ['Software Engineer', 'Software Engineer | Sri Lanka'],
  ['Software Engineer', '#106 - Software Engineer ($60k - $80k)'],
  ['C++ Developer', 'c++ developer'],
  ['C# Developer', 'C# Developer'],
  ['.NET Developer', '.Net Developer'],
  ['Node.js Developer', 'NodeJS Developer'],
  ['UI/UX Designer', 'UX/UI Designer'],
  ['Research & Development Engineer', 'Research and Development Engineer'],
];

const nonMatches: [wanted: string, job: string][] = [
  ['Software Engineer Intern', 'Software Engineer'],
  ['Software Engineer', 'Software Engineer Intern'],
  ['Software Engineer', 'Senior Software Engineer'],
  ['Senior Software Engineer', 'Software Engineer'],
  ['Software Engineer', 'Associate Software Engineer'],
  ['Associate Software Engineer', 'Software Engineer'],
  ['Associate Software Engineer', 'Senior Software Engineer'],
  ['Software Engineer', 'Junior Software Engineer'],
  ['Junior Software Engineer', 'Associate Software Engineer'],
  ['Software Engineer Intern', 'Trainee Software Engineer'],
  ['Software Engineer', 'Lead Software Engineer'],
  ['Software Engineer', 'Software Engineer - Java / .NET'],
  ['Software Engineer', 'Software Engineer II'],
  ['Software Engineer', 'Full-Stack Software Engineer'],
  ['Software Engineer', 'Software Engineering Manager'],
  ['Frontend Developer', 'Frontend Engineer'],
  ['Business Analyst', 'Business Analyst / Associate Business Analyst'],
  ['Sales Manager', 'Assistant Sales Manager'],
  ['Manager', 'Contract Manager'],
  ['C Developer', 'C++ Developer'],
  ['C Developer', 'C# Developer'],
  ['Java Developer', 'JavaScript Developer'],
];

describe('matchJobTitle', () => {
  it.each(matches)('%s matches %s', (wanted, job) => {
    expect(matchJobTitle(job, wanted)).toMatchObject({ matched: true, score: 100 });
    expect(matchJobTitle(wanted, job).matched).toBe(true);
  });

  it.each(nonMatches)('%s does not match %s', (wanted, job) => {
    expect(matchJobTitle(job, wanted)).toEqual({
      matched: false,
      score: 0,
      reason: 'none',
      matcherVersion: MATCHER_VERSION,
    });
  });

  it('reports whether the wording was identical', () => {
    expect(matchJobTitle('QA Engineer', 'qa engineer').reason).toBe('exact');
    expect(matchJobTitle('Quality Assurance Engineer', 'QA Engineer').reason).toBe('normalized');
  });

  it('never matches empty or symbol-only titles', () => {
    expect(matchJobTitle('', '').matched).toBe(false);
    expect(matchJobTitle('---', '***').matched).toBe(false);
  });

  it('keeps a title that consists only of label words', () => {
    expect(titleKey('Remote')).not.toBe('|');
  });
});
