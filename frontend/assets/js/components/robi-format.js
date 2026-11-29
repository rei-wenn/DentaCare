// Robi replies come back from the model with light Markdown: **bold**,
// *italic*, "* " / "- " bullets and "1. " numbered lists. This turns that into
// real elements so the chat never shows raw asterisks.
//
// Strict DOM construction, like the rest of the widget: createElement and
// text nodes only, never innerHTML, so a reply can't inject markup.

const BULLET = /^\s*[*\-•]\s+(.*)$/;
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
const TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
// **bold** or __bold__, then *italic* (not "a * b" maths or a lone star).
const INLINE = /\*\*(.+?)\*\*|__(.+?)__|\*(?!\s)([^*\n]+?)\*(?!\*)/g;

const splitTableCells = (line) =>
  String(line)
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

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

/** Split a reply into paragraph, list, and table blocks. Exported for tests. */
export function parseReply(text) {
  const blocks = [];
  let para = null;
  let list = null;
  const endPara = () => (para = null);
  const endList = () => (list = null);

  const rawLines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    const line = raw.trimEnd();
    if (!line.trim()) {
      endPara();
      endList();
      continue;
    }
    // Markdown pipe table: header row followed by |---|---| separator row
    if (TABLE_ROW.test(line) && i + 1 < rawLines.length && TABLE_SEP.test(rawLines[i + 1].trim())) {
      endPara();
      endList();
      const headers = splitTableCells(line);
      const rows = [];
      i += 2;
      while (i < rawLines.length && TABLE_ROW.test(rawLines[i].trimEnd())) {
        rows.push(splitTableCells(rawLines[i]));
        i += 1;
      }
      i -= 1;
      blocks.push({ kind: 'table', headers, rows });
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

/** Build the reply as paragraphs, lists, and tables inside `container`. */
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
    } else if (block.kind === 'table') {
      const wrap = doc.createElement('div');
      wrap.className = 'robi-table-wrap';
      const table = doc.createElement('table');
      table.className = 'robi-chart-table';
      const thead = doc.createElement('thead');
      const headTr = doc.createElement('tr');
      for (const h of block.headers) {
        headTr.append(appendInline(doc.createElement('th'), h, doc));
      }
      thead.append(headTr);
      table.append(thead);
      const tbody = doc.createElement('tbody');
      for (const row of block.rows) {
        const tr = doc.createElement('tr');
        for (const cell of row) {
          tr.append(appendInline(doc.createElement('td'), cell, doc));
        }
        tbody.append(tr);
      }
      table.append(tbody);
      wrap.append(table);
      container.append(wrap);
    } else {
      const listEl = doc.createElement(block.kind);
      listEl.className = 'dq-md-list';
      if (block.kind === 'ol' && block.start !== 1) listEl.start = block.start;
      for (const item of block.items) listEl.append(appendInline(doc.createElement('li'), item, doc));
      container.append(listEl);
    }
  }
  markZeros(container, doc);
  return container;
}

export const ZERO_CLASS = 'dq-zero';

/**
 * Wraps every digit 0 in <span class="dq-zero"> so CSS can draw a slash
 * through it: "0" (zero) never looks like "O" (the letter) in a phone number,
 * email or code. The text itself stays "0" for copying and screen readers.
 */
export function markZeros(root, doc = document) {
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const textNodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.data.includes('0') && !n.parentElement?.classList?.contains(ZERO_CLASS)) textNodes.push(n);
  }
  for (const textNode of textNodes) {
    const frag = doc.createDocumentFragment();
    for (const part of textNode.data.split(/(0)/)) {
      if (!part) continue;
      if (part === '0') {
        const zero = doc.createElement('span');
        zero.className = ZERO_CLASS;
        zero.textContent = '0';
        frag.append(zero);
      } else {
        frag.append(doc.createTextNode(part));
      }
    }
    textNode.replaceWith(frag);
  }
  return root;
}

/** Undoes markZeros: plain text again, adjacent pieces merged back together. */
export function unmarkZeros(root) {
  for (const zero of root.querySelectorAll(`.${ZERO_CLASS}`)) zero.replaceWith(zero.textContent);
  root.normalize();
  return root;
}
