import { describe, expect, it } from 'vitest';
import { extractApplicationEmail } from '@/lib/jobs/applicationEmail';
import { htmlToText, safeUrl, toExcerpt } from '@/lib/jobs/text';

const found: [text: string, address: string][] = [
  ['Send your CV to hr@company.lk before Friday.', 'hr@company.lk'],
  ['To apply, email your resume to Careers@Acme.COM', 'careers@acme.com'],
  ['Interested candidates can write to talent@acme.io.', 'talent@acme.io'],
  ['Send your CV to hr [at] acme [dot] com', 'hr@acme.com'],
  ['Please forward your CV to jobs&#64;acme.com', 'jobs@acme.com'],
  ['Apply: mailto:jobs@acme.co.uk', 'jobs@acme.co.uk'],
  ['Send your CV with the subject line “Application”.\n\nEmail: info@acme.lk\n\nWhatsApp: 077', 'info@acme.lk'],
  ['Location: Gampaha\n📧 Email: careers@acme.lk\n\nBuild your career', 'careers@acme.lk'],
  [
    'Send your CV to hr@acme.com. For a disability accommodation contact access@acme.com.',
    'hr@acme.com',
  ],
];

const missing: string[] = [
  '',
  'Apply through our website.',
  'Questions about privacy? Contact dpo@acme.com',
  'If you need an accommodation to apply, email people@acme.com.',
  'Applications are handled by noreply@acme.com',
  'Send your CV to name@example.com',
  'Our office: hello@acme.com',
  'Email: info@acme.com\nPhone: 011 200 3000',
  'Follow us on LinkedIn.\n📧Email careers@acme.com if you have any questions.',
  'Report any scam applications to trust@acme.com',
  'Send your CV to one@acme.com or two@acme.com',
  'Apply with logo@2x.png attached',
];

describe('extractApplicationEmail', () => {
  it.each(found)('%s', (text, address) => {
    expect(extractApplicationEmail(text)?.address).toBe(address);
  });

  it.each(missing)('finds nothing in: %s', text => {
    expect(extractApplicationEmail(text)).toBeNull();
  });

  it('flags personal webmail addresses', () => {
    expect(extractApplicationEmail('Send your CV to acme.jobs@gmail.com')).toEqual({
      address: 'acme.jobs@gmail.com',
      isPersonal: true,
    });
    expect(extractApplicationEmail('Send your CV to hr@acme.com')?.isPersonal).toBe(false);
  });

  it('cannot return an address that would add an email header', () => {
    const result = extractApplicationEmail('Send your CV to hr@acme.com\r\nBcc: other@evil.test');
    expect(result?.address ?? '').not.toMatch(/[\r\n,;<>\s]/);
  });
});

describe('external text', () => {
  it('removes markup and scripts', () => {
    const text = htmlToText('<p>Hello<script>alert(1)</script></p><ul><li>One</li><li>Two</li></ul>');
    expect(text).toBe('Hello\nOne\nTwo');
  });

  it('shortens long text at a word', () => {
    const excerpt = toExcerpt('word '.repeat(200));
    expect(excerpt.length).toBeLessThanOrEqual(300);
    expect(excerpt.endsWith('word…')).toBe(true);
  });

  it('accepts only http and https links', () => {
    expect(safeUrl('https://acme.com/job')).toBe('https://acme.com/job');
    ['javascript:alert(1)', 'data:text/html,x', '/relative', '', null, 5].forEach(value =>
      expect(safeUrl(value)).toBeNull()
    );
  });
});
