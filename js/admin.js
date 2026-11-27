/* ============================================
   AskOli — Admin Dashboard Controller
   Backed by SQLite & HttpOnly Admin Sessions
   ============================================ */

document.addEventListener('DOMContentLoaded', () => {
  // ── DOM References ──
  const loginGate = document.getElementById('admin-login-gate');
  const adminMain = document.getElementById('admin-main');
  const loginForm = document.getElementById('login-form');
  const loginPassword = document.getElementById('login-password');
  const loginError = document.getElementById('login-error');
  const logoutBtn = document.getElementById('logout-btn');

  const navBtns = document.querySelectorAll('.admin-nav-btn');
  const sections = document.querySelectorAll('.admin-section');

  // Knowledge Base section
  const kbTableBody = document.getElementById('kb-table-body');
  const kbSearch = document.getElementById('kb-search');
  const kbFilter = document.getElementById('kb-filter');
  const addEntryBtn = document.getElementById('add-entry-btn');

  // Stats
  const statTotal = document.getElementById('stat-total');
  const statActive = document.getElementById('stat-active');
  const statDraft = document.getElementById('stat-draft');
  const statCategories = document.getElementById('stat-categories');

  // Entry Modal
  const modalBackdrop = document.getElementById('modal-backdrop');
  const modalTitle = document.getElementById('modal-title');
  const entryForm = document.getElementById('entry-form');
  const entryId = document.getElementById('entry-id');
  const entryTitle = document.getElementById('entry-title');
  const entryCategory = document.getElementById('entry-category');
  const entryContent = document.getElementById('entry-content');
  const entrySource = document.getElementById('entry-source');
  const entryStatus = document.getElementById('entry-status');
  const modalCloseBtn = document.getElementById('modal-close');
  const modalCancelBtn = document.getElementById('modal-cancel');

  // Delete confirm modal
  const deleteBackdrop = document.getElementById('delete-backdrop');
  const deleteConfirmBtn = document.getElementById('delete-confirm');
  const deleteCancelBtn = document.getElementById('delete-cancel');
  const deleteCloseBtn = document.getElementById('delete-close');
  let pendingDeleteId = null;

  // Quick Add & Categories
  const qaForm = document.getElementById('quick-add-form');
  const qaCat = document.getElementById('qa-category');
  const catBody = document.getElementById('categories-table-body');
  const newCatInput = document.getElementById('new-category');
  const addCatBtn = document.getElementById('add-category-btn');

  // AI & Voice Settings
  const adminAiEnabled = document.getElementById('admin-ai-enabled');
  const adminAiProvider = document.getElementById('admin-ai-provider');
  const adminAiMode = document.getElementById('admin-ai-mode');
  const adminAiKey = document.getElementById('admin-ai-key');
  const adminAiModel = document.getElementById('admin-ai-model');
  const adminAiModelPresets = document.getElementById('admin-ai-model-presets');
  const adminAiUrl = document.getElementById('admin-ai-url');
  const adminCustomUrlGroup = document.getElementById('admin-custom-url-group');
  const adminAiForm = document.getElementById('admin-ai-form');
  const adminTestAiBtn = document.getElementById('admin-test-ai-btn');
  const adminTestResult = document.getElementById('admin-test-result');
  const adminVoiceAutoread = document.getElementById('admin-voice-autoread');
  const adminVoiceSelect = document.getElementById('admin-voice-select');
  const adminVoiceRate = document.getElementById('admin-voice-rate');
  const adminVoiceRateVal = document.getElementById('admin-voice-rate-val');
  const adminVoicePitch = document.getElementById('admin-voice-pitch');
  const adminVoicePitchVal = document.getElementById('admin-voice-pitch-val');
  const adminTestVoiceBtn = document.getElementById('admin-test-voice-btn');

  // Toast
  const toast = document.getElementById('admin-toast');
  let toastTimeout = null;

  // Cached state from backend
  let entriesCache = [];
  let categoriesCache = [];
  let presetsCache = {};

  if (typeof Particles !== 'undefined') {
    Particles.init('particles-canvas');
  }

  // ── Auth Check ──
  _checkSession();

  async function _checkSession() {
    try {
      const resp = await fetch('/api/admin/me', { credentials: 'same-origin' });
      if (resp.ok) {
        _enterDashboard();
      }
    } catch {
      // Remain on login gate
    }
  }

  function _enterDashboard() {
    loginGate.classList.add('hidden');
    adminMain.classList.add('active');
    _refreshAll();
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.remove('visible');
    try {
      const resp = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: loginPassword.value })
      });
      if (resp.ok) {
        loginPassword.value = '';
        _enterDashboard();
      } else {
        loginError.classList.add('visible');
        loginPassword.value = '';
        loginPassword.focus();
      }
    } catch {
      loginError.classList.add('visible');
    }
  });

  logoutBtn.addEventListener('click', async () => {
    await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    adminMain.classList.remove('active');
    loginGate.classList.remove('hidden');
    loginPassword.value = '';
  });

  // ── Navigation ──
  navBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-section');
      navBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      sections.forEach(s => s.classList.toggle('active', s.id === target));

      if (target === 'section-analytics' && typeof AdminAnalytics !== 'undefined') {
        AdminAnalytics.load();
      } else if (target === 'section-knowledge') {
        _renderTable();
      }
    });
  });

  // ── Load All Backend Data ──
  async function _refreshAll() {
    await Promise.all([_loadKbAndCategories(), _loadSettings()]);
    if (typeof AdminAnalytics !== 'undefined') {
      const activeAnalytics = document.getElementById('section-analytics')?.classList.contains('active');
      if (activeAnalytics) AdminAnalytics.load();
    }
  }

  async function _loadKbAndCategories() {
    try {
      const [kbRes, catRes] = await Promise.all([
        fetch('/api/admin/kb', { credentials: 'same-origin' }),
        fetch('/api/admin/categories', { credentials: 'same-origin' })
      ]);
      if (kbRes.status === 401 || catRes.status === 401) return;

      const kbData = await kbRes.json();
      const catData = await catRes.json();
      entriesCache = kbData.entries || [];
      categoriesCache = catData.categories || [];

      _updateStats();
      _populateFilters();
      _renderTable();
      _renderCategories();
    } catch (err) {
      _showToast('Failed to load knowledge base.', true);
    }
  }

  function _updateStats() {
    const active = entriesCache.filter(e => e.status === 'active').length;
    const draft = entriesCache.filter(e => e.status === 'draft').length;
    statTotal.textContent = entriesCache.length;
    statActive.textContent = active;
    statDraft.textContent = draft;
    statCategories.textContent = categoriesCache.length;
  }

  function _populateFilters() {
    kbFilter.innerHTML = '<option value="">All Categories</option>' +
      categoriesCache.map(c => `<option value="${_escapeHtml(c)}">${_escapeHtml(c)}</option>`).join('');

    const opts = categoriesCache.map(c => `<option value="${_escapeHtml(c)}">${_escapeHtml(c)}</option>`).join('');
    entryCategory.innerHTML = opts;
    if (qaCat) qaCat.innerHTML = opts;
  }

  function _renderTable() {
    const q = kbSearch.value.trim().toLowerCase();
    const cat = kbFilter.value;

    const filtered = entriesCache.filter(e => {
      if (cat && e.category !== cat) return false;
      if (q) {
        return (
          e.title.toLowerCase().includes(q) ||
          e.content.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q)
        );
      }
      return true;
    });

    if (filtered.length === 0) {
      kbTableBody.innerHTML = `
        <tr>
          <td colspan="6" class="empty-state">
            <p>No entries found.</p>
          </td>
        </tr>
      `;
      return;
    }

    kbTableBody.innerHTML = filtered.map(entry => `
      <tr>
        <td class="table-title">${_escapeHtml(entry.title)}</td>
        <td><span class="table-category">${_escapeHtml(entry.category)}</span></td>
        <td>${_escapeHtml(entry.source || '—')}</td>
        <td><span class="table-status ${entry.status}">${entry.status === 'active' ? '● Active' : '◌ Draft'}</span></td>
        <td>${_formatDate(entry.lastUpdated)}</td>
        <td>
          <div class="table-actions">
            <button class="table-action-btn edit" data-id="${_escapeHtml(entry.id)}" title="Edit">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
              </svg>
            </button>
            <button class="table-action-btn delete" data-id="${_escapeHtml(entry.id)}" title="Delete">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-2 14H7L5 6"/>
                <path d="M10 11v6"/><path d="M14 11v6"/>
                <path d="M9 6V4h6v2"/>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    kbTableBody.querySelectorAll('.table-action-btn.edit').forEach(btn => {
      btn.addEventListener('click', () => _openEditModal(btn.dataset.id));
    });
    kbTableBody.querySelectorAll('.table-action-btn.delete').forEach(btn => {
      btn.addEventListener('click', () => _openDeleteConfirm(btn.dataset.id));
    });
  }

  kbSearch.addEventListener('input', _debounce(_renderTable, 250));
  kbFilter.addEventListener('change', _renderTable);

  // ── Entry Modal ──
  addEntryBtn.addEventListener('click', () => {
    modalTitle.textContent = 'Add New Entry';
    entryId.value = '';
    entryTitle.value = '';
    entryCategory.value = categoriesCache[0] || '';
    entryContent.value = '';
    entrySource.value = '';
    entryStatus.value = 'active';
    modalBackdrop.classList.add('active');
  });

  function _openEditModal(id) {
    const entry = entriesCache.find(e => e.id === id);
    if (!entry) return;
    modalTitle.textContent = 'Edit Entry';
    entryId.value = entry.id;
    entryTitle.value = entry.title;
    entryCategory.value = entry.category;
    entryContent.value = entry.content;
    entrySource.value = entry.source || '';
    entryStatus.value = entry.status;
    modalBackdrop.classList.add('active');
  }

  function _closeModal() {
    modalBackdrop.classList.remove('active');
  }

  modalCloseBtn.addEventListener('click', _closeModal);
  modalCancelBtn.addEventListener('click', _closeModal);
  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) _closeModal();
  });

  entryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      title: entryTitle.value.trim(),
      category: entryCategory.value,
      content: entryContent.value.trim(),
      source: entrySource.value.trim(),
      status: entryStatus.value
    };
    if (!payload.title || !payload.content) {
      _showToast('Please fill in the required fields.', true);
      return;
    }

    const isEdit = Boolean(entryId.value);
    const url = isEdit ? `/api/admin/kb/${encodeURIComponent(entryId.value)}` : '/api/admin/kb';
    const method = isEdit ? 'PUT' : 'POST';

    const resp = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (resp.ok) {
      _showToast(isEdit ? 'Entry updated successfully!' : 'Entry added successfully!');
      _closeModal();
      await _loadKbAndCategories();
    } else {
      const err = await resp.json().catch(() => ({}));
      _showToast(err.error || 'Failed to save entry.', true);
    }
  });

  // ── Quick Add Form ──
  if (qaForm) {
    qaForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        title: document.getElementById('qa-title').value.trim(),
        category: qaCat.value,
        content: document.getElementById('qa-content').value.trim(),
        source: document.getElementById('qa-source').value.trim(),
        status: document.getElementById('qa-status').value
      };
      if (!payload.title || !payload.content) return;

      const resp = await fetch('/api/admin/kb', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (resp.ok) {
        qaForm.reset();
        _showToast('Entry added successfully!');
        await _loadKbAndCategories();
      } else {
        _showToast('Failed to add entry.', true);
      }
    });
  }

  // ── Delete Entry ──
  function _openDeleteConfirm(id) {
    pendingDeleteId = id;
    deleteBackdrop.classList.add('active');
  }

  function _closeDeleteConfirm() {
    deleteBackdrop.classList.remove('active');
    pendingDeleteId = null;
  }

  deleteConfirmBtn.addEventListener('click', async () => {
    if (!pendingDeleteId) return;
    const resp = await fetch(`/api/admin/kb/${encodeURIComponent(pendingDeleteId)}`, {
      method: 'DELETE',
      credentials: 'same-origin'
    });
    if (resp.ok) {
      _showToast('Entry deleted.');
      _closeDeleteConfirm();
      await _loadKbAndCategories();
    } else {
      _showToast('Failed to delete entry.', true);
    }
  });

  deleteCancelBtn.addEventListener('click', _closeDeleteConfirm);
  deleteCloseBtn.addEventListener('click', _closeDeleteConfirm);
  deleteBackdrop.addEventListener('click', (e) => {
    if (e.target === deleteBackdrop) _closeDeleteConfirm();
  });

  // ── Categories ──
  function _renderCategories() {
    if (!catBody) return;
    const catCounts = {};
    entriesCache.forEach(e => {
      catCounts[e.category] = (catCounts[e.category] || 0) + 1;
    });

    catBody.innerHTML = categoriesCache.map(cat => `
      <tr>
        <td class="table-title">${_escapeHtml(cat)}</td>
        <td>${catCounts[cat] || 0}</td>
        <td>
          <button class="table-action-btn delete" data-cat="${_escapeHtml(cat)}" title="Delete category">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6l-2 14H7L5 6"/>
              <path d="M10 11v6"/><path d="M14 11v6"/>
              <path d="M9 6V4h6v2"/>
            </svg>
          </button>
        </td>
      </tr>
    `).join('');

    catBody.querySelectorAll('.table-action-btn.delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        const cat = btn.dataset.cat;
        if (!confirm(`Delete category "${cat}"? Entries with this category will not be deleted.`)) return;
        const resp = await fetch(`/api/admin/categories/${encodeURIComponent(cat)}`, {
          method: 'DELETE',
          credentials: 'same-origin'
        });
        if (resp.ok) {
          _showToast(`Category "${cat}" deleted.`);
          await _loadKbAndCategories();
        }
      });
    });
  }

  if (addCatBtn) {
    addCatBtn.addEventListener('click', async () => {
      const name = newCatInput.value.trim();
      if (!name) return;
      const resp = await fetch('/api/admin/categories', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (resp.ok) {
        newCatInput.value = '';
        _showToast(`Category "${name}" added!`);
        await _loadKbAndCategories();
      }
    });
  }

  // ── AI & Voice Settings ──
  async function _loadSettings() {
    try {
      const resp = await fetch('/api/admin/settings', { credentials: 'same-origin' });
      if (!resp.ok) return;
      const data = await resp.json();
      presetsCache = data.presets || {};

      if (data.ai) {
        adminAiEnabled.checked = Boolean(data.ai.enabled);
        adminAiProvider.value = data.ai.provider || 'gemini';
        adminAiMode.value = data.ai.mode || 'hybrid_rag';
        adminAiKey.value = data.ai.apiKey || '';
        adminAiModel.value = data.ai.model || 'gemini-3.5-flash';
        adminAiUrl.value = data.ai.customBaseUrl || 'http://localhost:11434/v1';
        adminCustomUrlGroup.style.display = data.ai.provider === 'custom' ? 'block' : 'none';
        _populateModelPresets(adminAiProvider.value);
      }

      if (data.voice) {
        adminVoiceAutoread.checked = Boolean(data.voice.autoRead);
        adminVoiceRate.value = data.voice.rate ?? 1.0;
        adminVoiceRateVal.textContent = parseFloat(adminVoiceRate.value).toFixed(1) + 'x';
        adminVoicePitch.value = data.voice.pitch ?? 1.0;
        const p = parseFloat(adminVoicePitch.value);
        adminVoicePitchVal.textContent = p < 0.9 ? 'Deep' : p > 1.1 ? 'High' : 'Normal';
        _populateVoiceSelect(data.voice.voiceURI || '');
      }
    } catch {
      // Non-fatal
    }
  }

  function _populateModelPresets(prov) {
    const preset = presetsCache[prov];
    adminAiModelPresets.innerHTML = '<option value="">Presets</option>';
    if (preset && preset.models) {
      preset.models.forEach(m => {
        adminAiModelPresets.innerHTML += `<option value="${_escapeHtml(m)}">${_escapeHtml(m)}</option>`;
      });
    }
  }

  function _populateVoiceSelect(savedUri = '') {
    if (!adminVoiceSelect || typeof VoiceEngine === 'undefined') return;
    const voices = VoiceEngine.getVoices();
    if (voices.length === 0) {
      adminVoiceSelect.innerHTML = '<option value="">Default Browser Voice</option>';
      return;
    }
    const enVoices = voices.filter(v => v.lang.startsWith('en'));
    const tlVoices = voices.filter(v => v.lang.startsWith('fil') || v.lang.startsWith('tl'));
    const otherVoices = voices.filter(v => !v.lang.startsWith('en') && !v.lang.startsWith('fil') && !v.lang.startsWith('tl'));

    const buildGroup = (label, list) => {
      if (list.length === 0) return '';
      return `<optgroup label="${label}">` + list.map(v => {
        const sel = (v.voiceURI === savedUri || v.name === savedUri) ? 'selected' : '';
        return `<option value="${_escapeHtml(v.voiceURI)}" ${sel}>${_escapeHtml(v.name)} (${_escapeHtml(v.lang)})</option>`;
      }).join('') + '</optgroup>';
    };

    adminVoiceSelect.innerHTML =
      buildGroup('Filipino / Tagalog', tlVoices) +
      buildGroup('English Voices', enVoices) +
      buildGroup('Other Installed Voices', otherVoices);
  }

  if (typeof VoiceEngine !== 'undefined') {
    VoiceEngine.onVoicesReady(() => _populateVoiceSelect(adminVoiceSelect.value));
  }

  adminAiProvider.addEventListener('change', () => {
    const prov = adminAiProvider.value;
    adminCustomUrlGroup.style.display = prov === 'custom' ? 'block' : 'none';
    _populateModelPresets(prov);
    const preset = presetsCache[prov];
    if (preset) adminAiModel.value = preset.defaultModel;
  });

  adminAiModelPresets.addEventListener('change', () => {
    if (adminAiModelPresets.value) adminAiModel.value = adminAiModelPresets.value;
  });

  adminVoiceRate.addEventListener('input', () => {
    adminVoiceRateVal.textContent = parseFloat(adminVoiceRate.value).toFixed(1) + 'x';
  });

  adminVoicePitch.addEventListener('input', () => {
    const val = parseFloat(adminVoicePitch.value);
    adminVoicePitchVal.textContent = val < 0.9 ? 'Deep' : val > 1.1 ? 'High' : 'Normal';
  });

  adminTestVoiceBtn.addEventListener('click', () => {
    if (typeof VoiceEngine === 'undefined') return;
    VoiceEngine.speak('Hello! I am AskOli, your voice information assistant for Olivarez College.', {
      force: true,
      rate: parseFloat(adminVoiceRate.value),
      pitch: parseFloat(adminVoicePitch.value),
      voiceURI: adminVoiceSelect.value
    });
  });

  adminTestAiBtn.addEventListener('click', async () => {
    adminTestResult.style.display = 'block';
    adminTestResult.style.background = 'rgba(255,255,255,0.05)';
    adminTestResult.style.color = 'var(--text-secondary)';
    adminTestResult.textContent = 'Testing connection...';

    const resp = await fetch('/api/admin/settings/test-ai', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: adminAiEnabled.checked,
        provider: adminAiProvider.value,
        mode: adminAiMode.value,
        apiKey: adminAiKey.value.trim(),
        model: adminAiModel.value.trim(),
        customBaseUrl: adminAiUrl.value.trim()
      })
    });
    const res = await resp.json();
    adminTestResult.textContent = res.message;
    adminTestResult.style.background = res.success ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)';
    adminTestResult.style.color = res.success ? 'var(--status-online)' : 'var(--status-error)';
  });

  adminAiForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const resp = await fetch('/api/admin/settings', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ai: {
          enabled: adminAiEnabled.checked,
          provider: adminAiProvider.value,
          mode: adminAiMode.value,
          apiKey: adminAiKey.value.trim(),
          model: adminAiModel.value.trim(),
          customBaseUrl: adminAiUrl.value.trim()
        },
        voice: {
          autoRead: adminVoiceAutoread.checked,
          voiceURI: adminVoiceSelect.value,
          rate: parseFloat(adminVoiceRate.value),
          pitch: parseFloat(adminVoicePitch.value)
        }
      })
    });
    if (resp.ok) {
      _showToast('AI & Voice Settings saved successfully!');
    } else {
      _showToast('Failed to save settings.', true);
    }
  });

  // ── Utilities ──
  function _showToast(msg, isError = false) {
    toast.textContent = msg;
    toast.className = 'toast visible' + (isError ? ' error' : '');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove('visible'), 3000);
  }

  function _escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function _formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function _debounce(fn, ms) {
    let timer;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }
});
