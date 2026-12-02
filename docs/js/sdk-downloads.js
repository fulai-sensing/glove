/* SDK files use the calibration picker layout, with an independent selection. */
(() => {
  'use strict';
  const picker = document.getElementById('sdk-picker');
  const get = id => picker.querySelector('#sdk-' + id);
  const search = get('search'), all = get('all'), selected = get('download');
  const bundle = get('bundle'), clear = get('clear'), t = window.FulaiI18n.t;
  const list = get('list'), refresh = get('refresh');
  let rows = [], busy = false, loading = false, loaded = false, message = '';
  function makeRow(file, previous) {
    const row = get('row').content.firstElementChild.cloneNode(true);
    const box = row.querySelector('input'), link = row.querySelector('a');
    const basename = file.name.split('/').pop();
    const match = /^fulai-tactile-sdk-v?(\d+(?:\.\d+)+)-([^-]+)-([^-]+)-(.+)\.zip$/i.exec(basename);
    const detail = match ? match.slice(2).join(' · ') : 'ZIP';
    row.querySelector('strong').textContent = file.name;
    row.querySelector('small').textContent = detail;
    const url = new URL(file.url);
    if (file.etag || file.modified) url.searchParams.set('v', file.etag || file.modified);
    link.href = url.href; link.download = basename;
    link.querySelector('.sr-only').textContent = file.name;
    box.checked = previous.get(file.name) === url.href;
    box.onchange = changed;
    return {row, box, link, name:file.name, version:match?.[1], text:(file.name + ' ' + detail).toLowerCase()};
  }
  async function load() {
    if (busy || loading) return;
    const previous = new Map(rows.filter(x => x.box.checked).map(x => [x.name, x.link.href]));
    loading = true; loaded = false; rows = []; list.replaceChildren();
    get('title').textContent = 'C++ SDK'; message = 'Refreshing file list…'; render();
    try {
      const files = await window.FulaiCalibrationCatalog.list({endpoint:picker.dataset.sdkEndpoint, prefix:picker.dataset.sdkPrefix, suffix:'.zip'});
      rows = files.map(file => makeRow(file, previous));
      const versions = new Set(rows.map(x => x.version));
      if (versions.size === 1 && rows[0].version) get('title').textContent += ' v' + rows[0].version;
      list.replaceChildren(...rows.map(x => x.row));
      loaded = true; message = rows.length ? '' : 'No SDK packages in this folder yet.';
    } catch { message = 'Could not load files. Check the connection and OSS list/CORS permissions, then refresh.'; }
    finally { loading = false; render(); }
  }
  function render() {
    const query = search.value.toLowerCase().trim().split(/\s+/);
    const count = rows.filter(x => x.box.checked).length;
    rows.forEach(x => { x.row.hidden = !query.every(word => x.text.includes(word)); x.box.disabled = busy; });
    const visible = rows.filter(x => !x.row.hidden), checked = visible.filter(x => x.box.checked).length;
    all.checked = visible.length > 0 && checked === visible.length;
    all.indeterminate = checked > 0 && checked < visible.length;
    all.disabled = busy || !visible.length;
    selected.disabled = clear.disabled = busy || !count;
    refresh.disabled = busy || loading;
    bundle.disabled = busy || !rows.length;
    list.hidden = !rows.length;
    get('empty').hidden = !rows.length || !!visible.length;
    get('count').textContent = t('{count} selected · {visible} / {total} shown', {count,visible:visible.length,total:rows.length});
    selected.textContent = t('Download selected ({count})', {count});
    get('feedback').textContent = message ? t(message) : '';
  }
  function changed() { if (!busy && loaded && rows.length) message = ''; render(); }
  all.onchange = () => { rows.filter(x => !x.row.hidden).forEach(x => { x.box.checked = all.checked; }); changed(); };
  search.oninput = changed;
  clear.onclick = () => { rows.forEach(x => { x.box.checked = false; }); changed(); };
  async function save(files) {
    if (busy || !files.length) return;
    if (files.length === 1) { message = ''; render(); files[0].link.click(); return; }
    busy = true; message = 'Preparing download…'; render();
    try {
      const zip = new window.JSZip();
      for (const file of files) {
        const response = await fetch(file.link.href, {credentials:'omit'});
        if (!response.ok) throw Error(String(response.status));
        const bytes = new Uint8Array(await response.arrayBuffer());
        // Reject an HTML error response even if the CDN returns HTTP 200.
        if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw Error('Expected ZIP');
        zip.file(file.name, bytes);
      }
      const url = URL.createObjectURL(await zip.generateAsync({type:'blob',compression:'STORE'}));
      const link = document.createElement('a');
      link.href = url; link.download = 'fulai-tactile-sdk-' + (files.length === rows.length ? 'all' : 'selected') + '.zip';
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      message = '';
    } catch { message = 'Batch download unavailable. Retry or use the download arrow beside each file.'; }
    finally { busy = false; render(); }
  }
  selected.onclick = () => save(rows.filter(x => x.box.checked));
  bundle.onclick = () => save(rows);
  window.addEventListener('fulai-languagechange', render);
  get('local-hint').hidden = location.protocol !== 'file:';
  if (location.protocol !== 'file:') {
    refresh.hidden = get('toolbar').hidden = get('actions').hidden = false;
    refresh.onclick = load;
    load();
  }
})();
