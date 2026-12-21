// One Markdown source per main division of DN/MN/SN/AN and per book of KN.
import fs from 'node:fs';
import path from 'node:path';
import {
  KN_BOOKS, NIKAYA_META, REF_ABBR, buildBodySegments, chapterSpanNote, flattenLeaves,
  formatRef, headerTitle, rangeNote, stripHtmlTags,
} from './lib/collections.js';
import { ROOT, walkJsonFiles } from './lib/dataSync.js';
import { SUJATO_POST_DIR } from './lib/retranslation.js';

const data = path.join(ROOT, 'data');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function index(dir) {
  const files = new Map();
  for (const file of walkJsonFiles(dir)) {
    const uid = path.basename(file).split('_')[0];
    if (files.has(uid)) throw new Error(`Duplicate document ${uid} in ${dir}`);
    files.set(uid, file);
  }
  return files;
}

function* volumes() {
  const tree = (id) => read(path.join(data, 'tree', `${id}-tree.json`))[id];
  for (const id of ['dn', 'mn', 'sn', 'an']) {
    for (const division of tree(id)) {
      const docs = flattenLeaves(division);
      const ref = id === 'sn' || id === 'an'
        ? chapterSpanNote(REF_ABBR[id], docs[0].split('.')[0], docs.at(-1).split('.')[0])
        : rangeNote(REF_ABBR[id], docs, false);
      yield { name: `${ref} — ${NIKAYA_META[id].sub}`, docs };
    }
  }
  for (const { id, label } of KN_BOOKS) {
    yield { name: `${REF_ABBR[id]} — ${label}`, docs: flattenLeaves(tree(id)) };
  }
}

function paragraph(lines) {
  const { role, headingLevel, en } = lines[0];
  if (role === 'heading') return `${'#'.repeat(headingLevel)} ${en}`;
  const text = lines.map((line) => line.en).join(role === 'verse' ? '  \n' : ' ');
  return role === 'list-item' ? `- ${text}` : text;
}

function renderDocument(uid, english, markup) {
  // A batch's title belongs to its first inner ID. Ignore blank header slots (Dhp).
  const headers = new Map([...english].filter(([key, value]) => key.includes(':0.') && value.trim()));
  const title = headerTitle(headers, english.keys().next().value.split(':')[0]);
  const blocks = [`# ${formatRef(uid)}${title ? ' — ' + stripHtmlTags(title) : ''}`];
  const lines = [];
  let current = uid;
  for (const segment of buildBodySegments(new Map(), english, markup, new Map())) {
    // Inside a batch, give each sutta or verse one heading. Fold AN's numbered
    // titles into it, using the individual ID even when a number spans a group.
    const [inner] = segment.key.split(':');
    if (inner !== current) {
      current = inner;
      const heading = segment.role === 'heading';
      const name = heading ? segment.en.replace(/^\d+(?:–\d+)?(?:\. |$)/, '') : '';
      blocks.push(`## ${formatRef(inner)}${name ? ' — ' + name : ''}`);
      if (heading) continue;
    }
    // These notices stand in for absent texts, even in the translation file.
    if (!/^\(This (?:is a ghost sutta:|text consists of the title only\.)/.test(segment.en)) {
      lines.push(segment);
    }
    if (segment.paragraphEnd && lines.length) {
      blocks.push(paragraph(lines));
      lines.length = 0;
    }
  }
  return blocks.join('\n\n');
}

export function notebookSources() {
  const texts = index(path.join(SUJATO_POST_DIR, 'sutta'));
  const markup = index(path.join(data, 'html', 'pli', 'ms', 'sutta'));
  const sources = new Map();
  for (const { name, docs } of volumes()) {
    const content = docs.map((uid) => {
      if (!texts.has(uid) || !markup.has(uid)) throw new Error(`Missing translation or markup for ${uid}`);
      const english = new Map(Object.entries(read(texts.get(uid))));
      texts.delete(uid);
      return renderDocument(uid, english, new Map(Object.entries(read(markup.get(uid)))));
    }).join('\n\n') + '\n';
    const number = String(sources.size + 1).padStart(2, '0');
    sources.set(`${number} ${name} — Sujato.md`, content);
  }
  if (texts.size) throw new Error(`Unexported translations: ${[...texts.keys()].join(', ')}`);
  return sources;
}

if (import.meta.main) {
  const sources = notebookSources();
  const out = path.join(ROOT, 'notebooklm');
  fs.mkdirSync(out, { recursive: true });
  for (const [name, content] of sources) fs.writeFileSync(path.join(out, name), content);
  console.log(`Wrote ${sources.size} Markdown sources to ${out}`);
}
