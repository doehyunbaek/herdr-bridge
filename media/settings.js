(function () {
  const vscode = acquireVsCodeApi();

  /** @type {Array<{id: string, title: string, description?: string, fields: Array<{key: string, label: string, description: string, type: string, default: unknown, enum?: string[], enumLabels?: Record<string, string>, minimum?: number, maximum?: number, placeholder?: string}>}>} */
  let sections = [];
  /** @type {Record<string, unknown>} */
  let values = {};
  let activeSectionId = 'general';
  /** @type {any} */
  let connection = null;
  /** @type {any} */
  let machinesData = null;
  let manualTarget = '';
  let manualName = '';
  let manualVia = '';
  let manualSession = '';
  let manualAdvancedOpen = false;
  let lastManualKey = '';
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
  const machinesSection = document.getElementById('machines-section');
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
      id: 'machines',
      navLabel: 'Machines',
      title: 'Machines',
      description:
        'Connect remote machines over SSH so herdr-core agents keep running there while your laptop sleeps.',
    },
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

  function isHostAdded(alias, addedList) {
    return addedList.some((m) => m.target === alias || m.name === alias || m.host === alias);
  }

  function createMachineActionButton(label, onClick, opts = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    let cls = 'settings-btn';
    if (opts.primary) {
      cls += ' settings-btn-primary';
    }
    if (opts.danger) {
      cls += ' settings-btn-danger';
    }
    btn.className = cls;
    btn.textContent = label;
    if (opts.disabled) {
      btn.disabled = true;
    }
    if (opts.title) {
      btn.title = opts.title;
    }
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderMachineStateNotice(state) {
    if (!state || state.status === 'adding') {
      return null;
    }
    const box = document.createElement('div');
    box.className = `machine-notice${state.status === 'error' ? ' error' : ''}`;

    const msg = document.createElement('div');
    msg.textContent = state.message || 'Operation failed.';
    box.appendChild(msg);

    if (state.command) {
      const code = document.createElement('div');
      code.className = 'machine-code';
      code.textContent = state.command;
      box.appendChild(code);

      const actions = document.createElement('div');
      actions.className = 'machine-notice-actions';
      actions.appendChild(
        createMachineActionButton(
          'Run in Terminal',
          () => {
            vscode.postMessage({
              type: 'runMachineCommand',
              command: state.command,
              title: 'Add Herdr Machine',
            });
          },
          { primary: true }
        )
      );
      actions.appendChild(
        createMachineActionButton('Copy Command', () => {
          vscode.postMessage({ type: 'copyCommand', command: state.command });
        })
      );
      box.appendChild(actions);
    }
    return box;
  }

  function renderMachinesSection() {
    if (!machinesSection) {
      return;
    }
    machinesSection.innerHTML = '';

    const data = machinesData || {
      daemonRunning: Boolean(connection?.daemon?.running),
      machines: [],
      sshHosts: null,
      states: {},
      macInfo: {},
    };

    if (!data.daemonRunning) {
      const card = document.createElement('div');
      card.className = 'machines-card';
      const notice = document.createElement('div');
      notice.className = 'machine-notice';
      const title = document.createElement('div');
      title.className = 'machine-notice-title';
      title.textContent = 'Local herdr-core daemon is not running';
      notice.appendChild(title);
      const body = document.createElement('div');
      body.textContent = 'Start the local hc daemon to list or add remote machines.';
      notice.appendChild(body);
      const actions = document.createElement('div');
      actions.className = 'machine-notice-actions';
      actions.appendChild(
        createMachineActionButton(
          'Start Daemon',
          () => vscode.postMessage({ type: 'connectionAction', action: 'startDaemon' }),
          { primary: true }
        )
      );
      actions.appendChild(
        createMachineActionButton('Refresh', () => vscode.postMessage({ type: 'loadMachines' }))
      );
      notice.appendChild(actions);
      card.appendChild(notice);
      machinesSection.appendChild(card);
      return;
    }

    const addedMachines = Array.isArray(data.machines) ? data.machines : [];
    const states = data.states || {};
    const macInfoMap = data.macInfo || {};

    // 1. Added Machines card
    const addedCard = document.createElement('div');
    addedCard.className = 'machines-card';

    const addedHeader = document.createElement('div');
    addedHeader.className = 'machines-card-header';
    const addedTitle = document.createElement('h3');
    addedTitle.className = 'machines-card-title';
    addedTitle.textContent = `Added Machines (${addedMachines.length})`;
    addedHeader.appendChild(addedTitle);
    addedHeader.appendChild(
      createMachineActionButton('Refresh', () => vscode.postMessage({ type: 'loadMachines' }))
    );
    addedCard.appendChild(addedHeader);

    const addedList = document.createElement('div');
    addedList.className = 'machines-list';

    if (addedMachines.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'machines-empty';
      empty.textContent = 'No remote machines added yet. Pick a host from ~/.ssh/config or enter one below.';
      addedList.appendChild(empty);
    } else {
      for (const m of addedMachines) {
        const wrap = document.createElement('div');
        wrap.className = 'machine-row-wrap';
        wrap.dataset.machine = m.name;

        const row = document.createElement('div');
        row.className = 'machine-row';

        const main = document.createElement('div');
        main.className = 'machine-row-main';

        const dot = document.createElement('span');
        dot.className = `machine-status-dot ${m.state || 'unreachable'}`;
        dot.title = m.state || 'unknown';
        main.appendChild(dot);

        const textWrap = document.createElement('div');
        textWrap.className = 'machine-row-text';

        const nameEl = document.createElement('span');
        nameEl.className = 'machine-name';
        nameEl.textContent = m.name;
        textWrap.appendChild(nameEl);

        const subParts = [m.target, m.state || 'unknown'];
        if (m.version) {
          subParts.push(`hc ${m.version}`);
        }
        if (m.why) {
          subParts.push(m.why);
        }
        const subEl = document.createElement('span');
        subEl.className = 'machine-sub';
        subEl.textContent = subParts.filter(Boolean).join(' · ');
        textWrap.appendChild(subEl);

        main.appendChild(textWrap);
        row.appendChild(main);

        const rowActions = document.createElement('div');
        rowActions.className = 'machine-row-actions';

        if (m.state === 'connected') {
          rowActions.appendChild(
            createMachineActionButton('New Terminal', () => {
              vscode.postMessage({ type: 'newTerminalOnMachine', machine: m.name });
            })
          );
        } else if (m.state === 'needs_login') {
          const loginCmd = `hc machine login ${m.name}`;
          rowActions.appendChild(
            createMachineActionButton(
              'Login in Terminal',
              () => {
                vscode.postMessage({
                  type: 'runMachineCommand',
                  command: loginCmd,
                  title: `Login: ${m.name}`,
                });
              },
              { primary: true }
            )
          );
          rowActions.appendChild(
            createMachineActionButton('Reconnect', () => {
              vscode.postMessage({ type: 'connectMachine', machine: m.name });
            })
          );
        } else {
          rowActions.appendChild(
            createMachineActionButton('Reconnect', () => {
              vscode.postMessage({ type: 'connectMachine', machine: m.name });
            })
          );
        }

        rowActions.appendChild(
          createMachineActionButton('Rename', () => {
            vscode.postMessage({ type: 'renameMachine', machine: m.name });
          })
        );
        rowActions.appendChild(
          createMachineActionButton(
            'Remove',
            () => {
              vscode.postMessage({ type: 'removeMachine', machine: m.name });
            },
            { danger: true }
          )
        );

        row.appendChild(rowActions);
        wrap.appendChild(row);

        // Linux systemd linger warning card
        if (m.keeps_running_after_logout === false) {
          const lingerCmd = `sudo loginctl enable-linger -- ${m.logout_linger_user || '<user>'}`;
          const notice = document.createElement('div');
          notice.className = 'machine-notice';
          const nTitle = document.createElement('div');
          nTitle.className = 'machine-notice-title';
          nTitle.textContent = `Agents on ${m.name} stop when you disconnect`;
          notice.appendChild(nTitle);
          const nBody = document.createElement('div');
          nBody.textContent =
            'The server ends your programs when your last login closes. Run this on the remote machine once:';
          notice.appendChild(nBody);
          const code = document.createElement('div');
          code.className = 'machine-code';
          code.textContent = lingerCmd;
          notice.appendChild(code);
          const nActions = document.createElement('div');
          nActions.className = 'machine-notice-actions';
          nActions.appendChild(
            createMachineActionButton('Copy Command', () => {
              vscode.postMessage({ type: 'copyCommand', command: lingerCmd });
            })
          );
          notice.appendChild(nActions);
          wrap.appendChild(notice);
        }

        // macOS Full Disk Access card
        const mac = macInfoMap[m.name];
        if (mac) {
          const notice = document.createElement('div');
          notice.className = 'machine-notice';
          const nTitle = document.createElement('div');
          nTitle.className = 'machine-notice-title';
          nTitle.textContent = `${mac.name} is a Mac: allow its folders once`;
          notice.appendChild(nTitle);
          const nBody = document.createElement('div');
          nBody.textContent =
            'Give herdr-core Full Disk Access on that Mac so agents can read Desktop, Documents, or Downloads without blocking on a remote prompt:';
          notice.appendChild(nBody);
          const code = document.createElement('div');
          code.className = 'machine-code';
          code.textContent = mac.core;
          notice.appendChild(code);
          const nActions = document.createElement('div');
          nActions.className = 'machine-notice-actions';
          nActions.appendChild(
            createMachineActionButton(
              `Open Setting on ${mac.name}`,
              () => {
                vscode.postMessage({ type: 'openRemoteMacPrivacy', machine: mac.name });
              },
              { primary: true }
            )
          );
          if (mac.opened) {
            const openedHint = document.createElement('span');
            openedHint.className = 'machine-badge';
            openedHint.textContent = "It's open on the Mac's screen.";
            nActions.appendChild(openedHint);
          }
          notice.appendChild(nActions);
          wrap.appendChild(notice);
        }

        addedList.appendChild(wrap);
      }
    }

    addedCard.appendChild(addedList);
    machinesSection.appendChild(addedCard);

    // 2. From ~/.ssh/config card
    const sshCard = document.createElement('div');
    sshCard.className = 'machines-card';

    const sshHeader = document.createElement('div');
    sshHeader.className = 'machines-card-header';
    const sshTitle = document.createElement('h3');
    sshTitle.className = 'machines-card-title';
    sshTitle.textContent = 'From ~/.ssh/config';
    sshHeader.appendChild(sshTitle);
    sshCard.appendChild(sshHeader);

    const sshList = document.createElement('div');
    sshList.className = 'machines-list';

    if (data.sshHosts === null) {
      const loading = document.createElement('div');
      loading.className = 'machines-empty';
      loading.textContent = 'Reading ~/.ssh/config…';
      sshList.appendChild(loading);
    } else {
      const availableHosts = (data.sshHosts || []).filter((h) => !isHostAdded(h.alias, addedMachines));
      if (availableHosts.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'machines-empty';
        empty.textContent =
          (data.sshHosts || []).length > 0
            ? 'All named hosts from ~/.ssh/config have already been added.'
            : 'No named hosts found in ~/.ssh/config.';
        sshList.appendChild(empty);
      } else {
        for (const h of availableHosts) {
          const wrap = document.createElement('div');
          wrap.className = 'machine-row-wrap';
          wrap.dataset.sshHost = h.alias;

          const row = document.createElement('div');
          row.className = 'machine-row';

          const main = document.createElement('div');
          main.className = 'machine-row-main';

          const textWrap = document.createElement('div');
          textWrap.className = 'machine-row-text';

          const nameEl = document.createElement('span');
          nameEl.className = 'machine-name';
          nameEl.textContent = h.alias;
          textWrap.appendChild(nameEl);

          const hostPart = [h.user, h.hostname].filter(Boolean).join('@');
          const subText =
            (hostPart ? (h.port ? `${hostPart}:${h.port}` : hostPart) : '') ||
            (Array.isArray(h.aliases) && h.aliases.length > 0 ? `also ${h.aliases.join(', ')}` : '');
          if (subText) {
            const subEl = document.createElement('span');
            subEl.className = 'machine-sub';
            subEl.textContent = subText;
            textWrap.appendChild(subEl);
          }

          main.appendChild(textWrap);
          row.appendChild(main);

          const st = states[h.alias];
          const rowActions = document.createElement('div');
          rowActions.className = 'machine-row-actions';
          if (st?.status === 'adding') {
            rowActions.appendChild(
              createMachineActionButton('Connecting…', () => {}, { disabled: true })
            );
          } else {
            rowActions.appendChild(
              createMachineActionButton('Add', () => {
                vscode.postMessage({ type: 'addMachine', target: h.alias });
              })
            );
          }
          row.appendChild(rowActions);
          wrap.appendChild(row);

          const noticeEl = renderMachineStateNotice(st);
          if (noticeEl) {
            wrap.appendChild(noticeEl);
          }

          sshList.appendChild(wrap);
        }
      }
    }

    sshCard.appendChild(sshList);
    machinesSection.appendChild(sshCard);

    // 3. Manual target / custom --via card
    const manualCard = document.createElement('div');
    manualCard.className = 'machines-card';

    const manualHeader = document.createElement('div');
    manualHeader.className = 'machines-card-header';
    const manualTitle = document.createElement('h3');
    manualTitle.className = 'machines-card-title';
    manualTitle.textContent = 'Or type how SSH reaches it';
    manualHeader.appendChild(manualTitle);
    manualCard.appendChild(manualHeader);

    const submitManual = () => {
      const target = manualTarget.trim();
      const via = manualVia.trim();
      const name = manualName.trim();
      const session = manualSession.trim();
      if (!target && !via) {
        return;
      }
      lastManualKey = target || name || via;
      vscode.postMessage({
        type: 'addMachine',
        target: target || undefined,
        name: name || undefined,
        via: via || undefined,
        session: session || undefined,
      });
    };

    const manualRow = document.createElement('div');
    manualRow.className = 'machine-manual-row';

    const targetInput = document.createElement('input');
    targetInput.className = 'settings-input';
    targetInput.type = 'text';
    targetInput.placeholder = 'user@host or user@host:2222';
    targetInput.value = manualTarget;
    targetInput.dataset.machineInput = 'target';
    targetInput.addEventListener('input', () => {
      manualTarget = targetInput.value;
    });
    targetInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitManual();
      }
    });
    manualRow.appendChild(targetInput);

    const manualState = lastManualKey ? states[lastManualKey] : undefined;
    manualRow.appendChild(
      createMachineActionButton(
        manualState?.status === 'adding' ? 'Connecting…' : 'Add',
        submitManual,
        { primary: true, disabled: manualState?.status === 'adding' }
      )
    );
    manualCard.appendChild(manualRow);

    // Advanced options toggle (--name, --via, --session)
    const advToggleWrap = document.createElement('div');
    advToggleWrap.className = 'machine-advanced-toggle';
    const advToggleBtn = document.createElement('button');
    advToggleBtn.type = 'button';
    advToggleBtn.className = 'settings-link-btn';
    advToggleBtn.textContent = manualAdvancedOpen
      ? 'Hide advanced options (--name, --via, --session)'
      : 'Advanced options (--name, --via, --session)';
    advToggleBtn.addEventListener('click', () => {
      manualAdvancedOpen = !manualAdvancedOpen;
      renderMachinesSection();
    });
    advToggleWrap.appendChild(advToggleBtn);
    manualCard.appendChild(advToggleWrap);

    if (manualAdvancedOpen) {
      const advFields = document.createElement('div');
      advFields.className = 'machine-advanced-fields';

      const makeAdvInput = (placeholder, val, onInput) => {
        const inp = document.createElement('input');
        inp.className = 'settings-input';
        inp.type = 'text';
        inp.placeholder = placeholder;
        inp.value = val;
        inp.addEventListener('input', () => onInput(inp.value));
        return inp;
      };

      advFields.appendChild(
        makeAdvInput('Custom name (--name, required when using --via)', manualName, (v) => {
          manualName = v;
        })
      );
      advFields.appendChild(
        makeAdvInput(
          'Custom transport command (--via, e.g. fly ssh console -a app --pty=false -C)',
          manualVia,
          (v) => {
            manualVia = v;
          }
        )
      );
      advFields.appendChild(
        makeAdvInput('Remote hc session (--session, optional)', manualSession, (v) => {
          manualSession = v;
        })
      );
      manualCard.appendChild(advFields);
    }

    if (manualState) {
      const manualNotice = renderMachineStateNotice(manualState);
      if (manualNotice) {
        manualNotice.style.marginTop = '8px';
        manualCard.appendChild(manualNotice);
      }
    }

    machinesSection.appendChild(manualCard);
  }

  function renderSection(sectionId) {
    fieldsEl.innerHTML = '';
    connectionStatusSection.classList.add('hidden');
    machinesSection?.classList.add('hidden');
    terminalMenuActions.classList.add('hidden');
    spaceMenuActions.classList.add('hidden');

    const isMachines = sectionId === 'machines';
    if (saveBtn) {
      saveBtn.classList.toggle('hidden', isMachines);
    }

    if (isMachines) {
      const meta = EXTRA_SECTIONS.find((entry) => entry.id === 'machines');
      sectionTitle.textContent = meta?.title || 'Machines';
      sectionDescription.textContent = meta?.description || '';
      machinesSection?.classList.remove('hidden');
      renderMachinesSection();
      return;
    }

    if (sectionId === 'terminalMenu') {
      const meta = EXTRA_SECTIONS.find((entry) => entry.id === 'terminalMenu');
      sectionTitle.textContent = meta?.title || 'Terminal Menu';
      sectionDescription.textContent = meta?.description || '';
      terminalMenuActions.classList.remove('hidden');
      renderMenuEditorList(terminalMenuList, terminalMenuState);
      return;
    }

    if (sectionId === 'spaceMenu') {
      const meta = EXTRA_SECTIONS.find((entry) => entry.id === 'spaceMenu');
      sectionTitle.textContent = meta?.title || 'Space Menu';
      sectionDescription.textContent = meta?.description || '';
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
      if (message.machines) {
        machinesData = message.machines;
      }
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

    if (message.type === 'machinesState') {
      machinesData = message.machines || null;
      if (activeSectionId === 'machines') {
        renderMachinesSection();
      }
      return;
    }

    if (message.type === 'machineAdded') {
      if (message.target && (message.target === manualTarget.trim() || message.target === lastManualKey)) {
        manualTarget = '';
        manualName = '';
        manualVia = '';
        manualSession = '';
        lastManualKey = '';
      }
      showStatus(
        `Added machine "${message.machine?.name || message.target || ''}".`,
        'success'
      );
      if (activeSectionId === 'machines') {
        renderMachinesSection();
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
