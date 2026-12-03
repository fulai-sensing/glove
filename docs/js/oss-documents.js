/* The three Word documents in the selected language drive the online guide. */
(() => {
  'use strict';
  if (!/^https?:$/.test(location.protocol)) return;

  const base = 'https://oss.fulai.studio/fulai_sensing_glove/documents/';
  const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const children = (node, tag) => [...node.children].filter(child => child.localName === tag);
  const descendants = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  const words = node => [...node.getElementsByTagName('*')].map(item => item.localName === 't' ? item.textContent : ['br', 'tab'].includes(item.localName) ? ' / ' : '').join('');
  const documents = ['manual', 'capacitive', 'piezoresistive'];
  const cards = new Map(documents.map(name => [name, document.querySelector(`#sources a[data-zh-href$="/${name}-zh.docx"]`)]));
  const originals = new Map();
  const states = new Map();
  const generated = new Set();
  const hiddenNotes = new Set();
  const manualLinks = [...document.querySelectorAll('.sidebar [data-page]')].filter(link => document.getElementById(link.dataset.page)?.dataset.source === 'manual');
  const existingChapters = new Set(manualLinks.map(link => link.dataset.page));
  const clean = text => text.replace(/\s+/g, ' ').trim();
  const say = (zh, en) => window.FulaiI18n.language === 'zh' ? zh : en;
  const urlFor = (name, lang) => base + name + (lang === 'zh' ? '-zh' : '') + '.docx';
  const labels = () => ({ manual: say('用户手册', 'User manual'), capacitive: say('电容式概览', 'Capacitive overview'), piezoresistive: say('压阻式概览', 'Piezoresistive overview') });
  const chapterPatterns = [
    ['product-overview', /产品概述|product overview/i],
    ['specifications', /传感核心参数|硬件规格|specifications/i],
    ['quick-start', /快速开始|quick start/i],
    ['hardware-setup', /产品组成|硬件连接|hardware setup/i],
    ['installation', /安装与启动|installation/i],
    ['connection', /连接手套|connecting the gloves/i],
    ['calibration', /标定.*置零|calibration.*zero/i],
    ['main-window', /主界面|main window/i],
    ['heatmap', /压力热区|heatmap/i],
    ['recording', /采集.*回放|recording.*playback/i],
    ['csv', /CSV.*(?:格式|format)/i],
    ['tcp', /TCP.*JSON/i],
    ['display', /显示设置|display settings/i],
    ['checklist', /检查清单|checklist/i],
    ['troubleshooting', /常见问题|troubleshooting/i],
    ['defaults', /默认参数|default settings/i],
    ['support', /技术支持|technical support/i],
    ['pose', /手部姿态|hand pose/i],
    ['glossary', /术语对照|glossary/i]
  ];

  async function parse(file, name) {
    const zip = await JSZip.loadAsync(file);
    async function xml(path, optional = false) {
      const entry = zip.file(path);
      if (!entry && !optional) throw Error('Missing Word document');
      const parsed = new DOMParser().parseFromString(entry ? await entry.async('string') : '<root/>', 'application/xml');
      if (parsed.querySelector('parsererror')) throw Error('Invalid Word XML');
      return parsed;
    }
    const [doc, styles, rels] = await Promise.all([xml('word/document.xml'), xml('word/styles.xml', true), xml('word/_rels/document.xml.rels', true)]);
    const styleMap = new Map(descendants(styles, 'style').map(style => [style.getAttributeNS(w, 'styleId'), style]));
    function styleLevel(id, seen = new Set()) {
      if (!id || seen.has(id)) return undefined;
      seen.add(id);
      const style = styleMap.get(id);
      if (!style) return undefined;
      const explicit = descendants(style, 'outlineLvl')[0]?.getAttributeNS(w, 'val');
      const title = descendants(style, 'name')[0]?.getAttributeNS(w, 'val') || id;
      const heading = /^(?:heading|标题)\s*([1-6])$/i.exec(title);
      return explicit ?? (heading ? String(Number(heading[1]) - 1) : styleLevel(descendants(style, 'basedOn')[0]?.getAttributeNS(w, 'val'), seen));
    }
    const images = new Map();
    for (const rel of descendants(rels, 'Relationship')) {
      const target = rel.getAttribute('Target');
      const type = /^media\/[^/]+\.(png|jpe?g|gif|webp)$/i.exec(target || '')?.[1];
      if (type && rel.getAttribute('Type')?.endsWith('/image') && !rel.hasAttribute('TargetMode')) {
        images.set(rel.getAttribute('Id'), { entry: zip.file('word/' + target), type });
      }
    }
    const sections = new Map();
    const titles = new Map();
    let section = name === 'manual' ? 'introduction' : name;
    const body = descendants(doc, 'body')[0];
    if (!body) throw Error('Missing Word body');
    const blocks = [...body.children].filter(block => ['tbl', 'p'].includes(block.localName));
    for (const block of blocks) {
      if (!['tbl', 'p'].includes(block.localName)) continue;
      const style = descendants(block, 'pStyle')[0]?.getAttributeNS(w, 'val');
      const level = block.localName === 'p' ? (block.querySelector('pPr > outlineLvl')?.getAttributeNS(w, 'val') ?? styleLevel(style)) : undefined;
      if (name === 'manual' && level === '0') {
        const title = clean(words(block));
        const number = /^(\d+)\s*[.．、\s]/.exec(title);
        const appendix = /^(?:appendix|附录)\s*([A-Z])/i.exec(title);
        const known = chapterPatterns.find(([, pattern]) => pattern.test(title))?.[0];
        if (number || appendix || known || !/^(?:introduction|document information|contents|文档信息|目录|简介)$/i.test(title)) {
          const titleKey = [...title].reduce((hash, char) => ((hash * 31) + char.codePointAt(0)) >>> 0, 0).toString(36);
          let id = known || (number ? 'manual-chapter-' + number[1] : appendix ? 'manual-appendix-' + appendix[1].toLowerCase() : 'manual-section-' + titleKey);
          if (sections.has(id)) id += '-' + sections.size;
          section = id;
          titles.set(section, title);
        }
      }
      if (!sections.has(section)) sections.set(section, []);
      sections.get(section).push({ block, level });
    }
    if (!descendants(doc, 't').some(t => t.textContent.trim())) throw Error('Empty document');
    const paragraphs = blocks.filter(block => block.localName === 'p').map(block => clean(words(block))).filter(Boolean);
    const metadataText = (name === 'manual' ? paragraphs.slice(0, 12) : paragraphs.slice(-5)).join(' ');
    const version = /(?:software|软件)[^。\n]{0,65}?\b(V\s*\d+(?:\s*\.\s*\d+){1,3})/i.exec(metadataText)?.[1]?.replace(/\s/g, '') || '';
    const date = /20\d{2}\s*[-年/]\s*\d{1,2}\s*[-月/]\s*\d{1,2}\s*日?/.exec(metadataText)?.[0]?.replace(/\s/g, '') || /(?:Jan\w*|Feb\w*|Mar\w*|Apr\w*|May|Jun\w*|Jul\w*|Aug\w*|Sep\w*|Oct\w*|Nov\w*|Dec\w*)\s+20\d{2}|20\d{2}\s*年\s*\d{1,2}\s*月/i.exec(metadataText)?.[0] || '';
    const specs = new Map();
    for (const table of blocks.filter(block => block.localName === 'tbl')) {
      const rows = children(table, 'tr').map(row => children(row, 'tc').map(cell => children(cell, 'p').map(words).map(clean).join(' / ')));
      if (!/^(?:参数|parameter)$/i.test(rows[0]?.[0] || '')) continue;
      for (const row of rows.slice(1)) for (let i = 0; i + 1 < row.length; i += 2) {
        if (row[i]) specs.set(row[i].toLowerCase(), { label: row[i], value: row[i + 1] });
      }
    }
    const summary = paragraphs.find(text => text.length > 80 && !/^(?:software|软件|规格基于|Specifications based)/i.test(text)) || paragraphs.slice(0, 3).join(' · ');
    return { sections, titles, images, version, date, specs, summary };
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

  function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text) result.textContent = text;
    if (className) result.className = className;
    return result;
  }
  function replace(target, ...content) {
    if (!target) return;
    if (!originals.has(target) && !generated.has(target)) originals.set(target, [...target.childNodes]);
    target.replaceChildren(...content);
  }
  function release(data) {
    for (const media of data?.images.values() || []) if (media.url) URL.revokeObjectURL(media.url);
  }
  function changed() { window.dispatchEvent(new Event('fulai-documentchange')); }
  function metadata(data) { return [data.version, data.date].filter(Boolean).join(' · '); }

  const toolbar = node('section', '', 'document-sync');
  toolbar.setAttribute('aria-label', 'Document updates');
  toolbar.dataset.noTranslate = '';
  const status = node('span');
  status.id = 'document-sync-status';
  status.setAttribute('role', 'status');
  const refresh = node('button', '', 'button secondary');
  refresh.type = 'button';
  refresh.id = 'document-refresh';
  toolbar.append(status, refresh);
  document.querySelector('.breadcrumb').after(toolbar);
  let revision = 0, controller, busy = false;
  function showStatus() {
    refresh.textContent = say('检查更新', 'Check for updates');
    refresh.disabled = busy;
    const failures = documents.filter(name => states.get(name)?.error);
    const ready = documents.filter(name => states.get(name)?.data);
    status.textContent = busy ? say('正在同步文档…', 'Syncing documents…') : failures.length
      ? say('暂时无法更新：', 'Could not update: ') + failures.map(name => labels()[name]).join('、') + say('。保留已加载内容；未加载的文档显示网站随附副本。', '. Keeping the last loaded content, or the bundled copy if none was loaded.')
      : say('文档已同步', 'Documents are up to date') + ` · ${ready.length}/3`;
    toolbar.dataset.state = failures.length ? 'error' : busy ? 'loading' : 'ready';
  }

  async function prepare(data, lang) {
    const contents = new Map();
    for (const [id, blocks] of data.sections) {
      const content = node('div', '', 'word-source');
      for (const { block, level } of blocks) {
        const part = await renderBlock(block, level, data.images);
        if (part.textContent.trim() || part.querySelector('img')) content.append(part);
      }
      if (id === 'checklist') makeChecklist(content, lang);
      [...content.querySelectorAll('h2,h3,h4')].forEach((heading, index) => {
        const number = /^(\d+)\.(\d+)\b/.exec(heading.textContent.trim());
        heading.id = number ? 'section-' + number[1] + '-' + number[2] : id + '-heading-' + index;
      });
      contents.set(id, content);
    }
    return contents;
  }

  let manualNav;
  function install(name, data, contents, lang) {
    const ids = new Set(contents.keys());
    if (name === 'manual') {
      for (const page of [...generated]) if (!ids.has(page.id)) { page.remove(); generated.delete(page); }
      manualNav?.remove();
      manualNav = null;
      // Keep the familiar grouped navigation, including its labels, icons and badges.
      // Only chapters without an existing destination need an additional entry.
      if ([...ids].some(id => !existingChapters.has(id))) {
        manualNav = node('div', '', 'nav-group');
        manualNav.id = 'document-manual-nav';
        manualNav.append(node('p', say('补充章节', 'Additional chapters')));
        document.querySelector('.sidebar nav').append(manualNav);
      }
      // Removed chapters must not continue showing obsolete bundled text.
      for (const page of document.querySelectorAll('[data-source="manual"].doc-page')) {
        if (!ids.has(page.id)) {
          const heading = node('h1', page.dataset.title);
          replace(page, heading, node('p', say('当前手册中已无此章节，请从目录选择章节。', 'This chapter is not in the current manual. Choose a chapter from the navigation.')));
        }
      }
    }
    for (const [id, content] of contents) {
      let page = document.getElementById(id);
      if (!page) {
        page = node('article', '', 'doc-page');
        page.id = id;
        page.dataset.source = name;
        document.getElementById('sources').before(page);
        generated.add(page);
      }
      const title = data.titles.get(id) || (id === 'introduction' ? say('手册简介与文档信息', 'Introduction and document information') : labels()[name]);
      page.dataset.title = title;
      const heading = node('header', '', 'page-heading');
      const h1 = node('h1', title);
      h1.tabIndex = -1;
      heading.append(h1, node('p', metadata(data), 'subtle'));
      const savedElement = selector => (originals.get(page) || []).filter(item => item.nodeType === Node.ELEMENT_NODE)
        .map(item => item.matches(selector) ? item : item.querySelector(selector)).find(Boolean);
      const widget = page.querySelector('.calibration-downloads') || savedElement('.calibration-downloads');
      const host = id === 'installation' ? (page.querySelector('a[download]') || savedElement('a[download]'))?.cloneNode(true) : null;
      const footer = node('footer', '', 'article-footer');
      const download = node('a', say('下载原始文档', 'Download original document'));
      download.href = data.url;
      download.download = urlFor(name, lang).split('/').pop();
      footer.append(node('span', [labels()[name], metadata(data)].filter(Boolean).join(' · ')), download);
      replace(page, heading, content, footer);
      if (widget) page.insertBefore(widget, footer);
      if (host) page.insertBefore(host, footer);
      // Old incoming section/figure links still resolve to their chapter.
      const present = new Set([...page.querySelectorAll('[id]')].map(item => item.id));
      for (const original of originals.get(page) || []) {
        if (original.nodeType !== Node.ELEMENT_NODE || page.contains(original)) continue;
        for (const item of [original, ...original.querySelectorAll('[id]')]) {
          if (!item.id || present.has(item.id)) continue;
          const anchor = node('span');
          anchor.id = item.id;
          content.append(anchor);
          present.add(item.id);
        }
      }
      if (name === 'manual' && !existingChapters.has(id)) {
        const link = node('a');
        const icon = manualLinks.find(item => item.dataset.page === 'introduction')?.querySelector('svg');
        if (icon) link.append(icon.cloneNode(true));
        link.append(node('span', title));
        link.href = '#' + id;
        link.dataset.page = id;
        manualNav.append(link);
      }
    }
    const card = cards.get(name);
    // Preserve original translated nodes for immediate language fallback.
    if (!originals.has(card)) originals.set(card, [...card.childNodes]);
    const copy = card.cloneNode(true);
    const notes = copy.querySelectorAll('small');
    notes[0].textContent = metadata(data) || say('当前发布文档', 'Published document');
    notes[0].hidden = false;
    notes[1].textContent = `DOCX · ${(data.size / 1024 / 1024).toFixed(2)} MB`;
    card.replaceChildren(...copy.childNodes);
    card.href = data.url;
    card.download = urlFor(name, lang).split('/').pop();
  }

  function renderDerived() {
    const available = documents.filter(name => states.get(name)?.data);
    if (!available.length) return;
    const manualData = states.get('manual')?.data;
    if (manualData) {
      replace(document.querySelector('.version-badge'), node('span', [labels().manual, manualData.version].filter(Boolean).join(' ')));
      replace(document.querySelector('.hero-copy > p'), node('span', manualData.summary));
    }
    const stats = documents.map(name => {
      const data = states.get(name)?.data;
      const stat = node('div');
      stat.append(node('strong', labels()[name]), node('span', data ? metadata(data) || say('已同步', 'Synced') : say('网站随附副本', 'Bundled copy')));
      return stat;
    });
    replace(document.querySelector('.overview-stats'), ...stats);
    for (const name of ['capacitive', 'piezoresistive']) {
      const data = states.get(name)?.data;
      if (!data) continue;
      const card = document.querySelector('.model-card.' + name);
      replace(card.querySelector('p'), node('span', data.summary));
      const selected = [...data.specs.values()].filter(item => /sensing points|sampling rate|weight|感知点数|采样率|手套重量/i.test(item.label)).slice(0, 3);
      replace(card.querySelector('.model-specs'), ...selected.map(item => {
        const cell = node('div');
        cell.append(node('strong', item.value), node('span', item.label));
        return cell;
      }));
    }
    replace(document.querySelector('.source-note'), node('span', say('产品摘要和规格来自当前语言的产品概览；详细说明以各原始文档为准。', 'Product summaries and specifications come from the product overviews in this language. Refer to each original document for details.')));
    const comparison = document.getElementById('comparison');
    const heading = node('header', '', 'page-heading');
    heading.append(node('h1', say('型号对比', 'Compare models')));
    const content = node('div', '', 'word-source');
    content.append(node('p', say('以下参数直接取自两份产品概览的规格表。未列出的参数不作推断；软件操作说明以用户手册为准。', 'These values come directly from the specification tables in the two product overviews. Missing values are not inferred; consult the user manual for software operation.')));
    const products = ['capacitive', 'piezoresistive'].map(name => states.get(name)?.data);
    const keys = new Set(products.flatMap(data => [...data?.specs.keys() || []]));
    const table = node('table');
    const head = table.createTHead().insertRow();
    [say('参数', 'Parameter'), labels().capacitive, labels().piezoresistive].forEach(text => head.append(node('th', text)));
    const body = table.createTBody();
    for (const key of keys) {
      const row = body.insertRow();
      row.append(node('th', products.map(data => data?.specs.get(key)?.label).find(Boolean)));
      for (const data of products) row.insertCell().textContent = data ? data.specs.get(key)?.value || say('未列出', 'Not specified') : say('暂未加载', 'Not loaded');
    }
    const wrap = node('div', '', 'table-wrap');
    wrap.append(table);
    content.append(wrap);
    if (!keys.size) content.append(node('p', say('未识别到参数表，请查看产品原文。', 'No specification table was found. Please read the original product documents.')));
    const versions = node('h2', say('文档版本', 'Document versions'));
    versions.id = 'comparison-versions';
    content.append(versions);
    for (const name of documents) {
      const data = states.get(name)?.data;
      const p = node('p', labels()[name] + ' · ' + (data ? metadata(data) || say('当前发布文档', 'Published document') : say('暂未加载', 'Not loaded')));
      content.append(p);
    }
    replace(comparison, heading, content);
    // Replace historical editorial claims when using live sources.
    const scope = document.getElementById('source-scope');
    for (let item = scope.nextElementSibling; item && item.id !== 'source-offline'; item = item.nextElementSibling) {
      if (item === scope.nextElementSibling) replace(item, node('span', say('章节、图片、表格、搜索和型号对比随当前语言的原始文档同步。文档之间若有差异，请按适用型号和版本查阅。', 'Chapters, images, tables, search and model comparisons follow the documents in the selected language. Where sources differ, consult the applicable model and version.')));
      else if (item.matches('p,aside')) { item.hidden = true; hiddenNotes.add(item); }
    }
    replace(document.querySelector('#sources .article-footer > span'), node('span', say('文档版本以原始文件为准', 'Document versions follow the original files')));
  }

  async function synchronize(force = false) {
    if (busy) return;
    busy = true;
    const token = ++revision;
    const lang = window.FulaiI18n.language;
    controller = new AbortController();
    const signal = controller.signal;
    showStatus();
    await Promise.all(documents.map(async name => {
      const previous = states.get(name);
      let parsed;
      const requestController = new AbortController();
      const timeout = setTimeout(() => requestController.abort(), 25000);
      const abort = () => requestController.abort();
      signal.addEventListener('abort', abort, { once: true });
      try {
        // Unique queries also avoid old CDN objects when the CDN forwards query strings.
        const url = urlFor(name, lang) + '?v=' + Date.now();
        const options = { credentials: 'omit', cache: 'no-cache', signal: requestController.signal };
        if (previous?.data && !force) {
          try {
            const head = await fetch(url, { ...options, method: 'HEAD' });
            if (token !== revision) return;
            const signature = head.ok && (head.headers.get('etag') || head.headers.get('last-modified'));
            if (signature && signature === previous.signature) {
              states.set(name, { ...previous, error: false });
              return;
            }
          } catch { /* Some hosts permit GET but not HEAD; compare the file instead. */ }
        }
        const response = await fetch(url, options);
        if (!response.ok) throw Error('HTTP ' + response.status);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (token !== revision) return;
        const signature = response.headers.get('etag') || response.headers.get('last-modified');
        if (previous?.bytes?.length === bytes.length && bytes.every((value, index) => value === previous.bytes[index])) {
          states.set(name, { ...previous, signature, error: false });
          return;
        }
        parsed = await parse(bytes, name);
        parsed.size = bytes.length;
        parsed.url = url;
        const contents = await prepare(parsed, lang);
        if (token !== revision) { release(parsed); return; }
        install(name, parsed, contents, lang);
        states.set(name, { data: parsed, bytes, signature, error: false });
        renderDerived();
        changed();
        release(previous?.data);
      } catch (error) {
        release(parsed);
        if (token === revision) states.set(name, { ...previous, error: true });
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
      }
    }));
    if (token !== revision) return;
    busy = false;
    showStatus();
  }
  refresh.addEventListener('click', () => synchronize(true));
  window.addEventListener('fulai-languagechange', () => {
    ++revision;
    controller?.abort();
    busy = false;
    for (const [target, children] of originals) target.replaceChildren(...children);
    originals.clear();
    for (const item of hiddenNotes) item.hidden = false;
    hiddenNotes.clear();
    for (const page of generated) page.remove();
    generated.clear();
    manualNav?.remove();
    for (const state of states.values()) release(state.data);
    states.clear();
    changed();
    synchronize();
  });
  setInterval(() => { if (!document.hidden) synchronize(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) synchronize(); });
  synchronize();
})();
