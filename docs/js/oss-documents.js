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
    const [doc, styles, rels, numbering] = await Promise.all([xml('word/document.xml'), xml('word/styles.xml', true), xml('word/_rels/document.xml.rels', true), xml('word/numbering.xml', true)]);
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
      const numPr = descendants(block, 'numPr')[0];
      const numId = numPr && descendants(numPr, 'numId')[0]?.getAttributeNS(w, 'val');
      const listLevel = numPr && descendants(numPr, 'ilvl')[0]?.getAttributeNS(w, 'val') || '0';
      let list;
      if (block.localName === 'p' && level == null && numId && numId !== '0') {
        const num = descendants(numbering, 'num').find(item => item.getAttributeNS(w, 'numId') === numId);
        const abstractId = num && descendants(num, 'abstractNumId')[0]?.getAttributeNS(w, 'val');
        const abstract = descendants(numbering, 'abstractNum').find(item => item.getAttributeNS(w, 'abstractNumId') === abstractId);
        const definition = abstract && descendants(abstract, 'lvl').find(item => item.getAttributeNS(w, 'ilvl') === listLevel);
        const format = definition && descendants(definition, 'numFmt')[0]?.getAttributeNS(w, 'val');
        list = { id: numId, depth: Number(listLevel), bullet: format === 'bullet' };
      }
      sections.get(section).push({ block, level, list });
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
      const rows = children(block, 'tr');
      const head = table.createTHead();
      const body = table.createTBody();
      for (const [index, row] of rows.entries()) {
        const tr = (index === 0 ? head : body).insertRow();
        for (const cell of children(row, 'tc')) {
          const td = document.createElement(index === 0 ? 'th' : 'td');
          if (index === 0) td.scope = 'col';
          tr.append(td);
          td.colSpan = Number(descendants(cell, 'gridSpan')[0]?.getAttributeNS(w, 'val')) || 1;
          const parts = [...cell.children].filter(part => ['p', 'tbl'].includes(part.localName));
          for (const [partIndex, part] of parts.entries()) {
            const rendered = await renderBlock(part, undefined, images);
            if (rendered.nodeName === 'P') {
              if (partIndex) td.append(document.createElement('br'));
              td.append(...rendered.childNodes);
            } else td.append(rendered);
          }
        }
      }
      return wrap;
    }
    const tag = level == null ? 'p' : 'h' + Math.min(4, Number(level) + 2);
    const line = document.createElement(tag);
    for (const item of block.getElementsByTagName('*')) {
      if (item.localName === 't') {
        const run = item.parentElement;
        const properties = children(run, 'rPr')[0];
        const enabled = tag => {
          const setting = properties && children(properties, tag)[0];
          return setting && !['0', 'false', 'off', 'none'].includes(setting.getAttributeNS(w, 'val'));
        };
        let text = document.createTextNode(item.textContent);
        for (const [property, tag] of [['b', 'strong'], ['i', 'em']]) {
          if (enabled(property)) { const wrap = document.createElement(tag); wrap.append(text); text = wrap; }
        }
        line.append(text);
      }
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
    if (line.querySelector('img')) {
      const result = document.createDocumentFragment();
      const images = [...line.querySelectorAll('img')];
      images.forEach(img => img.remove());
      if (line.textContent.trim()) result.append(line);
      const paired = images.length > 1;
      const figure = node('figure', '', paired ? 'figure figure-pair' : 'figure');
      const imageContainer = paired ? node('div', '', 'figure-pair-images') : figure;
      for (const img of images) {
        const link = node('a', '', 'image-link');
        link.href = img.src;
        link.setAttribute('aria-label', say('放大图片', 'Enlarge image'));
        link.append(img, node('span', say('放大', 'Enlarge'), 'image-zoom'));
        imageContainer.append(link);
        if (!paired && img.alt) figure.append(node('figcaption', img.alt));
      }
      if (paired) figure.append(imageContainer);
      result.append(figure);
      return result;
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
  document.querySelector('#sources .lead').after(toolbar);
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
      const lists = [];
      for (const { block, level, list } of blocks) {
        const product = ['capacitive', 'piezoresistive'].includes(id);
        if (product && /^(?:电容式系列|压阻式系列|触觉数据采集手套|Capacitive\s+Series|Piezoresistive\s+Series|Tactile Data Acquisition Glove)$/i.test(clean(words(block)))) continue;
        if (product && block.localName === 'tbl' && children(block, 'tr').length === 2 && /Hz/i.test(words(block))) continue;
        // The existing page heading already supplies the chapter title.
        if (data.titles.has(id) && level === '0' && clean(words(block)) === data.titles.get(id)) continue;
        const adjustedLevel = data.titles.has(id) && level != null ? String(Math.max(0, Number(level) - 1)) : level;
        const part = await renderBlock(block, adjustedLevel, data.images);
        if (list && part.nodeName === 'P') {
          const depth = Math.min(list.depth, lists.length, 8);
          lists.length = Math.min(lists.length, depth + 1);
          if (!lists[depth] || lists[depth].dataset.listId !== list.id || lists[depth].tagName !== (list.bullet ? 'UL' : 'OL')) {
            lists[depth] = node(list.bullet ? 'ul' : 'ol', '', list.bullet ? 'bullet-list' : 'steps');
            lists[depth].dataset.listId = list.id;
            (depth ? lists[depth - 1].lastElementChild : content).append(lists[depth]);
          }
          const item = node('li');
          item.append(...part.childNodes);
          lists[depth].append(item);
          continue;
        }
        lists.length = 0;
        const productCaption = product && content.lastElementChild?.matches('.figure') &&
          content.querySelectorAll(':scope > .figure').length <= 2 && part.textContent.trim().length < 100;
        if (part.nodeName === 'P' && content.lastElementChild?.matches('.figure') &&
          (/^(?:图\s*\d|Figure\s+\d)/i.test(part.textContent.trim()) || productCaption)) {
          const figure = content.lastElementChild;
          figure.querySelector('figcaption')?.remove();
          const caption = node('figcaption');
          caption.append(...part.childNodes);
          figure.append(caption);
          continue;
        }
        if (part.textContent.trim() || part.querySelector('img')) content.append(part);
      }
      if (['capacitive', 'piezoresistive'].includes(id)) {
        const lead = content.querySelector('p');
        if (lead && lead.textContent.length < 140) lead.classList.add('lead');
        // Reuse the old two-column capability and product image components.
        for (const heading of [...content.querySelectorAll(':scope > h2')]) {
          if (!/核心能力|capabilities/i.test(heading.textContent)) continue;
          const grid = node('div', '', 'capabilities');
          let next = heading.nextElementSibling, section;
          while (next && next.tagName !== 'H2' && !next.matches('.figure')) {
            const following = next.nextElementSibling;
            if (next.tagName === 'H3') { section = node('section'); grid.append(section); }
            if (section) section.append(next);
            next = following;
          }
          if (grid.childElementCount) heading.after(grid);
        }
        const productImages = [...content.querySelectorAll(':scope > .figure')].slice(0, 2);
        if (productImages.length === 2) {
          const layout = node('div', '', 'product-layout');
          productImages[0].before(layout);
          layout.append(...productImages);
        }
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
      const savedElement = selector => (originals.get(page) || []).filter(item => item.nodeType === Node.ELEMENT_NODE)
        .map(item => item.matches(selector) ? item : item.querySelector(selector)).find(Boolean);
      const templateHeading = savedElement('.page-heading') || page.querySelector('.page-heading');
      const title = templateHeading?.querySelector('h1')?.textContent || data.titles.get(id) || labels()[name];
      page.dataset.title = title;
      const heading = templateHeading?.cloneNode(true) || node('header', '', 'page-heading');
      if (!heading.querySelector('h1')) {
        heading.append(node('span', labels()[name], 'eyebrow'), node('h1', title));
        heading.querySelector('h1').tabIndex = -1;
      }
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

  function originalCopy(target) {
    const copy = target.cloneNode(false);
    copy.append(...(originals.get(target) || [...target.childNodes]).map(child => child.cloneNode(true)));
    return copy;
  }
  function setMetric(target, value) {
    if (!target) return;
    const copy = originalCopy(target);
    const first = [...copy.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim());
    if (first) first.textContent = value + (copy.querySelector('small') ? ' ' : '');
    replace(target, ...copy.childNodes);
  }
  function productMetrics(data) {
    const find = pattern => [...data?.specs.values() || []].find(item => pattern.test(item.label))?.value || '';
    const quantity = (text, unit) => text.match(new RegExp('([<>≤≥]?\\s*\\d+(?:\\.\\d+)?)\\s*' + unit, 'i'))?.[1]?.replace(/\s+/g, ' ').trim() || '';
    const regions = find(/^(?:sensing regions|感知区域)$/i).match(/\d+/g);
    return {
      points: find(/sensing points|感知点数/i).match(/\d+/)?.[0] || '',
      rate: quantity(find(/sampling rate|采样率/i), 'Hz'),
      threshold: quantity(find(/minimum detectable normal force|最小可检测法向力/i), 'N'),
      spatial: quantity(find(/spatial resolution|空间分辨率/i), 'mm'),
      weight: quantity(find(/glove weight|手套重量/i), 'g'),
      regions: regions?.length && regions.length <= 3 ? String(regions.reduce((sum, n) => sum + Number(n), 0)) : ''
    };
  }

  function renderDerived() {
    const available = documents.filter(name => states.get(name)?.data);
    if (!available.length) return;
    const manualData = states.get('manual')?.data;
    if (manualData) {
      replace(document.querySelector('.version-badge'), node('span', [labels().manual, manualData.version].filter(Boolean).join(' ')));
    }
    // Keep the original hero, three product indicators and compact card layout.
    // Only measured values change; Word cover paragraphs are not homepage copy.
    const liveMetrics = ['capacitive', 'piezoresistive'].filter(name => states.get(name)?.data).map(name => productMetrics(states.get(name).data));
    const shared = key => [...new Set(liveMetrics.map(item => item[key]).filter(Boolean))].join(' / ') || '—';
    if (liveMetrics.length) {
      setMetric(document.querySelector('.overview-stats > div:nth-child(1) strong'), shared('regions'));
      setMetric(document.querySelector('.overview-stats > div:nth-child(2) strong'), shared('weight'));
    }
    for (const name of ['capacitive', 'piezoresistive']) {
      const data = states.get(name)?.data;
      if (!data) continue;
      const card = document.querySelector('.model-card.' + name);
      const metrics = productMetrics(data);
      const values = [metrics.points, metrics.rate, name === 'capacitive' ? metrics.threshold : metrics.spatial];
      card.querySelectorAll('.model-specs strong').forEach((target, i) => setMetric(target, values[i] || '—'));
      let summary;
      if (name === 'capacitive' && metrics.rate && metrics.threshold) {
        const threshold = metrics.threshold.replace(/^<\s*/, '');
        summary = metrics.threshold.startsWith('<')
          ? say(`${metrics.rate} Hz 采集频率，指尖法向力检测阈值低于 ${threshold} N。`, `${metrics.rate} Hz acquisition with a fingertip normal-force detection threshold below ${threshold} N.`)
          : say(`${metrics.rate} Hz 采集频率，指尖法向力检测阈值 ${metrics.threshold} N。`, `${metrics.rate} Hz acquisition with a fingertip normal-force detection threshold of ${metrics.threshold} N.`);
      } else if (name === 'piezoresistive' && metrics.points && metrics.spatial) {
        const spatial = metrics.spatial.replace(/^<\s*/, '');
        summary = metrics.spatial.startsWith('<')
          ? say(`${metrics.points} 个感知点，指尖空间分辨率小于 ${spatial} mm。`, `${metrics.points} sensing points with fingertip spatial resolution below ${spatial} mm.`)
          : say(`${metrics.points} 个感知点，指尖空间分辨率 ${metrics.spatial} mm。`, `${metrics.points} sensing points with fingertip spatial resolution of ${metrics.spatial} mm.`);
      } else summary = say('查看当前产品概览中的技术规格与使用说明。', 'Read the current product overview for specifications and operating details.');
      replace(card.querySelector('p'), document.createTextNode(summary));
    }
    replace(document.querySelector('.source-note'), document.createTextNode(say('产品数据来自当前产品概览，各指南均注明对应的文档版本。', 'Product figures come from the current overviews. Document versions are identified in each guide.')));
    const comparison = document.getElementById('comparison');
    const copy = originalCopy(comparison);
    const firstNotice = copy.querySelector('.notice p');
    firstNotice.textContent = say('以下参数来自当前语言的产品概览，未列出的参数不作推断。软件操作说明以适用版本的用户手册为准。', 'Values follow the current product overviews in this language. Missing values are not inferred. Use the applicable user manual for software operation.');
    const products = ['capacitive', 'piezoresistive'].map(name => states.get(name)?.data);
    const keys = new Set(products.flatMap(data => [...data?.specs.keys() || []]));
    const table = copy.querySelector('.table-wrap table');
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const key of keys) {
      const row = body.insertRow();
      const label = node('th', products.map(data => data?.specs.get(key)?.label).find(Boolean));
      label.scope = 'row';
      row.append(label);
      for (const data of products) row.insertCell().textContent = data ? data.specs.get(key)?.value || say('未列出', 'Not specified') : say('暂未加载', 'Not loaded');
    }
    if (!keys.size) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = 3;
      cell.textContent = say('未识别到参数表，请查看产品原文。', 'No specification table was found. Please read the original product documents.');
    }
    const warning = copy.querySelector('.notice.warning');
    warning.querySelector('strong').textContent = say('规格说明', 'Specification notes');
    warning.querySelector('p').textContent = say('对比采用产品规格表中的数值；如原文其他段落给出不同数值，请确认适用条件。', 'This comparison uses the specification tables. If another passage gives a different value, confirm the applicable conditions.');
    copy.querySelector('#comparison-versions').textContent = say('文档版本', 'Document versions');
    const versionTable = copy.querySelectorAll('.table-wrap table')[1];
    versionTable.tHead.rows[0].replaceChildren(...[say('文档', 'Document'), say('版本', 'Version'), say('日期', 'Date')].map(text => node('th', text)));
    const versionBody = versionTable.tBodies[0];
    versionBody.replaceChildren();
    for (const name of documents) {
      const data = states.get(name)?.data;
      const row = versionBody.insertRow();
      row.append(node('th', labels()[name]));
      row.insertCell().textContent = data?.version || '—';
      row.insertCell().textContent = data?.date || '—';
    }
    const footerLabel = copy.querySelector('.article-footer > span');
    if (footerLabel) footerLabel.textContent = say('当前发布文档', 'Published documents');
    replace(comparison, ...copy.childNodes);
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
