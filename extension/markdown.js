// A small Markdown subset built from DOM nodes. The text comes from a model that
// has read untrusted code, so it never becomes HTML and images are never loaded.
function renderMarkdown(text) {
  const root = document.createElement('div');
  const el = (tag, parent) => parent.appendChild(document.createElement(tag));

  function inline(parent, s) {
    const re = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;
    let at = 0;
    for (const m of s.matchAll(re)) {
      parent.append(s.slice(at, m.index));
      if (m[1]) el('code', parent).textContent = m[1];
      else if (m[2]) inline(el('strong', parent), m[2]);
      else {
        const a = el('a', parent);
        a.textContent = m[3];
        a.href = m[4];
        a.target = '_blank';
        a.rel = 'noreferrer';
      }
      at = m.index + m[0].length;
    }
    parent.append(s.slice(at));
  }

  let block = null; // The open paragraph, list or code block.
  for (const line of text.split('\n')) {
    if (block?.tagName === 'PRE') {
      if (/^\s*```/.test(line)) block = null;
      else block.textContent += `${line}\n`;
      continue;
    }
    const heading = /^#{1,6}\s+(.*)/.exec(line);
    const item = /^\s*(?:([-*])|\d+\.)\s+(.*)/.exec(line);
    if (/^\s*```/.test(line)) block = el('pre', root);
    else if (!line.trim()) block = null;
    else if (heading) {
      inline(el('h4', root), heading[1]);
      block = null;
    } else if (item) {
      const tag = item[1] ? 'UL' : 'OL';
      if (block?.tagName !== tag) block = el(tag, root);
      inline(el('li', block), item[2]);
    } else {
      if (block?.tagName === 'P') block.append(' ');
      else if (!block) block = el('p', root);
      inline(block.lastElementChild?.tagName === 'LI' ? block.lastElementChild : block, block.tagName === 'P' ? line : ` ${line.trim()}`);
    }
  }
  return root;
}
