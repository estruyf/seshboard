/*
 * Every companion body in every state, in light and in dark, at the sizes the app draws: to look at a new body (or a
 * changed one) without starting the app. Writes one HTML page and says where: `npm run companions:sheet`, or
 * `npm run companions:sheet -- owl cat` for some bodies.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { AVATAR_STATES, BODY_LABELS, COMPANION_BODIES, COMPANION_COLOR_NAMES, facePaint, faceSvg, isCompanionBody } from '../packages/protocol/src/companionFaces.ts';

const asked = process.argv.slice(2);
const unknown = asked.filter((name) => !isCompanionBody(name));
if (unknown.length) {
  console.error(`No body named ${unknown.join(', ')}. There are: ${COMPANION_BODIES.join(', ')}.`);
  process.exit(1);
}
const bodies = asked.length ? asked.filter(isCompanionBody) : COMPANION_BODIES;
const states = ['default', ...AVATAR_STATES] as const;

/** A body's row: each state at 96px, the small sizes, then every colour at 32px. */
const row = (body: (typeof COMPANION_BODIES)[number], dark: boolean) => {
  const color = COMPANION_COLOR_NAMES[COMPANION_BODIES.indexOf(body) % COMPANION_COLOR_NAMES.length]!;
  const paint = facePaint(color, dark);
  return `<tr><th>${BODY_LABELS[body]}</th>${states.map((state) => `<td>${faceSvg(body, state, 96, paint)}</td>`).join('')}<td>${COMPANION_COLOR_NAMES.map((c) => faceSvg(body, 'default', 32, facePaint(c, dark))).join(' ')}</td></tr>`;
};
const table = (dark: boolean) => `<table class="${dark ? 'dark' : 'light'}"><tr><th></th>${states.map((s) => `<th>${s}</th>`).join('')}<th>32px</th></tr>${bodies.map((b) => row(b, dark)).join('')}</table>`;

const file = join(tmpdir(), 'seshboard-companions.html');
writeFileSync(
  file,
  `<!doctype html><meta charset="utf-8"><title>Companion bodies</title><style>body{margin:0;font:12px system-ui}table{width:100%;border-spacing:10px}th{text-align:left;font-weight:500}svg{overflow:visible}.light{background:#f4f6fa;color:#222}.dark{background:#15181f;color:#eee}</style>${table(false)}${table(true)}`,
);
console.log(`${bodies.length} ${bodies.length === 1 ? 'body' : 'bodies'}: open file://${file}`);
