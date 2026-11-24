// Dr. Quack replies come back from the model with light Markdown: **bold**,
// *italic*, "* " / "- " bullets and "1. " numbered lists. This turns that into
// real elements so the chat never shows raw asterisks.
//
// Strict DOM construction, like the rest of the widget: createElement and
// text nodes only, never innerHTML, so a reply can't inject markup.

const BULLET = /^\s*[*\-•]\s+(.*)$/;
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
// **bold** or __bold__, then *italic* (not "a * b" maths or a lone star).
const INLINE = /\*\*(.+?)\*\*|__(.+?)__|\*(?!\s)([^*\n]+?)\*(?!\*)/g;

/** Append text with **bold** and *italic* turned into <strong> / <em>. */
export function appendInline(parent, text, doc = document) {
  let last = 0;
  for (const m of String(text).matchAll(INLINE)) {
    if (m.index > last) parent.append(doc.createTextNode(text.slice(last, m.index)));
    const bold = m[1] ?? m[2];
    const el = doc.createElement(bold != null ? 'strong' : 'em');
    appendInline(el, bold ?? m[3], doc);
    parent.append(el);
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.append(doc.createTextNode(text.slice(last)));
  return parent;
}

/** Split a reply into paragraph and list blocks. Exported for tests. */
export function parseReply(text) {
  const blocks = [];
  let para = null;
  let list = null;
  const endPara = () => (para = null);
  const endList = () => (list = null);

  for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      endPara();
      endList();
      continue;
    }
    const bullet = line.match(BULLET);
    const numbered = !bullet && line.match(NUMBERED);
    if (bullet || numbered) {
      endPara();
      const kind = bullet ? 'ul' : 'ol';
      if (!list || list.kind !== kind) {
        list = { kind, items: [], start: numbered ? Number(numbered[1]) : 1 };
        blocks.push(list);
      }
      list.items.push(bullet ? bullet[1] : numbered[2]);
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      endPara();
      endList();
      blocks.push({ kind: 'p', lines: [`**${heading[1].replace(/\*\*/g, '')}**`] });
      continue;
    }
    // A plain line right after a list item continues that item's text.
    if (list && /^\s{2,}/.test(raw)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    endList();
    if (!para) {
      para = { kind: 'p', lines: [] };
      blocks.push(para);
    }
    para.lines.push(line.trim());
  }
  return blocks;
}

/** Build the reply as paragraphs and lists inside `container`. */
export function renderReply(container, text, doc = document) {
  for (const block of parseReply(text)) {
    if (block.kind === 'p') {
      const p = doc.createElement('p');
      p.className = 'dq-md-p';
      block.lines.forEach((line, i) => {
        if (i) p.append(doc.createElement('br'));
        appendInline(p, line, doc);
      });
      container.append(p);
    } else {
      const listEl = doc.createElement(block.kind);
      listEl.className = 'dq-md-list';
      if (block.kind === 'ol' && block.start !== 1) listEl.start = block.start;
      for (const item of block.items) listEl.append(appendInline(doc.createElement('li'), item, doc));
      container.append(listEl);
    }
  }
  return container;
}
