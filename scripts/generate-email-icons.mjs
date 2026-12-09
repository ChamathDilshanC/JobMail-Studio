// Renders react-icons to PNG files in public/email-icons/.
//
// Email clients (Gmail, Outlook) strip inline <svg> and block data: URIs, so
// icons in generated emails must be hosted PNGs. Run this after changing the
// list below:  node scripts/generate-email-icons.mjs
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FaBriefcase,
  FaCheckCircle,
  FaCode,
  FaEnvelope,
  FaGithub,
  FaGlobe,
  FaHeadset,
  FaLinkedinIn,
  FaMapMarkerAlt,
  FaPhoneAlt,
} from 'react-icons/fa';
import { FiArrowUpRight, FiExternalLink } from 'react-icons/fi';

const ACCENT = '#3b3be3';
const DARK = '#0f172a';
const MUTED = '#64748b';
const WHITE = '#ffffff';
const GREEN = '#16a34a';
const NAVY = '#1e3a8a';

// File name -> [icon component, color]
const ICONS = {
  'github-white': [FaGithub, WHITE],
  'github-dark': [FaGithub, DARK],
  'globe-white': [FaGlobe, WHITE],
  'linkedin-white': [FaLinkedinIn, WHITE],
  'external-accent': [FiExternalLink, ACCENT],
  'briefcase-accent': [FaBriefcase, ACCENT],
  'code-accent': [FaCode, ACCENT],
  'headset-accent': [FaHeadset, ACCENT],
  'check-green': [FaCheckCircle, GREEN],
  'envelope-muted': [FaEnvelope, MUTED],
  'phone-muted': [FaPhoneAlt, MUTED],
  'location-muted': [FaMapMarkerAlt, MUTED],
  'github-navy': [FaGithub, NAVY],
  'globe-navy': [FaGlobe, NAVY],
  'linkedin-navy': [FaLinkedinIn, NAVY],
  'external-navy': [FiExternalLink, NAVY],
  'arrow-up-right-navy': [FiArrowUpRight, NAVY],
};

// Files are never removed: emails already sent keep loading them.

// Rendered at 3x the 16px display size so icons stay crisp on retina screens.
const SIZE = 48;

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'email-icons');
mkdirSync(outDir, { recursive: true });

for (const [name, [Icon, color]] of Object.entries(ICONS)) {
  let svg = renderToStaticMarkup(createElement(Icon, { size: SIZE }));
  // resvg does not resolve currentColor from React's inline style, so bake it in.
  svg = svg.replaceAll('currentColor', color);
  if (!svg.includes('xmlns=')) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: SIZE } }).render().asPng();
  writeFileSync(join(outDir, `${name}.png`), png);
  console.log(`email-icons/${name}.png`);
}
