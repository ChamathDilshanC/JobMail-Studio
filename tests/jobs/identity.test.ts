import { describe, expect, it } from 'vitest';
import { canonicalUrl, jobHash, normalizeCompany } from '@/lib/jobs/identity';

const job = (title: string, company: string | null, url = 'https://a.example/1') => ({ title, company, url });

describe('jobHash', () => {
  it('is the same for one job described differently on two sites', () => {
    expect(jobHash(job('QA Engineer', 'Acme (Pvt) Ltd', 'https://a.example/1'))).toBe(
      jobHash(job('Quality Assurance Engineer', 'ACME', 'https://b.example/2'))
    );
  });

  it('differs by company, role and seniority', () => {
    const base = jobHash(job('QA Engineer', 'Acme'));
    expect(jobHash(job('QA Engineer', 'Other'))).not.toBe(base);
    expect(jobHash(job('Data Engineer', 'Acme'))).not.toBe(base);
    expect(jobHash(job('Senior QA Engineer', 'Acme'))).not.toBe(base);
  });

  it('uses the URL when the company is unknown', () => {
    expect(jobHash(job('QA Engineer', null, 'https://a.example/1'))).not.toBe(
      jobHash(job('QA Engineer', null, 'https://a.example/2'))
    );
    expect(jobHash(job('QA Engineer', '', 'https://a.example/1?utm_source=x'))).toBe(
      jobHash(job('QA Engineer', null, 'https://a.example/1'))
    );
  });
});

describe('normalisation', () => {
  it('ignores company suffixes but never empties a name', () => {
    expect(normalizeCompany('Baker & Sons (Pvt) Ltd.')).toBe('baker and sons');
    expect(normalizeCompany('Limited')).toBe('limited');
  });

  it('removes tracking but keeps meaningful parameters', () => {
    expect(canonicalUrl('https://www.Acme.com/job/?id=5&utm_source=api')).toBe('acme.com/job?id=5');
  });
});
