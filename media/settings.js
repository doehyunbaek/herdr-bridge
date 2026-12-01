(function () {
  const vscode = acquireVsCodeApi();

  /** @type {Array<{id: string, title: string, description?: string, fields: Array<{key: string, label: string, description: string, type: string, default: unknown, enum?: string[], enumLabels?: Record<string, string>, minimum?: number, maximum?: number, placeholder?: string}>}>} */
  let sections = [];
  /** @type {Record<string, unknown>} */
  let values = {};
  let activeSectionId = 'general';
  /** @type {any} */
  let connection = null;
  /** @type {{ documentation?: string, reportIssue?: string }} */
  let docLinks = {};
  let statusBannerTimer = null;

  function createMenuEditorState() {
    return {
      order: [],
      checked: new Set(),
      labels: {},
      badges: {},
      defaultMainActions: [],
      defaultOrder: [],
      draggedIndex: null,
      dirty: false,
    };
  }

  const terminalMenuState = createMenuEditorState();
  const spaceMenuState = createMenuEditorState();

  const navList = document.getElementById('settings-nav-list');
  const sectionTitle = document.getElementById('section-title');
  const sectionDescription = document.getElementById('section-description');
  const fieldsEl = document.getElementById('settings-fields');
  const connectionStatusSection = document.getElementById('connection-status-section');
  const terminalMenuActions = document.getElementById('terminal-menu-actions');
  const terminalMenuList = document.getElementById('terminal-menu-list');
  const resetTerminalMenuBtn = document.getElementById('reset-terminal-menu');
  const spaceMenuActions = document.getElementById('space-menu-actions');
  const spaceMenuList = document.getElementById('space-menu-list');
  const resetSpaceMenuBtn = document.getElementById('reset-space-menu');
  const statusBanner = document.getElementById('status-banner');
  const saveBtn = document.getElementById('save-settings');
  const linkVsCodeBtn = document.getElementById('settings-link-vscode');
  const linkDocumentationBtn = document.getElementById('settings-link-documentation');
  const linkReportIssueBtn = document.getElementById('settings-link-report-issue');

  const EXTRA_SECTIONS = [
    {
      id: 'terminalMenu',
      navLabel: 'Terminal Menu',
      title: 'Terminal Menu',
      description: 'Configure and drag to reorder terminal quick hover buttons and context menu actions.',
    },
    {
      id: 'spaceMenu',
      navLabel: 'Space Menu',
      title: 'Space Menu',
      description: 'Configure and drag to reorder Space quick hover buttons and context menu actions.',
    },
  ];

  function loadMenuState(state, raw) {
    state.dirty = false;
    state.draggedIndex = null;
    if (!raw || typeof raw !== 'object') {
      state.order = [];
      state.checked = new Set();
      state.labels = {};
      state.badges = {};
      state.defaultMainActions = [];
      state.defaultOrder = [];
      return;
    }
    state.order = Array.isArray(raw.order) ? [...raw.order] : [];
    state.checked = new Set(Array.isArray(raw.mainActions) ? raw.mainActions : []);
    state.labels = raw.labels || {};
    state.badges = raw.badges || {};
    state.defaultMainActions = Array.isArray(raw.defaultMainActions)
      ? [...raw.defaultMainActions]
      : [];
    state.defaultOrder = Array.isArray(raw.defaultOrder)
      ? [...raw.defaultOrder]
      : [...state.order];
  }

  function applyMenuDefaults(state) {
    state.order = [...state.defaultOrder];
    state.checked = new Set(state.defaultMainActions);
    state.dirty = true;
  }

  function clearDragState(listEl) {
    listEl.querySelectorAll('.menu-editor-row').forEach((row) => {
      row.classList.remove('is-dragging', 'drag-over');
    });
  }

  function reorderMenuItem(listEl, state, fromIndex, toIndex) {
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= state.order.length ||
      toIndex >= state.order.length
    ) {
      return;
    }
    const next = [...state.order];
    const [item] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, item);
    state.order = next;
    state.dirty = true;
    renderMenuEditorList(listEl, state);
  }

  function renderMenuEditorList(listEl, state) {
    if (!listEl) {
      return;
    }
    listEl.innerHTML = '';

    state.order.forEach((actionId, index) => {
      const row = document.createElement('div');
      row.className = 'menu-editor-row';
      row.dataset.index = String(index);
      row.dataset.action = actionId;

      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'menu-editor-drag-handle';
      handle.title = 'Drag to reorder';
      handle.setAttribute('aria-label', 'Drag to reorder');
      handle.draggable = true;
      handle.textContent = '⋮⋮';

      handle.addEventListener('dragstart', (event) => {
        state.draggedIndex = index;
        row.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(index));
        }
      });

      handle.addEventListener('dragend', () => {
        state.draggedIndex = null;
        clearDragState(listEl);
      });

      row.addEventListener('dragover', (event) => {
        event.preventDefault();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = 'move';
        }
        row.classList.add('drag-over');
      });

      row.addEventListener('dragleave', () => {
        row.classList.remove('drag-over');
      });

      row.addEventListener('drop', (event) => {
        event.preventDefault();
        const rawFrom = event.dataTransfer?.getData('text/plain');
        const fromIndex =
          state.draggedIndex !== null
            ? state.draggedIndex
            : rawFrom !== undefined && rawFrom !== ''
              ? Number(rawFrom)
              : Number.NaN;
        reorderMenuItem(listEl, state, fromIndex, index);
        state.draggedIndex = null;
        clearDragState(listEl);
      });

      const checkWrap = document.createElement('label');
      checkWrap.className = 'menu-editor-check-wrap';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = state.checked.has(actionId);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          state.checked.add(actionId);
        } else {
          state.checked.delete(actionId);
        }
        state.dirty = true;
      });

      const label = document.createElement('span');
      label.className = 'menu-editor-label';
      label.textContent = state.labels[actionId] || actionId;

      checkWrap.appendChild(checkbox);
      checkWrap.appendChild(label);

      row.appendChild(handle);
      row.appendChild(checkWrap);

      const badgeText = state.badges[actionId];
      if (badgeText) {
        const badge = document.createElement('span');
        badge.className = 'menu-editor-badge';
        badge.textContent = badgeText;
        row.appendChild(badge);
      }

      listEl.appendChild(row);
    });
  }

  function renderNav() {
    navList.innerHTML = '';
    for (const section of sections) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `settings-nav-item${section.id === activeSectionId ? ' active' : ''}`;
      button.dataset.section = section.id;
      button.textContent = section.title;
      button.addEventListener('click', () => {
        activeSectionId = section.id;
        renderNav();
        renderSection(section.id);
      });
      navList.appendChild(button);
    }

    for (const extra of EXTRA_SECTIONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `settings-nav-item${extra.id === activeSectionId ? ' active' : ''}`;
      button.dataset.section = extra.id;
      button.textContent = extra.navLabel;
      button.addEventListener('click', () => {
        activeSectionId = extra.id;
        renderNav();
        renderSection(extra.id);
      });
      navList.appendChild(button);
    }
  }

  function renderField(field) {
    const wrapper = document.createElement('div');
    wrapper.className = 'settings-field';

    const label = document.createElement('label');
    label.className = 'settings-label';
    label.textContent = field.label;
    wrapper.appendChild(label);

    const description = document.createElement('div');
    description.className = 'settings-description';
    description.textContent = field.description;
    wrapper.appendChild(description);

    if (field.type === 'boolean') {
      const row = document.createElement('label');
      row.className = 'settings-checkbox-row';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.key = field.key;
      input.checked = Boolean(values[field.key]);
      input.addEventListener('change', () => {
        values[field.key] = input.checked;
      });
      const text = document.createElement('span');
      text.textContent = field.label;
      row.appendChild(input);
      row.appendChild(text);
      wrapper.appendChild(row);
      return wrapper;
    }

    if (field.type === 'enum' && field.enum) {
      const select = document.createElement('select');
      select.className = 'settings-select';
      select.dataset.key = field.key;
      for (const option of field.enum) {
        const el = document.createElement('option');
        el.value = option;
        el.textContent = field.enumLabels?.[option] || option;
        select.appendChild(el);
      }
      select.value = String(values[field.key] ?? field.default);
      select.addEventListener('change', () => {
        values[field.key] = select.value;
      });
      wrapper.appendChild(select);
      return wrapper;
    }

    const input = document.createElement('input');
    input.className = 'settings-input';
    input.dataset.key = field.key;
    input.type = field.type === 'number' ? 'number' : 'text';
    if (field.placeholder) {
      input.placeholder = field.placeholder;
    }
    if (field.minimum !== undefined) {
      input.min = String(field.minimum);
    }
    if (field.maximum !== undefined) {
      input.max = String(field.maximum);
    }
    input.value = String(values[field.key] ?? field.default);
    input.addEventListener('input', () => {
      if (field.type === 'number') {
        const raw = input.value.trim();
        values[field.key] = raw === '' ? field.default : Number(raw);
      } else {
        values[field.key] = input.value;
      }
    });
    wrapper.appendChild(input);
    return wrapper;
  }

  function renderConnectionStatusSection() {
    if (!connectionStatusSection) {
      return;
    }
    connectionStatusSection.innerHTML = '';
    if (!connection) {
      return;
    }

    const title = document.createElement('h3');
    title.className = 'connection-card-title';
    title.textContent = 'Live Environment Status';
    connectionStatusSection.appendChild(title);

    const rowsWrap = document.createElement('div');
    rowsWrap.className = 'connection-status-rows';

    const stateLabel =
      connection.state === 'connected'
        ? 'Connected'
        : connection.state === 'connecting'
          ? 'Connecting…'
          : 'Disconnected';

    const rows = [
      {
        key: 'Status',
        value: stateLabel,
        dot: connection.state || 'disconnected',
      },
      {
        key: 'hc CLI',
        value: connection.hcCli?.installed
          ? connection.hcCli.version || connection.hcCli.path || 'Installed'
          : 'Not found',
      },
      {
        key: 'Daemon',
        value: connection.daemon?.running
          ? [
              connection.daemon.version ? `v${connection.daemon.version}` : 'Running',
              connection.daemon.pid ? `PID ${connection.daemon.pid}` : '',
            ]
              .filter(Boolean)
              .join(' · ')
          : connection.hcCli?.installed
            ? 'Stopped'
            : 'Disconnected',
      },
      {
        key: 'Socket',
        value: connection.daemon?.socketPath || '—',
      },
      {
        key: 'herdr-app',
        value: connection.herdrApp?.installed
          ? connection.herdrApp.path || 'Available'
          : 'Not found (Spaces read-only)',
      },
    ];

    for (const entry of rows) {
      const row = document.createElement('div');
      row.className = 'connection-status-row';

      const k = document.createElement('span');
      k.className = 'connection-status-key';
      k.textContent = entry.key;

      const v = document.createElement('span');
      v.className = 'connection-status-val';
      if (entry.dot) {
        const dot = document.createElement('span');
        dot.className = `connection-status-dot ${entry.dot}`;
        v.appendChild(dot);
      }
      const txt = document.createElement('span');
      txt.textContent = entry.value;
      v.appendChild(txt);

      row.appendChild(k);
      row.appendChild(v);
      rowsWrap.appendChild(row);
    }

    connectionStatusSection.appendChild(rowsWrap);

    const actions = document.createElement('div');
    actions.className = 'connection-status-actions';

    const addBtn = (label, action, primary = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `settings-btn${primary ? ' settings-btn-primary' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        vscode.postMessage({ type: 'connectionAction', action });
      });
      actions.appendChild(btn);
    };

    addBtn('Refresh', 'refresh');
    if (!connection.hcCli?.installed) {
      addBtn('Install hc', 'installCore', true);
    } else if (!connection.daemon?.running) {
      addBtn('Start Daemon', 'startDaemon', true);
    }
    if (connection.daemon?.socketPath) {
      addBtn('Copy Socket Path', 'copySocket');
    }

    connectionStatusSection.appendChild(actions);
  }

  function renderSection(sectionId) {
    fieldsEl.innerHTML = '';
    connectionStatusSection.classList.add('hidden');
    terminalMenuActions.classList.add('hidden');
    spaceMenuActions.classList.add('hidden');

    if (sectionId === 'terminalMenu') {
      const meta = EXTRA_SECTIONS[0];
      sectionTitle.textContent = meta.title;
      sectionDescription.textContent = meta.description;
      terminalMenuActions.classList.remove('hidden');
      renderMenuEditorList(terminalMenuList, terminalMenuState);
      return;
    }

    if (sectionId === 'spaceMenu') {
      const meta = EXTRA_SECTIONS[1];
      sectionTitle.textContent = meta.title;
      sectionDescription.textContent = meta.description;
      spaceMenuActions.classList.remove('hidden');
      renderMenuEditorList(spaceMenuList, spaceMenuState);
      return;
    }

    const section = sections.find((entry) => entry.id === sectionId);
    if (!section) {
      return;
    }

    sectionTitle.textContent = section.title;
    sectionDescription.textContent = section.description || '';

    for (const field of section.fields || []) {
      fieldsEl.appendChild(renderField(field));
    }

    if (sectionId === 'connection') {
      connectionStatusSection.classList.remove('hidden');
      renderConnectionStatusSection();
    }
  }

  function showStatus(text, kind) {
    if (statusBannerTimer) {
      clearTimeout(statusBannerTimer);
      statusBannerTimer = null;
    }
    statusBanner.textContent = text;
    statusBanner.className = `settings-status ${kind}`;
    statusBanner.classList.remove('hidden');
    statusBannerTimer = setTimeout(() => {
      statusBannerTimer = null;
      statusBanner.classList.add('hidden');
    }, 3000);
  }

  function triggerSave() {
    saveBtn.disabled = true;
    const patch = { ...values };
    if (terminalMenuState.dirty) {
      patch['terminalMenu.mainActions'] = {
        order: [...terminalMenuState.order],
        checked: [...terminalMenuState.checked],
      };
    }
    if (spaceMenuState.dirty) {
      patch['spaceMenu.mainActions'] = {
        order: [...spaceMenuState.order],
        checked: [...spaceMenuState.checked],
      };
    }
    vscode.postMessage({ type: 'save', patch });
  }

  saveBtn.addEventListener('click', triggerSave);

  resetTerminalMenuBtn.addEventListener('click', () => {
    applyMenuDefaults(terminalMenuState);
    renderMenuEditorList(terminalMenuList, terminalMenuState);
  });

  resetSpaceMenuBtn.addEventListener('click', () => {
    applyMenuDefaults(spaceMenuState);
    renderMenuEditorList(spaceMenuList, spaceMenuState);
  });

  linkVsCodeBtn?.addEventListener('click', () => {
    vscode.postMessage({ type: 'openVsCodeSettings' });
  });

  linkDocumentationBtn?.addEventListener('click', () => {
    if (docLinks.documentation) {
      vscode.postMessage({ type: 'openExternal', href: docLinks.documentation });
    }
  });

  linkReportIssueBtn?.addEventListener('click', () => {
    if (docLinks.reportIssue) {
      vscode.postMessage({ type: 'openExternal', href: docLinks.reportIssue });
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      triggerSave();
    }
  });

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') {
      return;
    }

    if (message.type === 'init') {
      sections = Array.isArray(message.sections) ? message.sections : [];
      values = { ...(message.values || {}) };
      connection = message.connection || null;
      docLinks = message.docLinks || {};
      loadMenuState(terminalMenuState, message.terminalMenu);
      loadMenuState(spaceMenuState, message.spaceMenu);
      saveBtn.disabled = false;
      if (message.activeSection) {
        activeSectionId = message.activeSection;
      }
      renderNav();
      renderSection(activeSectionId);
      return;
    }

    if (message.type === 'connectionStatus') {
      connection = message.connection || null;
      if (activeSectionId === 'connection') {
        renderConnectionStatusSection();
      }
      return;
    }

    if (message.type === 'saved') {
      terminalMenuState.dirty = false;
      spaceMenuState.dirty = false;
      saveBtn.disabled = false;
      showStatus('Settings saved.', 'success');
      renderSection(activeSectionId);
      return;
    }

    if (message.type === 'saveError') {
      saveBtn.disabled = false;
      showStatus(message.error || 'Failed to save settings.', 'error');
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
