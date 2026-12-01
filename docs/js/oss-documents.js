/* Read the published Word source for the current chapter. The static guide is the offline copy. */
(() => {
  'use strict';
  if (!/^https?:$/.test(location.protocol)) return;

  const base = 'https://oss.fulai.studio/fulai_sensing_glove/documents/';
  const manual = ['introduction', 'product-overview', 'specifications', 'quick-start',
    'hardware-setup', 'installation', 'connection', 'calibration', 'main-window', 'heatmap',
    'recording', 'csv', 'tcp', 'display', 'checklist', 'troubleshooting', 'defaults', 'support'];
  const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const children = (node, tag) => [...node.children].filter(child => child.localName === tag);
  const descendants = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  const words = node => descendants(node, 't').map(t => t.textContent).join('');
  const cache = new Map();
  const documents = ['manual', 'capacitive', 'piezoresistive'];
  const cards = new Map(documents.map(name => [name, document.querySelector(`#sources a[data-zh-href$="/${name}-zh.docx"]`)]));
  const originals = new Map();
  const urlFor = (name, lang) => base + name + (lang === 'zh' ? '-zh' : '') + '.docx';

  async function parse(file, name) {
    const zip = await JSZip.loadAsync(file);
    async function xml(path) {
      const parsed = new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml');
      if (parsed.querySelector('parsererror')) throw Error('Invalid Word XML');
      return parsed;
    }
    const [doc, styles, rels] = await Promise.all(['word/document.xml', 'word/styles.xml',
      'word/_rels/document.xml.rels'].map(xml));
    const levels = new Map(descendants(styles, 'style').map(style => [
      style.getAttributeNS(w, 'styleId'), descendants(style, 'outlineLvl')[0]?.getAttributeNS(w, 'val')
    ]));
    const images = new Map();
    for (const rel of descendants(rels, 'Relationship')) {
      const target = rel.getAttribute('Target');
      const type = /^media\/[^/]+\.(png|jpe?g|gif|webp)$/i.exec(target)?.[1];
      if (type && rel.getAttribute('Type').endsWith('/image') && !rel.hasAttribute('TargetMode')) {
        images.set(rel.getAttribute('Id'), { entry: zip.file('word/' + target), type });
      }
    }
    const sections = new Map();
    let section = name === 'manual' ? 'introduction' : name;
    for (const block of descendants(doc, 'body')[0].children) {
      if (!['tbl', 'p'].includes(block.localName)) continue;
      const style = descendants(block, 'pStyle')[0]?.getAttributeNS(w, 'val');
      const level = block.localName === 'p' ? levels.get(style) : undefined;
      if (name === 'manual' && level === '0') {
        const title = words(block).trim();
        const number = /^(\d+)\s*[.．、]/.exec(title);
        const appendix = /^(?:appendix|附录)\s*([AB])/i.exec(title);
        section = number ? manual[Number(number[1])] : appendix ? ({ A: 'pose', B: 'glossary' })[appendix[1].toUpperCase()] : section;
      }
      if (!sections.has(section)) sections.set(section, []);
      sections.get(section).push({ block, level });
    }
    if (!descendants(doc, 't').some(t => t.textContent.trim())) throw Error('Empty document');
    return { sections, images };
  }

  function load(name, lang) {
    const url = urlFor(name, lang);
    if (!cache.has(url)) {
      const request = fetch(url, { cache: 'no-cache', credentials: 'omit' }).then(response => {
        if (!response.ok) throw Error(String(response.status));
        return response.arrayBuffer();
      }).then(bytes => parse(bytes, name)).catch(error => { cache.delete(url); throw error; });
      cache.set(url, request);
    }
    return cache.get(url);
  }

  async function renderBlock(block, level, images) {
    if (block.localName === 'tbl') {
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      const table = wrap.appendChild(document.createElement('table'));
      const body = table.createTBody();
      for (const row of children(block, 'tr')) {
        const tr = body.insertRow();
        for (const cell of children(row, 'tc')) {
          const td = tr.insertCell();
          td.colSpan = Number(descendants(cell, 'gridSpan')[0]?.getAttributeNS(w, 'val')) || 1;
          for (const part of cell.children) {
            if (['p', 'tbl'].includes(part.localName)) td.append(await renderBlock(part, undefined, images));
          }
        }
      }
      return wrap;
    }
    const tag = level == null ? 'p' : 'h' + Math.min(4, Number(level) + 2);
    const line = document.createElement(tag);
    for (const item of block.getElementsByTagName('*')) {
      if (item.localName === 't') line.append(item.textContent);
      else if (item.localName === 'br') line.append(document.createElement('br'));
      else if (item.localName === 'tab') line.append(' ');
      else if (item.localName === 'blip') {
        const media = images.get(item.getAttributeNS(r, 'embed'));
        if (!media?.entry) continue;
        if (!media.url) {
          const bytes = await media.entry.async('uint8array');
          const mime = media.type.toLowerCase().replace(/^jpg$/, 'jpeg');
          media.url = URL.createObjectURL(new Blob([bytes], { type: 'image/' + mime }));
        }
        const img = document.createElement('img');
        img.src = media.url;
        img.loading = 'lazy';
        let frame = item;
        while (frame.parentElement && frame.localName !== 'drawing') frame = frame.parentElement;
        img.alt = descendants(frame, 'docPr')[0]?.getAttribute('descr') || '';
        line.append(img);
      }
    }
    return line;
  }

  function makeChecklist(content, lang) {
    for (const table of content.querySelectorAll('table')) {
      const rows = [...table.rows].filter(row => row.cells[0]?.textContent.includes('☐') && row.cells.length > 1);
      if (!rows.length) continue;
      const list = document.createElement('div');
      list.className = 'checklist';
      for (const row of rows) {
        const label = document.createElement('label');
        label.className = 'checklist-item';
        const input = document.createElement('input');
        input.type = 'checkbox';
        const text = row.cells[1].textContent.trim();
        const key = 'fulai-word-check:' + lang + ':' + text;
        try { input.checked = localStorage.getItem(key) === '1'; } catch { /* optional */ }
        input.onchange = () => {
          try { localStorage.setItem(key, input.checked ? '1' : '0'); } catch { /* optional */ }
        };
        label.append(input, text);
        list.append(label);
      }
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'button secondary';
      reset.textContent = window.FulaiI18n.t('Reset checklist');
      reset.onclick = () => list.querySelectorAll('input').forEach(input => {
        input.checked = false;
        input.onchange();
      });
      table.closest('.table-wrap').replaceWith(list, reset);
    }
  }

  function restore(page) {
    const saved = originals.get(page);
    if (!saved) return;
    page.replaceChildren(...saved);
    originals.delete(page);
  }

  function useDownload(name, lang) {
    const card = cards.get(name);
    card.href = urlFor(name, lang);
    card.download = card.href.split('/').pop();
    const notes = card.querySelectorAll('small');
    notes[0].hidden = true;
    notes[1].textContent = 'DOCX · FULAI OSS';
  }

  let revision = 0;
  async function update() {
    const token = ++revision;
    const page = document.querySelector('.doc-page.active');
    const name = page?.dataset.source;
    const lang = window.FulaiI18n.language;
    if (page?.id === 'sources') {
      await Promise.all(documents.map(async key => {
        try {
          const response = await fetch(urlFor(key, lang), { method: 'HEAD', credentials: 'omit', cache: 'no-cache' });
          if (response.ok && token === revision) useDownload(key, lang);
        } catch { /* The bundled download remains available. */ }
      }));
    }
    if (!documents.includes(name) || originals.has(page)) return;
    try {
      const { sections, images } = await load(name, lang);
      const blocks = sections.get(page.id);
      if (!blocks?.length || token !== revision) return;
      const content = document.createElement('div');
      content.className = 'word-source';
      for (const { block, level } of blocks) {
        const part = await renderBlock(block, level, images);
        if (part.textContent.trim() || part.querySelector('img')) content.append(part);
      }
      if (!content.childElementCount || token !== revision) return;
      const heading = page.querySelector('.page-heading');
      const footer = page.querySelector('.article-footer a');
      const widget = page.querySelector('.calibration-downloads');
      const host = page.querySelector('a[download]')?.cloneNode(true);
      if (page.id === 'checklist') makeChecklist(content, lang);
      for (const heading of content.querySelectorAll('h2,h3,h4')) {
        const number = /^(\d+)\.(\d+)\b/.exec(heading.textContent.trim());
        if (number) heading.id = 'section-' + number[1] + '-' + number[2];
      }
      // Keep the chapter shell (including the original footer) for offline/language fallback.
      const sourceLink = footer?.cloneNode(true);
      originals.set(page, [...page.childNodes]);
      page.replaceChildren(heading, content);
      if (widget) page.append(widget);
      if (page.id === 'installation' && host) page.append(host);
      if (sourceLink) page.append(sourceLink);
      // Preserve incoming bookmarks even for headings/figures renamed in the Word source.
      const present = new Set([...page.querySelectorAll('[id]')].map(node => node.id));
      for (const child of originals.get(page)) {
        if (child.nodeType !== Node.ELEMENT_NODE || page.contains(child)) continue;
        for (const old of [child, ...child.querySelectorAll('[id]')]) {
          if (!old.id || present.has(old.id)) continue;
          const anchor = document.createElement('span');
          anchor.id = old.id;
          content.append(anchor);
          present.add(old.id);
        }
      }
      useDownload(name, lang);
      window.dispatchEvent(new Event('fulai-documentchange'));
    } catch { /* Network, CORS or unsupported Word files leave the original chapter intact. */ }
  }
  window.addEventListener('hashchange', update);
  window.addEventListener('fulai-languagechange', () => {
    for (const page of originals.keys()) restore(page);
    for (const card of cards.values()) card.querySelector('small').hidden = false;
    window.dispatchEvent(new Event('fulai-documentchange'));
    update();
  });
  update();
})();
