(() => {
  'use strict';

  const DB_NAME = 'unpam_bucket_storage_db';
  const DB_VERSION = 1;
  const STATE_KEY = 'workspace_v1';
  const LS_FALLBACK_KEY = 'unpam_bucket_storage_fallback_v1';
  const ALLOWED_EXTENSIONS = new Set(['pdf', 'docx', 'xlsx', 'jpg', 'jpeg']);

  const DEFAULT_BUCKETS = [
    {
      name: 'bucket-akademik',
      description: 'Penyimpanan data mahasiswa',
      folders: ['Data_Mahasiswa', 'Data_Nilai', 'Kartu_Rencana_Studi', 'Transkrip_Nilai'],
    },
    {
      name: 'bucket-dosen',
      description: 'Penyimpanan data dosen',
      folders: ['Data_Dosen', 'RPS', 'Materi_Pengajaran'],
    },
    {
      name: 'bucket-materi',
      description: 'Penyimpanan materi perkuliahan',
      folders: ['Materi_Kuliah', 'Modul', 'Tugas'],
    },
    {
      name: 'bucket-administrasi',
      description: 'Dokumen administrasi',
      folders: ['Surat_Menyurat', 'Keuangan', 'Inventaris'],
    },
    {
      name: 'bucket-arsip',
      description: 'Penyimpanan arsip akademik',
      folders: ['Arsip_Nilai', 'Arsip_Skripsi', 'Arsip_Surat'],
    },
  ];

  // Application State
  let db = null;
  let useLocalStorageOnly = false;
  let state = {
    buckets: [],
    folders: [],
    files: [],
    activeBucketId: null,
  };
  let currentPath = '';
  let searchQuery = '';
  let pendingConfirmAction = null;
  let alertTimer = null;

  // In-memory fallback blobs when IndexedDB is unavailable
  const memoryBlobs = new Map();

  // DOM Elements
  const el = {
    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    btnMobileMenu: document.getElementById('btn-mobile-menu'),
    bucketList: document.getElementById('bucket-list'),
    storageSummary: document.getElementById('storage-summary'),
    activeBucketTitle: document.getElementById('active-bucket-title'),
    activeBucketDesc: document.getElementById('active-bucket-desc'),
    searchInput: document.getElementById('search-input'),
    btnClearSearch: document.getElementById('btn-clear-search'),
    btnCreateBucket: document.getElementById('btn-create-bucket'),
    btnNewFolder: document.getElementById('btn-new-folder'),
    btnUploadFile: document.getElementById('btn-upload-file'),
    btnDeleteBucket: document.getElementById('btn-delete-bucket'),
    fileInput: document.getElementById('file-input'),
    dropzone: document.getElementById('dropzone'),
    dropzoneText: document.getElementById('dropzone-text'),
    alertBanner: document.getElementById('alert-banner'),
    alertMessage: document.getElementById('alert-message'),
    btnCloseAlert: document.getElementById('btn-close-alert'),
    btnBackFolder: document.getElementById('btn-back-folder'),
    breadcrumb: document.getElementById('breadcrumb'),
    browserMeta: document.getElementById('browser-meta'),
    browserBody: document.getElementById('browser-body'),

    modalBucket: document.getElementById('modal-bucket'),
    formBucket: document.getElementById('form-bucket'),
    inputBucketName: document.getElementById('input-bucket-name'),
    inputBucketDesc: document.getElementById('input-bucket-desc'),
    errorBucketForm: document.getElementById('error-bucket-form'),

    modalFolder: document.getElementById('modal-folder'),
    formFolder: document.getElementById('form-folder'),
    modalFolderPath: document.getElementById('modal-folder-path'),
    inputFolderName: document.getElementById('input-folder-name'),
    errorFolderForm: document.getElementById('error-folder-form'),

    modalConfirm: document.getElementById('modal-confirm'),
    modalConfirmTitle: document.getElementById('modal-confirm-title'),
    modalConfirmMessage: document.getElementById('modal-confirm-message'),
    btnConfirmDelete: document.getElementById('btn-confirm-delete'),
  };

  // Utilities
  function generateId(prefix) {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const value = bytes / Math.pow(1024, index);
    const formatted = index === 0 ? value.toString() : value.toFixed(value >= 10 ? 1 : 2);
    return `${formatted.replace(/\.0+$/, '')} ${units[index]}`;
  }

  function formatDate(timestamp) {
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(timestamp));
    } catch {
      return new Date(timestamp).toLocaleString();
    }
  }

  function getFileExtension(filename) {
    const lastDot = filename.lastIndexOf('.');
    if (lastDot <= 0 || lastDot === filename.length - 1) return '';
    return filename.slice(lastDot + 1).toLowerCase();
  }

  function getDisplayFormat(ext) {
    if (ext === 'jpeg' || ext === 'jpg') return 'JPG';
    return ext.toUpperCase();
  }

  function createSvgIcon(type) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '17');
    svg.setAttribute('height', '17');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (type === 'folder') {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute(
        'd',
        'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'
      );
      svg.appendChild(path);
      return svg;
    }

    if (type === 'jpg') {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '3');
      rect.setAttribute('y', '3');
      rect.setAttribute('width', '18');
      rect.setAttribute('height', '18');
      rect.setAttribute('rx', '2');
      rect.setAttribute('ry', '2');

      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', '8.5');
      circle.setAttribute('cy', '8.5');
      circle.setAttribute('r', '1.5');

      const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      polyline.setAttribute('points', '21 15 16 10 5 21');

      svg.append(rect, circle, polyline);
      return svg;
    }

    // Document icon for PDF, DOCX, XLSX
    const path1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path1.setAttribute('d', 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z');
    const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    polyline.setAttribute('points', '14 2 14 8 20 8');
    const line1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line1.setAttribute('x1', '16');
    line1.setAttribute('y1', '13');
    line1.setAttribute('x2', '8');
    line1.setAttribute('y2', '13');
    const line2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line2.setAttribute('x1', '16');
    line2.setAttribute('y1', '17');
    line2.setAttribute('x2', '8');
    line2.setAttribute('y2', '17');
    svg.append(path1, polyline, line1, line2);
    return svg;
  }

  // IndexedDB Persistence Layer
  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB tidak tersedia'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const database = event.target.result;
        if (!database.objectStoreNames.contains('state')) {
          database.createObjectStore('state', { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains('blobs')) {
          database.createObjectStore('blobs', { keyPath: 'id' });
        }
      };

      request.onsuccess = (event) => {
        resolve(event.target.result);
      };

      request.onerror = () => {
        reject(request.error || new Error('Gagal membuka IndexedDB'));
      };
    });
  }

  function idbGetState() {
    if (useLocalStorageOnly || !db) {
      try {
        const raw = localStorage.getItem(LS_FALLBACK_KEY);
        return Promise.resolve(raw ? JSON.parse(raw) : null);
      } catch {
        return Promise.resolve(null);
      }
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction('state', 'readonly');
      const store = tx.objectStore('state');
      const req = store.get(STATE_KEY);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  }

  function idbSaveState() {
    if (useLocalStorageOnly || !db) {
      try {
        localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(state));
      } catch {
        // Ignore storage quota issues in fallback mode
      }
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction('state', 'readwrite');
      const store = tx.objectStore('state');
      store.put({ key: STATE_KEY, value: state });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function idbPutBlob(id, blob) {
    memoryBlobs.set(id, blob);
    if (useLocalStorageOnly || !db) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readwrite');
      const store = tx.objectStore('blobs');
      store.put({ id, blob });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function idbGetBlob(id) {
    if (useLocalStorageOnly || !db) {
      return Promise.resolve(memoryBlobs.get(id) || null);
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readonly');
      const store = tx.objectStore('blobs');
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result ? req.result.blob : memoryBlobs.get(id) || null);
      req.onerror = () => reject(req.error);
    });
  }

  function idbDeleteBlobs(ids) {
    ids.forEach((id) => memoryBlobs.delete(id));
    if (useLocalStorageOnly || !db || ids.length === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readwrite');
      const store = tx.objectStore('blobs');
      ids.forEach((id) => store.delete(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function createInitialState() {
    const now = Date.now();
    const buckets = [];
    const folders = [];

    DEFAULT_BUCKETS.forEach((template, idx) => {
      const bucketId = `bucket_${idx + 1}`;
      buckets.push({
        id: bucketId,
        name: template.name,
        description: template.description,
        createdAt: now + idx,
      });

      template.folders.forEach((folderName, fIdx) => {
        folders.push({
          id: generateId('fld'),
          bucketId,
          parentPath: '',
          name: folderName,
          fullPath: folderName,
          createdAt: now + fIdx,
        });
      });
    });

    return {
      buckets,
      folders,
      files: [],
      activeBucketId: buckets[0].id,
    };
  }

  // State Helpers
  function getActiveBucket() {
    return state.buckets.find((b) => b.id === state.activeBucketId) || null;
  }

  function getBucketFileCount(bucketId) {
    return state.files.filter((f) => f.bucketId === bucketId).length;
  }

  function getTotalStorageBytes() {
    return state.files.reduce((sum, file) => sum + (file.size || 0), 0);
  }

  function getFolderItemCount(bucketId, folderFullPath) {
    const subfolderCount = state.folders.filter(
      (f) => f.bucketId === bucketId && f.parentPath === folderFullPath
    ).length;
    const fileCount = state.files.filter(
      (f) => f.bucketId === bucketId && f.folderPath === folderFullPath
    ).length;
    return subfolderCount + fileCount;
  }

  function getDisplayPath(bucket, path) {
    if (!bucket) return '';
    return path ? `${bucket.name}/${path}/` : `${bucket.name}/`;
  }

  // Alerts
  function showAlert(message, type = 'success', autoHideMs = 4500) {
    if (alertTimer) {
      clearTimeout(alertTimer);
      alertTimer = null;
    }
    el.alertBanner.hidden = false;
    el.alertBanner.className = `alert-banner ${type === 'error' ? 'is-error' : 'is-success'}`;
    el.alertMessage.textContent = message;

    if (autoHideMs > 0) {
      alertTimer = setTimeout(() => {
        el.alertBanner.hidden = true;
      }, autoHideMs);
    }
  }

  function hideAlert() {
    if (alertTimer) {
      clearTimeout(alertTimer);
      alertTimer = null;
    }
    el.alertBanner.hidden = true;
  }

  // Modals
  function openModal(modalElement, focusTarget) {
    modalElement.hidden = false;
    if (focusTarget) {
      setTimeout(() => focusTarget.focus(), 20);
    }
  }

  function closeModal(modalElement) {
    modalElement.hidden = true;
  }

  function openConfirmModal(title, message, confirmLabel, onConfirm) {
    el.modalConfirmTitle.textContent = title;
    el.modalConfirmMessage.textContent = message;
    el.btnConfirmDelete.textContent = confirmLabel;
    pendingConfirmAction = onConfirm;
    openModal(el.modalConfirm, el.btnConfirmDelete);
  }

  // Mobile Sidebar
  function toggleMobileSidebar(forceOpen) {
    const isOpen = typeof forceOpen === 'boolean' ? forceOpen : !el.sidebar.classList.contains('is-open');
    el.sidebar.classList.toggle('is-open', isOpen);
    el.sidebarBackdrop.hidden = !isOpen;
    el.btnMobileMenu.setAttribute('aria-expanded', String(isOpen));
  }

  // Rendering
  function renderSidebar() {
    el.bucketList.textContent = '';

    if (state.buckets.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'sidebar-empty';
      emptyLi.textContent = 'Belum ada bucket. Klik "Buat bucket" untuk memulai.';
      el.bucketList.appendChild(emptyLi);
    } else {
      state.buckets.forEach((bucket) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `bucket-item-btn${bucket.id === state.activeBucketId ? ' is-active' : ''}`;
        btn.setAttribute('aria-current', bucket.id === state.activeBucketId ? 'page' : 'false');

        const nameSpan = document.createElement('span');
        nameSpan.className = 'bucket-item-name';
        nameSpan.textContent = bucket.name;
        nameSpan.title = bucket.description ? `${bucket.name} — ${bucket.description}` : bucket.name;

        const countSpan = document.createElement('span');
        countSpan.className = 'bucket-item-count';
        countSpan.textContent = String(getBucketFileCount(bucket.id));

        btn.append(nameSpan, countSpan);
        btn.addEventListener('click', () => {
          state.activeBucketId = bucket.id;
          currentPath = '';
          searchQuery = '';
          el.searchInput.value = '';
          el.btnClearSearch.hidden = true;
          idbSaveState();
          renderAll();
          toggleMobileSidebar(false);
        });

        li.appendChild(btn);
        el.bucketList.appendChild(li);
      });
    }

    const totalBytes = getTotalStorageBytes();
    const totalBuckets = state.buckets.length;
    el.storageSummary.textContent = `Total terpakai: ${formatBytes(totalBytes)} di ${totalBuckets} bucket`;
  }

  function renderHeaderAndDropzone() {
    const bucket = getActiveBucket();
    const hasBucket = Boolean(bucket);

    el.btnNewFolder.disabled = !hasBucket;
    el.btnUploadFile.disabled = !hasBucket;
    el.btnDeleteBucket.disabled = !hasBucket;
    el.dropzone.classList.toggle('is-disabled', !hasBucket);

    if (!bucket) {
      el.activeBucketTitle.textContent = 'Tidak ada bucket dipilih';
      el.activeBucketDesc.textContent = 'Buat bucket baru di sidebar kiri untuk mulai menyimpan dokumen.';
      el.dropzoneText.textContent = 'Buat bucket terlebih dahulu untuk mengunggah file.';
      return;
    }

    el.activeBucketTitle.textContent = bucket.name;
    el.activeBucketDesc.textContent = bucket.description || 'Penyimpanan dokumen cloud institusi';
    const targetPath = getDisplayPath(bucket, currentPath);
    el.dropzoneText.textContent = `Seret file ke sini untuk mengunggah ke ${targetPath}`;
  }

  function renderBreadcrumb(bucket, isSearching) {
    el.breadcrumb.textContent = '';

    if (isSearching) {
      el.btnBackFolder.hidden = true;
      const label = document.createElement('span');
      label.className = 'breadcrumb-current';
      label.textContent = `Hasil pencarian: "${searchQuery}"`;
      el.breadcrumb.appendChild(label);
      return;
    }

    if (!bucket) {
      el.btnBackFolder.hidden = true;
      const label = document.createElement('span');
      label.className = 'breadcrumb-current';
      label.textContent = 'Belum ada bucket';
      el.breadcrumb.appendChild(label);
      return;
    }

    el.btnBackFolder.hidden = currentPath === '';

    const segments = currentPath ? currentPath.split('/') : [];

    // Root bucket link
    if (segments.length === 0) {
      const rootSpan = document.createElement('span');
      rootSpan.className = 'breadcrumb-current';
      rootSpan.textContent = `${bucket.name}/`;
      el.breadcrumb.appendChild(rootSpan);
      return;
    }

    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = 'breadcrumb-link';
    rootBtn.textContent = bucket.name;
    rootBtn.addEventListener('click', () => {
      currentPath = '';
      renderAll();
    });
    el.breadcrumb.appendChild(rootBtn);

    segments.forEach((seg, idx) => {
      const sep = document.createElement('span');
      sep.className = 'breadcrumb-sep';
      sep.textContent = '/';
      el.breadcrumb.appendChild(sep);

      const segPath = segments.slice(0, idx + 1).join('/');
      if (idx === segments.length - 1) {
        const currentSpan = document.createElement('span');
        currentSpan.className = 'breadcrumb-current';
        currentSpan.textContent = `${seg}/`;
        el.breadcrumb.appendChild(currentSpan);
      } else {
        const segBtn = document.createElement('button');
        segBtn.type = 'button';
        segBtn.className = 'breadcrumb-link';
        segBtn.textContent = seg;
        segBtn.addEventListener('click', () => {
          currentPath = segPath;
          renderAll();
        });
        el.breadcrumb.appendChild(segBtn);
      }
    });
  }

  function createHighlightedText(text, query) {
    const fragment = document.createDocumentFragment();
    if (!query) {
      fragment.appendChild(document.createTextNode(text));
      return fragment;
    }

    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    let cursor = 0;

    while (cursor < text.length) {
      const matchIndex = lowerText.indexOf(lowerQuery, cursor);
      if (matchIndex === -1) {
        fragment.appendChild(document.createTextNode(text.slice(cursor)));
        break;
      }
      if (matchIndex > cursor) {
        fragment.appendChild(document.createTextNode(text.slice(cursor, matchIndex)));
      }
      const mark = document.createElement('mark');
      mark.className = 'search-highlight';
      mark.textContent = text.slice(matchIndex, matchIndex + query.length);
      fragment.appendChild(mark);
      cursor = matchIndex + query.length;
    }

    return fragment;
  }

  function buildEmptyState(title, desc) {
    const wrapper = document.createElement('div');
    wrapper.className = 'empty-state';

    const pTitle = document.createElement('p');
    pTitle.className = 'empty-state-title';
    pTitle.textContent = title;
    wrapper.appendChild(pTitle);

    if (desc) {
      const pDesc = document.createElement('p');
      pDesc.className = 'empty-state-desc';
      pDesc.textContent = desc;
      wrapper.appendChild(pDesc);
    }

    return wrapper;
  }

  function renderSearchResults() {
    const trimmed = searchQuery.trim();
    const lower = trimmed.toLowerCase();
    const bucketMap = new Map(state.buckets.map((b) => [b.id, b]));

    const matches = state.files
      .filter((file) => file.name.toLowerCase().includes(lower))
      .sort((a, b) => b.uploadedAt - a.uploadedAt);

    el.browserMeta.textContent = `${matches.length} hasil ditemukan`;
    el.browserBody.textContent = '';

    if (matches.length === 0) {
      el.browserBody.appendChild(
        buildEmptyState(
          'Tidak ditemukan',
          `Tidak ada dokumen yang cocok dengan kata kunci "${trimmed}".`
        )
      );
      return;
    }

    const tableWrap = document.createElement('div');
    tableWrap.className = 'table-wrap';
    const table = document.createElement('table');
    table.className = 'storage-table';

    const thead = document.createElement('thead');
    thead.innerHTML = `
      <tr>
        <th>Nama File</th>
        <th>Lokasi</th>
        <th>Format</th>
        <th class="col-num">Ukuran</th>
        <th>Tanggal Unggah</th>
        <th class="col-actions">Aksi</th>
      </tr>
    `;

    const tbody = document.createElement('tbody');

    matches.forEach((file) => {
      const bucket = bucketMap.get(file.bucketId);
      const locationText = bucket
        ? getDisplayPath(bucket, file.folderPath)
        : '(bucket dihapus)';

      const tr = document.createElement('tr');

      // Nama
      const tdName = document.createElement('td');
      const itemCell = document.createElement('div');
      itemCell.className = 'item-cell';
      const iconSpan = document.createElement('span');
      const fmtLower = getDisplayFormat(file.ext).toLowerCase();
      iconSpan.className = `item-icon is-${fmtLower}`;
      iconSpan.appendChild(createSvgIcon(fmtLower));

      const nameSpan = document.createElement('span');
      nameSpan.className = 'item-name-text';
      nameSpan.appendChild(createHighlightedText(file.name, trimmed));

      itemCell.append(iconSpan, nameSpan);
      tdName.appendChild(itemCell);

      // Lokasi
      const tdLoc = document.createElement('td');
      if (bucket) {
        const locBtn = document.createElement('button');
        locBtn.type = 'button';
        locBtn.className = 'location-link';
        locBtn.textContent = locationText;
        locBtn.title = `Buka lokasi ${locationText}`;
        locBtn.addEventListener('click', () => {
          state.activeBucketId = bucket.id;
          currentPath = file.folderPath || '';
          searchQuery = '';
          el.searchInput.value = '';
          el.btnClearSearch.hidden = true;
          idbSaveState();
          renderAll();
        });
        tdLoc.appendChild(locBtn);
      } else {
        tdLoc.textContent = locationText;
      }

      // Format
      const tdType = document.createElement('td');
      const typeSpan = document.createElement('span');
      typeSpan.className = 'type-label';
      typeSpan.textContent = getDisplayFormat(file.ext);
      tdType.appendChild(typeSpan);

      // Ukuran
      const tdSize = document.createElement('td');
      tdSize.className = 'col-num';
      tdSize.textContent = formatBytes(file.size);

      // Tanggal
      const tdDate = document.createElement('td');
      tdDate.className = 'col-date';
      tdDate.textContent = formatDate(file.uploadedAt);

      // Aksi
      const tdActions = document.createElement('td');
      tdActions.className = 'col-actions';
      const actionsGroup = document.createElement('div');
      actionsGroup.className = 'actions-group';

      const btnDownload = document.createElement('button');
      btnDownload.type = 'button';
      btnDownload.className = 'btn-action btn-action-download';
      btnDownload.textContent = 'Unduh';
      btnDownload.addEventListener('click', () => handleDownloadFile(file));

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'btn-action btn-action-delete';
      btnDelete.textContent = 'Hapus';
      btnDelete.addEventListener('click', () => confirmDeleteFile(file));

      actionsGroup.append(btnDownload, btnDelete);
      tdActions.appendChild(actionsGroup);

      tr.append(tdName, tdLoc, tdType, tdSize, tdDate, tdActions);
      tbody.appendChild(tr);
    });

    table.append(thead, tbody);
    tableWrap.appendChild(table);
    el.browserBody.appendChild(tableWrap);
  }

  function renderFolderContents() {
    const bucket = getActiveBucket();
    el.browserBody.textContent = '';

    if (!bucket) {
      el.browserMeta.textContent = '';
      el.browserBody.appendChild(
        buildEmptyState(
          'Belum ada bucket tersedia.',
          'Klik tombol "Buat bucket" di sebelah kiri untuk membuat penyimpanan baru.'
        )
      );
      return;
    }

    const foldersHere = state.folders
      .filter((f) => f.bucketId === bucket.id && f.parentPath === currentPath)
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));

    const filesHere = state.files
      .filter((f) => f.bucketId === bucket.id && f.folderPath === currentPath)
      .sort((a, b) => b.uploadedAt - a.uploadedAt);

    el.browserMeta.textContent = `${foldersHere.length} folder · ${filesHere.length} file`;

    if (foldersHere.length === 0 && filesHere.length === 0) {
      el.browserBody.appendChild(
        buildEmptyState('Folder ini kosong. Unggah file atau buat folder baru.')
      );
      return;
    }

    const tableWrap = document.createElement('div');
    tableWrap.className = 'table-wrap';
    const table = document.createElement('table');
    table.className = 'storage-table';

    const thead = document.createElement('thead');
    thead.innerHTML = `
      <tr>
        <th>Nama</th>
        <th>Format</th>
        <th class="col-num">Ukuran</th>
        <th>Tanggal Unggah</th>
        <th class="col-actions">Aksi</th>
      </tr>
    `;

    const tbody = document.createElement('tbody');

    // Render folders first
    foldersHere.forEach((folder) => {
      const tr = document.createElement('tr');
      tr.className = 'is-folder-row';

      const openFolder = () => {
        currentPath = folder.fullPath;
        renderAll();
      };

      tr.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        openFolder();
      });

      const tdName = document.createElement('td');
      const itemCell = document.createElement('div');
      itemCell.className = 'item-cell';

      const iconSpan = document.createElement('span');
      iconSpan.className = 'item-icon is-folder';
      iconSpan.appendChild(createSvgIcon('folder'));

      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'item-name-btn';
      nameBtn.textContent = folder.name;
      nameBtn.addEventListener('click', openFolder);

      itemCell.append(iconSpan, nameBtn);
      tdName.appendChild(itemCell);

      const tdType = document.createElement('td');
      const typeSpan = document.createElement('span');
      typeSpan.className = 'type-label';
      typeSpan.textContent = 'Folder';
      tdType.appendChild(typeSpan);

      const tdSize = document.createElement('td');
      tdSize.className = 'col-num';
      const itemCount = getFolderItemCount(bucket.id, folder.fullPath);
      tdSize.textContent = `${itemCount} item`;

      const tdDate = document.createElement('td');
      tdDate.className = 'col-date';
      tdDate.textContent = '—';

      const tdActions = document.createElement('td');
      tdActions.className = 'col-actions';
      const actionsGroup = document.createElement('div');
      actionsGroup.className = 'actions-group';

      const btnOpen = document.createElement('button');
      btnOpen.type = 'button';
      btnOpen.className = 'btn-action';
      btnOpen.textContent = 'Buka';
      btnOpen.addEventListener('click', openFolder);

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'btn-action btn-action-delete';
      btnDelete.textContent = 'Hapus';
      btnDelete.addEventListener('click', () => confirmDeleteFolder(folder));

      actionsGroup.append(btnOpen, btnDelete);
      tdActions.appendChild(actionsGroup);

      tr.append(tdName, tdType, tdSize, tdDate, tdActions);
      tbody.appendChild(tr);
    });

    // Render files
    filesHere.forEach((file) => {
      const tr = document.createElement('tr');
      const fmt = getDisplayFormat(file.ext);
      const fmtLower = fmt.toLowerCase();

      const tdName = document.createElement('td');
      const itemCell = document.createElement('div');
      itemCell.className = 'item-cell';

      const iconSpan = document.createElement('span');
      iconSpan.className = `item-icon is-${fmtLower}`;
      iconSpan.appendChild(createSvgIcon(fmtLower));

      const nameSpan = document.createElement('span');
      nameSpan.className = 'item-name-text';
      nameSpan.textContent = file.name;

      itemCell.append(iconSpan, nameSpan);
      tdName.appendChild(itemCell);

      const tdType = document.createElement('td');
      const typeSpan = document.createElement('span');
      typeSpan.className = 'type-label';
      typeSpan.textContent = fmt;
      tdType.appendChild(typeSpan);

      const tdSize = document.createElement('td');
      tdSize.className = 'col-num';
      tdSize.textContent = formatBytes(file.size);

      const tdDate = document.createElement('td');
      tdDate.className = 'col-date';
      tdDate.textContent = formatDate(file.uploadedAt);

      const tdActions = document.createElement('td');
      tdActions.className = 'col-actions';
      const actionsGroup = document.createElement('div');
      actionsGroup.className = 'actions-group';

      const btnDownload = document.createElement('button');
      btnDownload.type = 'button';
      btnDownload.className = 'btn-action btn-action-download';
      btnDownload.textContent = 'Unduh';
      btnDownload.addEventListener('click', () => handleDownloadFile(file));

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'btn-action btn-action-delete';
      btnDelete.textContent = 'Hapus';
      btnDelete.addEventListener('click', () => confirmDeleteFile(file));

      actionsGroup.append(btnDownload, btnDelete);
      tdActions.appendChild(actionsGroup);

      tr.append(tdName, tdType, tdSize, tdDate, tdActions);
      tbody.appendChild(tr);
    });

    table.append(thead, tbody);
    tableWrap.appendChild(table);
    el.browserBody.appendChild(tableWrap);
  }

  function renderAll() {
    const bucket = getActiveBucket();
    const isSearching = searchQuery.trim().length > 0;

    renderSidebar();
    renderHeaderAndDropzone();
    renderBreadcrumb(bucket, isSearching);

    if (isSearching) {
      renderSearchResults();
    } else {
      renderFolderContents();
    }
  }

  // Actions: Buckets
  function handleCreateBucketSubmit(event) {
    event.preventDefault();
    const rawName = el.inputBucketName.value.trim().toLowerCase();
    const desc = el.inputBucketDesc.value.trim();

    if (!rawName) {
      el.errorBucketForm.textContent = 'Nama bucket wajib diisi.';
      el.errorBucketForm.hidden = false;
      return;
    }

    if (!/^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]?$/.test(rawName)) {
      el.errorBucketForm.textContent =
        'Nama bucket minimal 2 karakter dan hanya boleh huruf kecil, angka, tanda hubung (-), atau garis bawah (_).';
      el.errorBucketForm.hidden = false;
      return;
    }

    const exists = state.buckets.some((b) => b.name.toLowerCase() === rawName);
    if (exists) {
      el.errorBucketForm.textContent = `Bucket dengan nama "${rawName}" sudah ada.`;
      el.errorBucketForm.hidden = false;
      return;
    }

    const newBucket = {
      id: generateId('bucket'),
      name: rawName,
      description: desc || 'Penyimpanan dokumen akademik',
      createdAt: Date.now(),
    };

    state.buckets.push(newBucket);
    state.activeBucketId = newBucket.id;
    currentPath = '';
    searchQuery = '';
    el.searchInput.value = '';
    el.btnClearSearch.hidden = true;

    idbSaveState();
    closeModal(el.modalBucket);
    renderAll();
    showAlert(`Bucket "${newBucket.name}" berhasil dibuat.`);
  }

  function confirmDeleteBucket() {
    const bucket = getActiveBucket();
    if (!bucket) return;

    const fileCount = getBucketFileCount(bucket.id);
    const folderCount = state.folders.filter((f) => f.bucketId === bucket.id).length;

    const detail =
      fileCount > 0 || folderCount > 0
        ? `Bucket ini berisi ${folderCount} folder dan ${fileCount} file yang akan ikut terhapus.`
        : 'Bucket ini akan dihapus dari penyimpanan.';

    openConfirmModal(
      'Hapus Bucket',
      `Apakah Anda yakin ingin menghapus bucket "${bucket.name}"? ${detail}`,
      'Hapus bucket',
      async () => {
        const deletedFiles = state.files.filter((f) => f.bucketId === bucket.id);
        const deletedFileIds = deletedFiles.map((f) => f.id);

        state.buckets = state.buckets.filter((b) => b.id !== bucket.id);
        state.folders = state.folders.filter((f) => f.bucketId !== bucket.id);
        state.files = state.files.filter((f) => f.bucketId !== bucket.id);
        state.activeBucketId = state.buckets.length > 0 ? state.buckets[0].id : null;
        currentPath = '';

        await idbDeleteBlobs(deletedFileIds);
        await idbSaveState();
        renderAll();
        showAlert(`Bucket "${bucket.name}" telah dihapus.`);
      }
    );
  }

  // Actions: Folders
  function handleCreateFolderSubmit(event) {
    event.preventDefault();
    const bucket = getActiveBucket();
    if (!bucket) return;

    const folderName = el.inputFolderName.value.trim();

    if (!folderName) {
      el.errorFolderForm.textContent = 'Nama folder wajib diisi.';
      el.errorFolderForm.hidden = false;
      return;
    }

    if (folderName.includes('/') || folderName.includes('\\')) {
      el.errorFolderForm.textContent = 'Nama folder tidak boleh mengandung karakter "/" atau "\\".';
      el.errorFolderForm.hidden = false;
      return;
    }

    if (folderName === '.' || folderName === '..') {
      el.errorFolderForm.textContent = 'Nama folder tidak valid.';
      el.errorFolderForm.hidden = false;
      return;
    }

    const duplicate = state.folders.some(
      (f) =>
        f.bucketId === bucket.id &&
        f.parentPath === currentPath &&
        f.name.toLowerCase() === folderName.toLowerCase()
    );

    if (duplicate) {
      el.errorFolderForm.textContent = `Folder "${folderName}" sudah ada di lokasi ini.`;
      el.errorFolderForm.hidden = false;
      return;
    }

    const fullPath = currentPath ? `${currentPath}/${folderName}` : folderName;
    state.folders.push({
      id: generateId('fld'),
      bucketId: bucket.id,
      parentPath: currentPath,
      name: folderName,
      fullPath,
      createdAt: Date.now(),
    });

    idbSaveState();
    closeModal(el.modalFolder);
    renderAll();
    showAlert(`Folder "${folderName}" berhasil dibuat di ${getDisplayPath(bucket, currentPath)}.`);
  }

  function confirmDeleteFolder(folder) {
    const bucket = state.buckets.find((b) => b.id === folder.bucketId);
    const prefix = `${folder.fullPath}/`;

    const affectedFiles = state.files.filter(
      (f) =>
        f.bucketId === folder.bucketId &&
        (f.folderPath === folder.fullPath || f.folderPath.startsWith(prefix))
    );

    const extraMsg =
      affectedFiles.length > 0
        ? ` Terdapat ${affectedFiles.length} file di dalamnya yang akan ikut terhapus.`
        : '';

    openConfirmModal(
      'Hapus Folder',
      `Apakah Anda yakin ingin menghapus folder "${folder.name}" dari ${bucket ? bucket.name : 'bucket'}?${extraMsg}`,
      'Hapus folder',
      async () => {
        const deletedIds = affectedFiles.map((f) => f.id);

        state.folders = state.folders.filter(
          (f) =>
            !(
              f.bucketId === folder.bucketId &&
              (f.fullPath === folder.fullPath || f.fullPath.startsWith(prefix))
            )
        );
        state.files = state.files.filter((f) => !deletedIds.includes(f.id));

        await idbDeleteBlobs(deletedIds);
        await idbSaveState();
        renderAll();
        showAlert(`Folder "${folder.name}" berhasil dihapus.`);
      }
    );
  }

  // Actions: Files
  function resolveUniqueFileName(bucketId, folderPath, originalName) {
    const existingNames = new Set(
      state.files
        .filter((f) => f.bucketId === bucketId && f.folderPath === folderPath)
        .map((f) => f.name.toLowerCase())
    );

    if (!existingNames.has(originalName.toLowerCase())) {
      return originalName;
    }

    const dotIdx = originalName.lastIndexOf('.');
    const base = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
    const ext = dotIdx > 0 ? originalName.slice(dotIdx) : '';

    let counter = 1;
    let candidate = `${base} (${counter})${ext}`;
    while (existingNames.has(candidate.toLowerCase())) {
      counter += 1;
      candidate = `${base} (${counter})${ext}`;
    }
    return candidate;
  }

  async function handleFilesUpload(fileList) {
    const bucket = getActiveBucket();
    if (!bucket) {
      showAlert('Pilih atau buat bucket terlebih dahulu sebelum mengunggah file.', 'error', 6000);
      return;
    }

    const filesArray = Array.from(fileList || []);
    if (filesArray.length === 0) return;

    const accepted = [];
    const rejected = [];

    filesArray.forEach((file) => {
      const ext = getFileExtension(file.name);
      if (ALLOWED_EXTENSIONS.has(ext)) {
        accepted.push({ file, ext });
      } else {
        rejected.push(file.name);
      }
    });

    if (accepted.length > 0) {
      for (const { file, ext } of accepted) {
        const finalName = resolveUniqueFileName(bucket.id, currentPath, file.name);
        const fileId = generateId('file');

        await idbPutBlob(fileId, file);

        state.files.push({
          id: fileId,
          bucketId: bucket.id,
          folderPath: currentPath,
          name: finalName,
          ext,
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          uploadedAt: Date.now(),
        });
      }

      await idbSaveState();
      renderAll();
    }

    if (rejected.length > 0 && accepted.length > 0) {
      showAlert(
        `${accepted.length} file berhasil diunggah. Format ditolak untuk: ${rejected.join(', ')} (hanya mendukung PDF, DOCX, XLSX, JPG).`,
        'error',
        7000
      );
    } else if (rejected.length > 0) {
      showAlert(
        `Gagal mengunggah: ${rejected.join(', ')}. Format file tidak didukung — hanya PDF, DOCX, XLSX, atau JPG yang diperbolehkan.`,
        'error',
        7000
      );
    } else if (accepted.length > 0) {
      const target = getDisplayPath(bucket, currentPath);
      showAlert(
        `${accepted.length} file berhasil diunggah ke ${target}.`,
        'success',
        4500
      );
    }
  }

  async function handleDownloadFile(file) {
    try {
      const blob = await idbGetBlob(file.id);
      if (!blob) {
        showAlert(
          `Isi file "${file.name}" tidak tersedia di penyimpanan lokal saat ini.`,
          'error',
          5000
        );
        return;
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      showAlert(`Gagal mengunduh file "${file.name}".`, 'error', 5000);
    }
  }

  function confirmDeleteFile(file) {
    openConfirmModal(
      'Hapus File',
      `Apakah Anda yakin ingin menghapus file "${file.name}"?`,
      'Hapus file',
      async () => {
        state.files = state.files.filter((f) => f.id !== file.id);
        await idbDeleteBlobs([file.id]);
        await idbSaveState();
        renderAll();
        showAlert(`File "${file.name}" berhasil dihapus.`);
      }
    );
  }

  // Event Binding
  function bindEvents() {
    // Prevent accidental file opening when dropped outside dropzone
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    el.btnMobileMenu.addEventListener('click', () => toggleMobileSidebar());
    el.sidebarBackdrop.addEventListener('click', () => toggleMobileSidebar(false));

    el.btnCloseAlert.addEventListener('click', hideAlert);

    // Search
    el.searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      el.btnClearSearch.hidden = searchQuery.length === 0;
      renderBreadcrumb(getActiveBucket(), searchQuery.trim().length > 0);
      if (searchQuery.trim().length > 0) {
        renderSearchResults();
      } else {
        renderFolderContents();
      }
    });

    el.btnClearSearch.addEventListener('click', () => {
      searchQuery = '';
      el.searchInput.value = '';
      el.btnClearSearch.hidden = true;
      renderAll();
      el.searchInput.focus();
    });

    // Back folder button
    el.btnBackFolder.addEventListener('click', () => {
      if (!currentPath) return;
      const segments = currentPath.split('/');
      segments.pop();
      currentPath = segments.join('/');
      renderAll();
    });

    // Create bucket modal
    el.btnCreateBucket.addEventListener('click', () => {
      el.formBucket.reset();
      el.errorBucketForm.hidden = true;
      toggleMobileSidebar(false);
      openModal(el.modalBucket, el.inputBucketName);
    });
    el.formBucket.addEventListener('submit', handleCreateBucketSubmit);

    // Delete bucket
    el.btnDeleteBucket.addEventListener('click', confirmDeleteBucket);

    // Create folder modal
    el.btnNewFolder.addEventListener('click', () => {
      const bucket = getActiveBucket();
      if (!bucket) return;
      el.formFolder.reset();
      el.errorFolderForm.hidden = true;
      el.modalFolderPath.textContent = getDisplayPath(bucket, currentPath);
      openModal(el.modalFolder, el.inputFolderName);
    });
    el.formFolder.addEventListener('submit', handleCreateFolderSubmit);

    // Confirm delete button
    el.btnConfirmDelete.addEventListener('click', async () => {
      const action = pendingConfirmAction;
      pendingConfirmAction = null;
      closeModal(el.modalConfirm);
      if (typeof action === 'function') {
        await action();
      }
    });

    // Close modals
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const modalId = btn.getAttribute('data-close-modal');
        const targetModal = document.getElementById(modalId);
        if (targetModal) closeModal(targetModal);
      });
    });

    [el.modalBucket, el.modalFolder, el.modalConfirm].forEach((modal) => {
      modal.addEventListener('click', (event) => {
        if (event.target === modal) {
          closeModal(modal);
        }
      });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeModal(el.modalBucket);
        closeModal(el.modalFolder);
        closeModal(el.modalConfirm);
        toggleMobileSidebar(false);
      }
    });

    // Upload via button
    el.btnUploadFile.addEventListener('click', () => {
      if (!getActiveBucket()) return;
      el.fileInput.click();
    });

    el.fileInput.addEventListener('change', async (event) => {
      if (event.target.files && event.target.files.length > 0) {
        await handleFilesUpload(event.target.files);
        el.fileInput.value = '';
      }
    });

    // Upload via dropzone click, keyboard, or drag & drop
    el.dropzone.addEventListener('click', () => {
      if (!getActiveBucket()) return;
      el.fileInput.click();
    });

    el.dropzone.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && getActiveBucket()) {
        event.preventDefault();
        el.fileInput.click();
      }
    });

    el.dropzone.addEventListener('dragenter', (event) => {
      event.preventDefault();
      if (!getActiveBucket()) return;
      el.dropzone.classList.add('is-dragover');
    });

    el.dropzone.addEventListener('dragover', (event) => {
      event.preventDefault();
      if (!getActiveBucket()) return;
      event.dataTransfer.dropEffect = 'copy';
      el.dropzone.classList.add('is-dragover');
    });

    el.dropzone.addEventListener('dragleave', (event) => {
      if (!el.dropzone.contains(event.relatedTarget)) {
        el.dropzone.classList.remove('is-dragover');
      }
    });

    el.dropzone.addEventListener('drop', async (event) => {
      event.preventDefault();
      el.dropzone.classList.remove('is-dragover');
      if (!getActiveBucket()) return;
      if (event.dataTransfer && event.dataTransfer.files) {
        await handleFilesUpload(event.dataTransfer.files);
      }
    });
  }

  // Initialization
  async function init() {
    try {
      db = await openDatabase();
    } catch {
      useLocalStorageOnly = true;
    }

    try {
      const saved = await idbGetState();
      if (saved && Array.isArray(saved.buckets)) {
        state = saved;
        if (state.buckets.length > 0 && !state.buckets.some((b) => b.id === state.activeBucketId)) {
          state.activeBucketId = state.buckets[0].id;
        }
      } else {
        state = createInitialState();
        await idbSaveState();
      }
    } catch {
      state = createInitialState();
    }

    bindEvents();
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
