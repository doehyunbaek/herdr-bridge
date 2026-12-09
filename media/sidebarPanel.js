(function () {
  const vscode = acquireVsCodeApi();

  const toolbarEl = document.getElementById('toolbar-row');
  const paneGridEl = document.getElementById('pane-grid');
  const paneDividerEl = document.getElementById('pane-divider');
  const treeRootEl = document.getElementById('tree-root');
  const sessionsRootEl = document.getElementById('sessions-root');
  const sessionsBadgeEl = document.getElementById('sessions-badge');
  const connectionStripEl = document.getElementById('connection-strip');
  const contextMenuEl = document.getElementById('context-menu');
  const contextSubmenuEl = document.getElementById('context-submenu');
  const hoverTooltipEl = document.getElementById('hover-tooltip');

  /** @type {Record<string, string | { light: string, dark: string }>} */
  let providerIcons = {};
  /** @type {any} */
  let appState = null;

  let activeMenuAnchorEl = null;
  let openSubmenuParentId = null;
  let tooltipTimer = null;
  let lastTooltipHiddenAt = 0;

  function hideTooltip() {
    if (tooltipTimer) {
      clearTimeout(tooltipTimer);
      tooltipTimer = null;
    }
    if (hoverTooltipEl && !hoverTooltipEl.classList.contains('hidden')) {
      hoverTooltipEl.classList.add('hidden');
      lastTooltipHiddenAt = Date.now();
    }
  }

  function showTooltipFor(targetEl, text) {
    if (!hoverTooltipEl || !text || !contextMenuEl.classList.contains('hidden')) {
      return;
    }
    hoverTooltipEl.textContent = text;
    hoverTooltipEl.classList.remove('hidden');
    const anchor = targetEl.getBoundingClientRect();
    const tip = hoverTooltipEl.getBoundingClientRect();
    let left = anchor.left + anchor.width / 2 - tip.width / 2;
    left = Math.max(4, Math.min(left, window.innerWidth - tip.width - 4));
    let top = anchor.bottom + 5;
    if (top + tip.height > window.innerHeight - 4) {
      top = Math.max(4, anchor.top - tip.height - 5);
    }
    hoverTooltipEl.style.left = `${left}px`;
    hoverTooltipEl.style.top = `${top}px`;
  }

  function scheduleTooltipFor(targetEl, text) {
    if (!text) {
      return;
    }
    if (tooltipTimer) {
      clearTimeout(tooltipTimer);
    }
    const recentlyVisible = Date.now() - lastTooltipHiddenAt < 350;
    tooltipTimer = setTimeout(() => {
      tooltipTimer = null;
      if (targetEl.isConnected) {
        showTooltipFor(targetEl, text);
      }
    }, recentlyVisible ? 40 : 180);
  }

  function svgIcon(name) {
    const paths = {
      chevron:
        '<path d="M6 4l4 4-4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
      plus: '<path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      newFolder:
        '<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" stroke="currentColor" stroke-width="1.25" fill="none"/><path d="M8 6.8v3.6M6.2 8.6h3.6" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>',
      folder:
        '<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" stroke="currentColor" stroke-width="1.25" fill="none"/>',
      folderOpen:
        '<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.2 1.5H12.5A1.5 1.5 0 0 1 14 6v1H4.5L2.5 12V4.5zM4.5 7h10l-1.6 5.5H2.8z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/>',
      inbox:
        '<path d="M3 4.5l1.3-2h7.4l1.3 2v7a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 11.5z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/><path d="M3 8.5h3l1 1.5h2l1-1.5h3" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/>',
      terminal:
        '<rect x="2" y="3" width="12" height="10" rx="1.4" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M4.5 6.2L6.8 8l-2.3 1.8M7.8 10h3.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
      window:
        '<rect x="2" y="3" width="12" height="10" rx="1.4" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M2 5.8h12" stroke="currentColor" stroke-width="1.2"/>',
      swap:
        '<path d="M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
      refresh:
        '<path d="M13 8a5 5 0 1 1-1.46-3.54" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" fill="none"/><path d="M13 2.5v2.75h-2.75" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
      collapseAll:
        '<path d="M4 6l4-3 4 3M4 10l4 3 4-3" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
      settings:
        '<g transform="translate(0.5 0.5) scale(0.625)" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></g>',
      more:
        '<circle cx="3.5" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor"/>',
      edit:
        '<path d="M10.8 2.6l2.6 2.6L5.6 13H3v-2.6z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/>',
      move:
        '<path d="M3 8h9M9 4.5L12.5 8 9 11.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
      pause:
        '<path d="M5.5 4v8M10.5 4v8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      trash:
        '<path d="M3.5 4.5h9M6 4.5V3h4v1.5M5 4.5l.5 8.5h5l.5-8.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/>',
      eye:
        '<path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z" stroke="currentColor" stroke-width="1.25" fill="none"/><circle cx="8" cy="8" r="1.7" stroke="currentColor" stroke-width="1.25" fill="none"/>',
      note:
        '<path d="M4 2.5h6l2.5 2.5v8.5H4z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/><path d="M6 7h4.5M6 9.5h4.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
      tag:
        '<path d="M3 3h4.8l5.2 5.2-4.8 4.8L3 7.8z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/><circle cx="5.7" cy="5.7" r=".9" fill="currentColor"/>',
      link:
        '<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l1.8-1.8a2.6 2.6 0 0 0-3.7-3.7l-1 1M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.7 8.6a2.6 2.6 0 0 0 3.7 3.7l1-1" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/>',
      unlink:
        '<path d="M5.5 10.5l-1.8 1.8a2.5 2.5 0 0 1-3.5-3.5l1.8-1.8M10.5 5.5l1.8-1.8a2.5 2.5 0 0 1 3.5 3.5l-1.8 1.8M5 5l6 6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/>',
      agent:
        '<circle cx="8" cy="8" r="5" stroke="currentColor" stroke-width="1.2" fill="none"/><circle cx="6.2" cy="7.5" r=".8" fill="currentColor"/><circle cx="9.8" cy="7.5" r=".8" fill="currentColor"/><path d="M5.8 10.2c.6.6 1.4.9 2.2.9s1.6-.3 2.2-.9" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" fill="none"/>',
      server:
        '<rect x="2.5" y="2.5" width="11" height="4.5" rx="1.2" stroke="currentColor" stroke-width="1.2" fill="none"/><rect x="2.5" y="9" width="11" height="4.5" rx="1.2" stroke="currentColor" stroke-width="1.2" fill="none"/><circle cx="5" cy="4.75" r=".75" fill="currentColor"/><circle cx="5" cy="11.25" r=".75" fill="currentColor"/>',
    };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = paths[name] || paths.more;
    return svg;
  }

  function appendAgentOrTerminalIcon(container, item) {
    const entry = item.agentIconKey ? providerIcons[item.agentIconKey] : null;
    if (!entry) {
      const span = document.createElement('span');
      span.className = 'row-codicon';
      span.appendChild(svgIcon(item.isAgent ? 'agent' : 'terminal'));
      container.appendChild(span);
      return;
    }
    if (typeof entry === 'string') {
      const img = document.createElement('img');
      img.className = 'provider-icon';
      img.src = entry;
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      container.appendChild(img);
      return;
    }
    if (entry.light) {
      const imgLight = document.createElement('img');
      imgLight.className = 'provider-icon provider-icon-light';
      imgLight.src = entry.light;
      imgLight.alt = '';
      imgLight.setAttribute('aria-hidden', 'true');
      container.appendChild(imgLight);
    }
    if (entry.dark) {
      const imgDark = document.createElement('img');
      imgDark.className = 'provider-icon provider-icon-dark';
      imgDark.src = entry.dark;
      imgDark.alt = '';
      imgDark.setAttribute('aria-hidden', 'true');
      container.appendChild(imgDark);
    }
  }

  function createIconBtn(iconName, title, onClick, className = 'icon-btn') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.title = '';
    btn.setAttribute('aria-label', title);
    btn.appendChild(svgIcon(iconName));
    btn.addEventListener('mouseenter', () => scheduleTooltipFor(btn, title));
    btn.addEventListener('mouseleave', hideTooltip);
    btn.addEventListener('focus', () => scheduleTooltipFor(btn, title));
    btn.addEventListener('blur', hideTooltip);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      hideTooltip();
      onClick(e, btn);
    });
    return btn;
  }

  function closeMenus() {
    hideTooltip();
    contextMenuEl.classList.add('hidden');
    contextMenuEl.innerHTML = '';
    if (contextSubmenuEl) {
      contextSubmenuEl.classList.add('hidden');
      contextSubmenuEl.innerHTML = '';
    }
    openSubmenuParentId = null;
    if (activeMenuAnchorEl) {
      activeMenuAnchorEl.classList.remove('menu-open');
      activeMenuAnchorEl = null;
    }
  }

  function positionMenu(menuEl, x, y) {
    menuEl.classList.remove('hidden');
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = menuEl.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > vw - 4) {
      left = Math.max(4, vw - rect.width - 4);
    }
    if (top + rect.height > vh - 4) {
      top = Math.max(4, vh - rect.height - 4);
    }
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
  }

  function renderMenuItems(container, items, isSubmenu) {
    container.innerHTML = '';
    for (const entry of items) {
      if (entry.separator) {
        const sep = document.createElement('div');
        sep.className = 'menu-sep';
        container.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item';
      btn.setAttribute('role', 'menuitem');
      if (entry.id) {
        btn.dataset.menuId = entry.id;
      }

      const iconWrap = document.createElement('span');
      iconWrap.className = 'menu-item-icon';
      if (entry.icon) {
        iconWrap.appendChild(svgIcon(entry.icon));
      }
      btn.appendChild(iconWrap);

      const labelEl = document.createElement('span');
      labelEl.className = 'menu-item-label';
      labelEl.textContent = entry.label;
      btn.appendChild(labelEl);

      if (entry.children && entry.children.length > 0 && contextSubmenuEl) {
        const arrow = document.createElement('span');
        arrow.className = 'menu-item-arrow';
        arrow.textContent = '▸';
        btn.appendChild(arrow);
        const openSub = () => {
          openSubmenuParentId = entry.id || entry.label;
          if (!isSubmenu) {
            container
              .querySelectorAll('.menu-item.active')
              .forEach((el) => el.classList.remove('active'));
            btn.classList.add('active');
          }
          renderMenuItems(contextSubmenuEl, entry.children, true);
          const itemRect = btn.getBoundingClientRect();
          contextSubmenuEl.classList.remove('hidden');
          const subRect = contextSubmenuEl.getBoundingClientRect();
          let subLeft = itemRect.right - 2;
          if (subLeft + subRect.width > window.innerWidth - 4) {
            subLeft = Math.max(4, itemRect.left - subRect.width + 2);
          }
          let subTop = itemRect.top;
          if (subTop + subRect.height > window.innerHeight - 4) {
            subTop = Math.max(4, window.innerHeight - subRect.height - 4);
          }
          contextSubmenuEl.style.left = `${subLeft}px`;
          contextSubmenuEl.style.top = `${subTop}px`;
        };
        btn.addEventListener('mouseenter', openSub);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          openSub();
        });
      } else {
        if (!isSubmenu) {
          btn.addEventListener('mouseenter', () => {
            container
              .querySelectorAll('.menu-item.active')
              .forEach((el) => el.classList.remove('active'));
            if (openSubmenuParentId && contextSubmenuEl) {
              contextSubmenuEl.classList.add('hidden');
              openSubmenuParentId = null;
            }
          });
        }
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeMenus();
          entry.onSelect();
        });
      }
      container.appendChild(btn);
    }
  }

  function showContextMenu(items, x, y, anchorRow) {
    closeMenus();
    if (!items || items.length === 0) {
      return;
    }
    if (anchorRow) {
      activeMenuAnchorEl = anchorRow;
      anchorRow.classList.add('menu-open');
    }
    renderMenuItems(contextMenuEl, items, false);
    positionMenu(contextMenuEl, x, y);
  }

  function showContextMenuFromButton(items, buttonEl, anchorRow) {
    const rect = buttonEl.getBoundingClientRect();
    showContextMenu(items, rect.right - 170, rect.bottom + 2, anchorRow);
  }

  function createRowShell(level, options) {
    const row = document.createElement('div');
    row.className = `tree-row${options.extraClass ? ` ${options.extraClass}` : ''}`;
    row.setAttribute('role', 'treeitem');
    row.style.paddingLeft = `${8 + level * 14}px`;
    if (options.tooltip) {
      row.title = options.tooltip;
    }
    const chevron = document.createElement('span');
    chevron.className = `row-chevron${
      options.collapsible ? (options.expanded ? ' expanded' : '') : ' placeholder'
    }`;
    chevron.appendChild(svgIcon('chevron'));
    row.appendChild(chevron);
    return row;
  }

  function setupPaneDivider() {
    // Keep this breakpoint in sync with sidebarPanel.css.
    const stacked = window.matchMedia('(max-width: 440px)');
    const min = 20;
    const max = 80;
    let ratio = 50;
    let drag;

    function setRatio(value) {
      ratio = Math.min(max, Math.max(min, Math.round(value)));
      paneGridEl.style.setProperty('--spaces-size', `${ratio}fr`);
      paneGridEl.style.setProperty('--sessions-size', `${100 - ratio}fr`);
      paneDividerEl.setAttribute('aria-valuenow', String(ratio));
    }

    function saveRatio() {
      vscode.setState({ ...vscode.getState(), paneRatio: ratio });
    }

    function updateOrientation() {
      paneDividerEl.setAttribute('aria-orientation', stacked.matches ? 'horizontal' : 'vertical');
    }

    const savedRatio = vscode.getState()?.paneRatio;
    if (Number.isFinite(savedRatio)) setRatio(savedRatio);
    updateOrientation();
    stacked.addEventListener('change', updateOrientation);

    paneDividerEl.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag) return;
      const axis = stacked.matches ? 'height' : 'width';
      const size = paneGridEl.getBoundingClientRect()[axis] - paneDividerEl.getBoundingClientRect()[axis];
      if (size <= 0) return;
      const coordinate = stacked.matches ? 'clientY' : 'clientX';
      drag = { id: event.pointerId, coordinate, start: event[coordinate], ratio, size };
      paneDividerEl.setPointerCapture(event.pointerId);
      paneDividerEl.classList.add('dragging');
      hideTooltip();
      closeMenus();
      event.preventDefault();
    });

    paneDividerEl.addEventListener('pointermove', (event) => {
      if (event.pointerId !== drag?.id) return;
      setRatio(drag.ratio + 100 * (event[drag.coordinate] - drag.start) / drag.size);
    });

    function finishDrag(event) {
      if (event.pointerId !== drag?.id) return;
      drag = undefined;
      paneDividerEl.classList.remove('dragging');
      saveRatio();
    }
    paneDividerEl.addEventListener('pointerup', finishDrag);
    paneDividerEl.addEventListener('pointercancel', finishDrag);
    paneDividerEl.addEventListener('lostpointercapture', finishDrag);

    paneDividerEl.addEventListener('keydown', (event) => {
      const decrease = stacked.matches ? 'ArrowUp' : 'ArrowLeft';
      const increase = stacked.matches ? 'ArrowDown' : 'ArrowRight';
      if (event.key === decrease) setRatio(ratio - 5);
      else if (event.key === increase) setRatio(ratio + 5);
      else if (event.key === 'Home') setRatio(min);
      else if (event.key === 'End') setRatio(max);
      else return;
      event.preventDefault();
      saveRatio();
    });

    paneDividerEl.addEventListener('dblclick', () => {
      setRatio(50);
      saveRatio();
    });
  }

  function renderSessionsBadge() {
    const summary = appState.sessionsPane?.summary || { needsYou: 0, working: 0, total: 0 };
    const count = summary.needsYou || summary.working || summary.total;
    sessionsBadgeEl.textContent = count > 0 ? String(count) : '';
    sessionsBadgeEl.classList.toggle('hidden', count <= 0);
    sessionsBadgeEl.classList.toggle('attention', summary.needsYou > 0);
  }

  function renderToolbar() {
    toolbarEl.innerHTML = '';
    const leftGroup = document.createElement('div');
    leftGroup.className = 'toolbar-group';
    const rightGroup = document.createElement('div');
    rightGroup.className = 'toolbar-group';

    leftGroup.appendChild(
      createIconBtn('newFolder', 'New Space', () => {
        vscode.postMessage({ type: 'toolbarAction', action: 'newSpace' });
      })
    );
    leftGroup.appendChild(
      createIconBtn('plus', 'New Terminal', () => {
        vscode.postMessage({ type: 'toolbarAction', action: 'newTerminal' });
      })
    );

    const modeText = appState.connection?.preferredMode === 'webview' ? 'XTerm' : 'Native';
    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'mode-pill-btn';
    modeBtn.setAttribute('aria-label', 'Switch Default Terminal Mode');
    modeBtn.appendChild(svgIcon('swap'));
    const modeSpan = document.createElement('span');
    modeSpan.textContent = modeText;
    modeBtn.appendChild(modeSpan);
    const modeTitle = `Default Mode: ${appState.connection?.modeLabel || modeText} (click to switch)`;
    modeBtn.addEventListener('mouseenter', () => scheduleTooltipFor(modeBtn, modeTitle));
    modeBtn.addEventListener('mouseleave', hideTooltip);
    modeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hideTooltip();
      vscode.postMessage({ type: 'toolbarAction', action: 'switchMode' });
    });
    rightGroup.appendChild(modeBtn);

    rightGroup.appendChild(
      createIconBtn('collapseAll', 'Collapse All', () => {
        vscode.postMessage({ type: 'collapseAll' });
      })
    );
    rightGroup.appendChild(
      createIconBtn('refresh', 'Refresh', () => {
        vscode.postMessage({ type: 'toolbarAction', action: 'refresh' });
      })
    );
    rightGroup.appendChild(
      createIconBtn('settings', 'Extension Settings', () => {
        vscode.postMessage({ type: 'toolbarAction', action: 'openSettings' });
      })
    );

    toolbarEl.appendChild(leftGroup);
    toolbarEl.appendChild(rightGroup);
  }

  const DEFAULT_TERMINAL_ORDER = [
    'openTerminalNative',
    'openTerminalWebview',
    'adoptTerminalToSpace',
    'interruptTerminal',
    'killTerminal',
    'previewInArp',
    'openNoteInArp',
    'setGtdInArp',
    'linkToArpSession',
    'unlinkFromArpSession',
  ];
  const DEFAULT_TERMINAL_MAIN_ACTIONS = [
    'openTerminalNative',
    'openTerminalWebview',
    'adoptTerminalToSpace',
    'interruptTerminal',
    'killTerminal',
  ];
  const DEFAULT_TERMINAL_LABELS = {
    openTerminalNative: 'Open in Native Terminal (Mode A)',
    openTerminalWebview: 'Open in XTerm Webview (Mode B)',
    adoptTerminalToSpace: 'Adopt into Space…',
    interruptTerminal: 'Interrupt (Ctrl+C)',
    killTerminal: 'Kill Terminal',
    previewInArp: 'Preview Transcript in Agent Resume',
    openNoteInArp: 'Open Session Note in Agent Resume',
    setGtdInArp: 'Set GTD Status in Agent Resume',
    linkToArpSession: 'Link Terminal to Agent Resume Session…',
    unlinkFromArpSession: 'Unlink Terminal from Agent Resume Session',
  };

  const DEFAULT_SPACE_ORDER = ['newTerminalInSpace', 'openSpaceFolder', 'renameSpace'];
  const DEFAULT_SPACE_MAIN_ACTIONS = ['newTerminalInSpace', 'openSpaceFolder'];
  const DEFAULT_SPACE_LABELS = {
    newTerminalInSpace: 'New Terminal in Space',
    openSpaceFolder: 'Open Space Folder in New Window',
    renameSpace: 'Rename Space',
  };

  function isSpaceActionApplicable(space, action) {
    if (action === 'openSpaceFolder') {
      return Boolean(space.folder);
    }
    return true;
  }

  function iconNameForSpaceAction(action) {
    switch (action) {
      case 'newTerminalInSpace':
        return 'plus';
      case 'openSpaceFolder':
        return 'folderOpen';
      case 'renameSpace':
        return 'edit';
      default:
        return 'more';
    }
  }

  function makeSpaceActionMenuItem(space, action, labels) {
    return {
      id: action,
      icon: iconNameForSpaceAction(action),
      label: labels[action] || action,
      onSelect: () =>
        vscode.postMessage({
          type: 'spaceAction',
          action,
          spaceId: space.id,
        }),
    };
  }

  function buildSpaceMenuItems(space) {
    const cfg = appState?.menuConfig?.space || {};
    const labels = cfg.labels || DEFAULT_SPACE_LABELS;
    const mainActions = Array.isArray(cfg.mainActions)
      ? cfg.mainActions
      : DEFAULT_SPACE_MAIN_ACTIONS;
    const itemOrder = Array.isArray(cfg.itemOrder) ? cfg.itemOrder : DEFAULT_SPACE_ORDER;
    const mainSet = new Set(mainActions);

    const mainItems = [];
    const moreItems = [];
    for (const action of itemOrder) {
      if (!isSpaceActionApplicable(space, action)) {
        continue;
      }
      const entry = makeSpaceActionMenuItem(space, action, labels);
      if (mainSet.has(action)) {
        mainItems.push(entry);
      } else {
        moreItems.push(entry);
      }
    }

    const items = [...mainItems];
    if (moreItems.length > 0) {
      if (items.length > 0) {
        items.push({ separator: true });
      }
      items.push({
        id: 'spaceMore',
        icon: 'more',
        label: 'Show More',
        children: moreItems,
      });
    }

    if (items.length > 0) {
      items.push({ separator: true });
    }
    items.push({
      id: 'configureSpaceMenu',
      icon: 'settings',
      label: 'Customize Space Menu',
      onSelect: () =>
        vscode.postMessage({
          type: 'spaceAction',
          action: 'configureSpaceMenu',
        }),
    });

    return items;
  }

  function isTerminalActionApplicable(term, action) {
    switch (action) {
      case 'adoptTerminalToSpace':
        return Boolean(term.unassigned);
      case 'previewInArp':
      case 'openNoteInArp':
      case 'setGtdInArp':
      case 'linkToArpSession':
        return Boolean(appState?.arpAvailable);
      case 'unlinkFromArpSession':
        return Boolean(appState?.arpAvailable && term.hasArpLink);
      default:
        return true;
    }
  }

  function iconNameForTerminalAction(action) {
    switch (action) {
      case 'openTerminalNative':
        return 'terminal';
      case 'openTerminalWebview':
        return 'window';
      case 'adoptTerminalToSpace':
        return 'move';
      case 'interruptTerminal':
        return 'pause';
      case 'killTerminal':
        return 'trash';
      case 'previewInArp':
        return 'eye';
      case 'openNoteInArp':
        return 'note';
      case 'setGtdInArp':
        return 'tag';
      case 'linkToArpSession':
        return 'link';
      case 'unlinkFromArpSession':
        return 'unlink';
      default:
        return 'more';
    }
  }

  function makeTerminalActionMenuItem(term, action, labels) {
    return {
      id: action,
      icon: iconNameForTerminalAction(action),
      label: labels[action] || action,
      onSelect: () =>
        vscode.postMessage({
          type: 'terminalAction',
          action,
          address: term.address,
        }),
    };
  }

  function buildTerminalMenuItems(term) {
    const cfg = appState?.menuConfig?.terminal || {};
    const labels = cfg.labels || DEFAULT_TERMINAL_LABELS;
    const mainActions = Array.isArray(cfg.mainActions)
      ? cfg.mainActions
      : DEFAULT_TERMINAL_MAIN_ACTIONS;
    const itemOrder = Array.isArray(cfg.itemOrder) ? cfg.itemOrder : DEFAULT_TERMINAL_ORDER;
    const mainSet = new Set(mainActions);

    const mainItems = [];
    const moreItems = [];
    for (const action of itemOrder) {
      if (!isTerminalActionApplicable(term, action)) {
        continue;
      }
      const entry = makeTerminalActionMenuItem(term, action, labels);
      if (mainSet.has(action)) {
        mainItems.push(entry);
      } else {
        moreItems.push(entry);
      }
    }

    const items = [...mainItems];
    if (moreItems.length > 0) {
      if (items.length > 0) {
        items.push({ separator: true });
      }
      items.push({
        id: 'terminalMore',
        icon: 'more',
        label: 'Show More',
        children: moreItems,
      });
    }

    if (items.length > 0) {
      items.push({ separator: true });
    }
    items.push({
      id: 'configureTerminalMenu',
      icon: 'settings',
      label: 'Customize Terminal Menu',
      onSelect: () =>
        vscode.postMessage({
          type: 'terminalAction',
          action: 'configureTerminalMenu',
        }),
    });

    return items;
  }

  function renderTerminalRow(term, level) {
    const row = createRowShell(level, { collapsible: false, tooltip: term.tooltip });
    appendAgentOrTerminalIcon(row, term);

    const main = document.createElement('div');
    main.className = 'row-main';
    const labelEl = document.createElement('span');
    labelEl.className = 'row-label';
    labelEl.textContent = term.label;
    main.appendChild(labelEl);

    if (term.description) {
      const descEl = document.createElement('span');
      descEl.className = 'row-desc';
      descEl.textContent = term.description;
      main.appendChild(descEl);
    }
    row.appendChild(main);

    const badges = document.createElement('span');
    badges.className = 'row-badges';
    if (term.hasArpLink) {
      const pill = document.createElement('span');
      pill.className = 'pill-tag';
      pill.textContent = 'ARP';
      badges.appendChild(pill);
    }
    const dot = document.createElement('span');
    dot.className = `herdr-dot ${term.statusKind}`;
    badges.appendChild(dot);
    row.appendChild(badges);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'row-actions';
    const terminalCfg = appState?.menuConfig?.terminal || {};
    const terminalMainActions = Array.isArray(terminalCfg.mainActions)
      ? terminalCfg.mainActions
      : DEFAULT_TERMINAL_MAIN_ACTIONS;
    const terminalLabels = terminalCfg.labels || DEFAULT_TERMINAL_LABELS;
    for (const action of terminalMainActions) {
      if (!isTerminalActionApplicable(term, action)) {
        continue;
      }
      actionsWrap.appendChild(
        createIconBtn(
          iconNameForTerminalAction(action),
          terminalLabels[action] || action,
          () =>
            vscode.postMessage({
              type: 'terminalAction',
              action,
              address: term.address,
            }),
          'row-action-btn'
        )
      );
    }
    actionsWrap.appendChild(
      createIconBtn(
        'more',
        'More actions',
        (_e, btn) => showContextMenuFromButton(buildTerminalMenuItems(term), btn, row),
        'row-action-btn'
      )
    );
    row.appendChild(actionsWrap);

    row.addEventListener('click', () => {
      closeMenus();
      vscode.postMessage({
        type: 'terminalAction',
        action: 'openTerminal',
        address: term.address,
      });
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showContextMenu(buildTerminalMenuItems(term), e.clientX, e.clientY, row);
    });
    return row;
  }

  function renderSpaceRow(space, level = 0) {
    const row = createRowShell(level, {
      collapsible: true,
      expanded: space.expanded,
      tooltip: space.tooltip,
    });
    const icon = document.createElement('span');
    icon.className = 'row-codicon';
    icon.appendChild(svgIcon('folder'));
    row.appendChild(icon);

    const main = document.createElement('div');
    main.className = 'row-main';
    const labelEl = document.createElement('span');
    labelEl.className = 'row-label';
    labelEl.textContent = space.name;
    main.appendChild(labelEl);

    const descParts = [space.machine ? `@${space.machine}` : '', space.folderLabel].filter(Boolean);
    if (descParts.length > 0) {
      const descEl = document.createElement('span');
      descEl.className = 'row-desc';
      descEl.textContent = descParts.join(' · ');
      main.appendChild(descEl);
    }
    row.appendChild(main);

    const badges = document.createElement('span');
    badges.className = 'row-badges';
    if (space.statusKind) {
      const dot = document.createElement('span');
      dot.className = `herdr-dot ${space.statusKind}`;
      badges.appendChild(dot);
    }
    const count = document.createElement('span');
    count.className = 'badge-count';
    count.textContent = String(space.terminalCount);
    badges.appendChild(count);
    row.appendChild(badges);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'row-actions';
    const spaceCfg = appState?.menuConfig?.space || {};
    const spaceMainActions = Array.isArray(spaceCfg.mainActions)
      ? spaceCfg.mainActions
      : DEFAULT_SPACE_MAIN_ACTIONS;
    const spaceLabels = spaceCfg.labels || DEFAULT_SPACE_LABELS;
    for (const action of spaceMainActions) {
      if (!isSpaceActionApplicable(space, action)) {
        continue;
      }
      actionsWrap.appendChild(
        createIconBtn(
          iconNameForSpaceAction(action),
          spaceLabels[action] || action,
          () =>
            vscode.postMessage({
              type: 'spaceAction',
              action,
              spaceId: space.id,
            }),
          'row-action-btn'
        )
      );
    }
    actionsWrap.appendChild(
      createIconBtn(
        'more',
        'More actions',
        (_e, btn) => showContextMenuFromButton(buildSpaceMenuItems(space), btn, row),
        'row-action-btn'
      )
    );
    row.appendChild(actionsWrap);

    row.addEventListener('click', () => {
      closeMenus();
      vscode.postMessage({
        type: 'toggleSpace',
        spaceId: space.id,
        expanded: !space.expanded,
      });
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showContextMenu(buildSpaceMenuItems(space), e.clientX, e.clientY, row);
    });
    return row;
  }

  function renderOfflineBanner() {
    const conn = appState.connection;
    if (!conn || conn.state === 'connected' || conn.state === 'connecting') {
      return;
    }
    const banner = document.createElement('div');
    banner.className = 'warning-banner';

    const text = document.createElement('span');
    text.className = 'warning-banner-text';
    text.textContent = conn.hcCli.installed
      ? 'herdr-core daemon is not running.'
      : 'herdr-core (hc) CLI was not found.';
    banner.appendChild(text);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'banner-action-btn';
    btn.textContent = conn.hcCli.installed ? 'Start Daemon' : 'Install hc';
    btn.addEventListener('click', () => {
      vscode.postMessage({
        type: 'connectionAction',
        action: conn.hcCli.installed ? 'startDaemon' : 'installCore',
      });
    });
    banner.appendChild(btn);
    treeRootEl.appendChild(banner);
  }

  function renderEmptyState(root, title, hint) {
    const box = document.createElement('div');
    box.className = 'empty-state';
    const tEl = document.createElement('div');
    tEl.className = 'empty-state-title';
    tEl.textContent = title;
    box.appendChild(tEl);
    if (hint) {
      const hEl = document.createElement('div');
      hEl.textContent = hint;
      box.appendChild(hEl);
    }
    root.appendChild(box);
  }

  function buildMachineMenuItems(machine) {
    const items = [];
    if (machine.state === 'connected') {
      items.push({
        label: `New Terminal on ${machine.name}`,
        icon: 'plus',
        onSelect: () =>
          vscode.postMessage({
            type: 'machineAction',
            action: 'newTerminalOnMachine',
            machine: machine.name,
          }),
      });
    } else if (machine.state === 'needs_login') {
      items.push({
        label: `Login in Terminal (${machine.name})`,
        icon: 'terminal',
        onSelect: () =>
          vscode.postMessage({
            type: 'machineAction',
            action: 'loginMachine',
            machine: machine.name,
          }),
      });
      items.push({
        label: 'Reconnect',
        icon: 'refresh',
        onSelect: () =>
          vscode.postMessage({
            type: 'machineAction',
            action: 'connectMachine',
            machine: machine.name,
          }),
      });
    } else {
      items.push({
        label: 'Reconnect',
        icon: 'refresh',
        onSelect: () =>
          vscode.postMessage({
            type: 'machineAction',
            action: 'connectMachine',
            machine: machine.name,
          }),
      });
      items.push({
        label: `New Terminal on ${machine.name}`,
        icon: 'plus',
        onSelect: () =>
          vscode.postMessage({
            type: 'machineAction',
            action: 'newTerminalOnMachine',
            machine: machine.name,
          }),
      });
    }
    items.push({ separator: true });
    items.push({
      label: 'Manage Machines…',
      icon: 'settings',
      onSelect: () =>
        vscode.postMessage({
          type: 'machineAction',
          action: 'manageMachines',
          machine: machine.name,
        }),
    });
    return items;
  }

  function renderMachineGroup(machine) {
    const row = createRowShell(0, {
      collapsible: true,
      expanded: machine.expanded,
      extraClass: 'section-row machine-row',
      tooltip: machine.tooltip,
    });
    row.dataset.machine = machine.name;

    const icon = document.createElement('span');
    icon.className = 'row-codicon';
    icon.appendChild(svgIcon('server'));
    row.appendChild(icon);

    const main = document.createElement('div');
    main.className = 'row-main';
    const label = document.createElement('span');
    label.className = 'row-label';
    label.textContent = machine.name;
    main.appendChild(label);

    if (machine.state && machine.state !== 'connected') {
      const desc = document.createElement('span');
      desc.className = 'row-desc';
      desc.textContent = machine.state.replace(/_/g, ' ');
      main.appendChild(desc);
    }
    row.appendChild(main);

    const badges = document.createElement('span');
    badges.className = 'row-badges';
    const dot = document.createElement('span');
    const dotClass =
      machine.state === 'connected'
        ? 'connected'
        : machine.state === 'connecting'
          ? 'connecting'
          : machine.state === 'needs_login'
            ? 'needsYou'
            : 'disconnected';
    dot.className = `herdr-dot ${dotClass}`;
    badges.appendChild(dot);

    const count = document.createElement('span');
    count.className = 'badge-count';
    count.textContent = String(machine.terminalCount || 0);
    badges.appendChild(count);
    row.appendChild(badges);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'row-actions';

    if (machine.state === 'needs_login') {
      actionsWrap.appendChild(
        createIconBtn(
          'terminal',
          `Login in Terminal (${machine.name})`,
          () =>
            vscode.postMessage({
              type: 'machineAction',
              action: 'loginMachine',
              machine: machine.name,
            }),
          'row-action-btn'
        )
      );
    } else if (machine.state === 'unreachable') {
      actionsWrap.appendChild(
        createIconBtn(
          'refresh',
          `Reconnect ${machine.name}`,
          () =>
            vscode.postMessage({
              type: 'machineAction',
              action: 'connectMachine',
              machine: machine.name,
            }),
          'row-action-btn'
        )
      );
    } else {
      actionsWrap.appendChild(
        createIconBtn(
          'plus',
          `New Terminal on ${machine.name}`,
          () =>
            vscode.postMessage({
              type: 'machineAction',
              action: 'newTerminalOnMachine',
              machine: machine.name,
            }),
          'row-action-btn'
        )
      );
    }

    actionsWrap.appendChild(
      createIconBtn(
        'more',
        'More machine actions',
        (_e, btn) => showContextMenuFromButton(buildMachineMenuItems(machine), btn, row),
        'row-action-btn'
      )
    );
    row.appendChild(actionsWrap);

    row.addEventListener('click', () => {
      closeMenus();
      vscode.postMessage({
        type: 'toggleMachine',
        machine: machine.name,
        expanded: !machine.expanded,
      });
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showContextMenu(buildMachineMenuItems(machine), e.clientX, e.clientY, row);
    });
    treeRootEl.appendChild(row);

    if (machine.expanded) {
      for (const sp of machine.spaces || []) {
        treeRootEl.appendChild(renderSpaceRow(sp, 1));
        if (sp.expanded) {
          for (const term of sp.terminals || []) {
            treeRootEl.appendChild(renderTerminalRow(term, 2));
          }
        }
      }
      for (const term of machine.unassignedTerminals || []) {
        treeRootEl.appendChild(renderTerminalRow(term, 1));
      }
    }
  }

  function renderSpacesPane() {
    renderOfflineBanner();
    const data = appState.spacesPane;
    const spaces = data.spaces || [];
    const unassigned = data.unassigned || { count: 0, expanded: true, terminals: [] };
    const machines = Array.isArray(data.machines) ? data.machines : [];

    if (spaces.length === 0 && unassigned.count === 0 && machines.length === 0) {
      const conn = appState.connection;
      if (conn?.state === 'connected') {
        renderEmptyState(
          treeRootEl,
          'No Spaces or terminals yet',
          'Create a new Space or launch a terminal from the toolbar above.'
        );
      } else {
        renderEmptyState(
          treeRootEl,
          'Waiting for herdr-core',
          'Start the daemon or check the Connection bar below.'
        );
      }
      return;
    }

    for (const sp of spaces) {
      treeRootEl.appendChild(renderSpaceRow(sp, 0));
      if (sp.expanded) {
        for (const term of sp.terminals || []) {
          treeRootEl.appendChild(renderTerminalRow(term, 1));
        }
      }
    }

    if (unassigned.count > 0) {
      const row = createRowShell(0, {
        collapsible: true,
        expanded: unassigned.expanded,
        extraClass: 'section-row',
        tooltip: 'Live hc terminals not yet adopted into any Herdr space',
      });
      const icon = document.createElement('span');
      icon.className = 'row-codicon';
      icon.appendChild(svgIcon('inbox'));
      row.appendChild(icon);

      const main = document.createElement('div');
      main.className = 'row-main';
      const label = document.createElement('span');
      label.className = 'row-label';
      label.textContent = 'Unassigned Terminals';
      main.appendChild(label);
      row.appendChild(main);

      const badges = document.createElement('span');
      badges.className = 'row-badges';
      const count = document.createElement('span');
      count.className = 'badge-count';
      count.textContent = String(unassigned.count);
      badges.appendChild(count);
      row.appendChild(badges);

      row.addEventListener('click', () => {
        closeMenus();
        vscode.postMessage({
          type: 'toggleSpace',
          spaceId: '__unassigned__',
          expanded: !unassigned.expanded,
        });
      });
      treeRootEl.appendChild(row);

      if (unassigned.expanded) {
        for (const term of unassigned.terminals || []) {
          treeRootEl.appendChild(renderTerminalRow(term, 1));
        }
      }
    }

    for (const machine of machines) {
      renderMachineGroup(machine);
    }
  }

  function renderSessionsPane() {
    const buckets = appState.sessionsPane.buckets || [];
    if (buckets.length === 0) {
      renderEmptyState(
        sessionsRootEl,
        'No active agent sessions',
        'Start an agent session (omp, pi, claude, codex, agy) in any Herdr terminal to monitor it here.'
      );
      return;
    }

    for (const bucket of buckets) {
      const row = createRowShell(0, {
        collapsible: true,
        expanded: bucket.expanded,
        extraClass: 'section-row',
      });

      const dotWrap = document.createElement('span');
      dotWrap.className = 'row-codicon';
      const dot = document.createElement('span');
      dot.className = `herdr-dot ${bucket.bucket}`;
      dotWrap.appendChild(dot);
      row.appendChild(dotWrap);

      const main = document.createElement('div');
      main.className = 'row-main';
      const label = document.createElement('span');
      label.className = 'row-label';
      label.textContent = bucket.label;
      main.appendChild(label);
      row.appendChild(main);

      const badges = document.createElement('span');
      badges.className = 'row-badges';
      const count = document.createElement('span');
      count.className = 'badge-count';
      count.textContent = String(bucket.count);
      badges.appendChild(count);
      row.appendChild(badges);

      row.addEventListener('click', () => {
        closeMenus();
        vscode.postMessage({
          type: 'toggleBucket',
          bucket: bucket.bucket,
          expanded: !bucket.expanded,
        });
      });
      sessionsRootEl.appendChild(row);

      if (bucket.expanded) {
        for (const item of bucket.items || []) {
          sessionsRootEl.appendChild(renderTerminalRow(item, 1));
        }
      }
    }
  }

  function renderLists() {
    treeRootEl.innerHTML = '';
    sessionsRootEl.innerHTML = '';
    renderSpacesPane();
    renderSessionsPane();
  }

  function renderConnectionStrip() {
    connectionStripEl.innerHTML = '';
    const conn = appState.connection;
    if (!conn) {
      return;
    }

    const summary = document.createElement('div');
    summary.className = 'connection-summary';
    summary.setAttribute('role', 'button');
    summary.setAttribute('tabindex', '0');
    summary.setAttribute('aria-expanded', conn.expanded ? 'true' : 'false');

    const chevron = document.createElement('span');
    chevron.className = `row-chevron${conn.expanded ? ' expanded' : ''}`;
    chevron.appendChild(svgIcon('chevron'));
    summary.appendChild(chevron);

    const dot = document.createElement('span');
    const dotState =
      conn.state === 'connected'
        ? 'connected'
        : conn.state === 'connecting'
          ? 'connecting'
          : conn.hcCli.installed
            ? 'needsYou'
            : 'disconnected';
    dot.className = `herdr-dot ${dotState}`;
    summary.appendChild(dot);

    const text = document.createElement('span');
    text.className = 'connection-summary-text';
    if (conn.state === 'connected') {
      const ver = conn.daemon.version ? `v${conn.daemon.version}` : 'Connected';
      text.textContent = `Connection · ${ver}`;
    } else if (conn.state === 'connecting') {
      text.textContent = 'Connection · Connecting…';
    } else if (conn.hcCli.installed) {
      text.textContent = 'Connection · Daemon stopped';
    } else {
      text.textContent = 'Connection · hc not found';
    }
    summary.appendChild(text);

    const actions = document.createElement('span');
    actions.className = 'connection-summary-actions';
    if (conn.state === 'disconnected') {
      const quickBtn = document.createElement('button');
      quickBtn.type = 'button';
      quickBtn.className = 'banner-action-btn';
      quickBtn.textContent = conn.hcCli.installed ? 'Start' : 'Install';
      quickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        vscode.postMessage({
          type: 'connectionAction',
          action: conn.hcCli.installed ? 'startDaemon' : 'installCore',
        });
      });
      actions.appendChild(quickBtn);
    } else if (conn.state === 'connected') {
      const addMachineBtn = document.createElement('button');
      addMachineBtn.type = 'button';
      addMachineBtn.className = 'banner-action-btn';
      addMachineBtn.textContent = '+ Machine';
      addMachineBtn.title = 'Add or manage remote SSH machines';
      addMachineBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        vscode.postMessage({
          type: 'connectionAction',
          action: 'addMachine',
        });
      });
      actions.appendChild(addMachineBtn);
    }
    summary.appendChild(actions);

    const toggleExpand = () => {
      vscode.postMessage({ type: 'toggleConnection', expanded: !conn.expanded });
    };
    summary.addEventListener('click', toggleExpand);
    summary.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleExpand();
      }
    });
    connectionStripEl.appendChild(summary);

    if (!conn.expanded) {
      return;
    }

    const details = document.createElement('div');
    details.className = 'connection-details';

    const rows = [
      {
        key: 'hc CLI',
        value: conn.hcCli.installed
          ? conn.hcCli.version || conn.hcCli.path || 'Installed'
          : 'Not found (click to install)',
        tooltip: conn.hcCli.path || 'Click to install herdr-core (hc)',
        action: conn.hcCli.installed ? null : 'installCore',
        linkStyle: !conn.hcCli.installed,
      },
      {
        key: 'Daemon',
        value: conn.daemon.running
          ? [conn.daemon.version ? `v${conn.daemon.version}` : 'Running', conn.daemon.pid ? `PID ${conn.daemon.pid}` : '']
              .filter(Boolean)
              .join(' · ')
          : conn.hcCli.installed
            ? 'Stopped (click to start)'
            : 'Disconnected',
        tooltip: conn.daemon.running
          ? `Connected to ${conn.daemon.socketPath}`
          : conn.daemon.error || 'Click to run hc server start',
        action: conn.daemon.running ? 'refresh' : conn.hcCli.installed ? 'startDaemon' : null,
        linkStyle: !conn.daemon.running && conn.hcCli.installed,
      },
      {
        key: 'Socket',
        value: conn.daemon.socketPath || '',
        tooltip: `${conn.daemon.socketPath}\nClick to copy path`,
        action: 'copySocket',
      },
      {
        key: 'herdr-app',
        value: conn.herdrApp.installed ? 'Available' : 'Not found (Spaces read-only)',
        tooltip:
          conn.herdrApp.path || 'Install Herdr.app to create, rename, or adopt Spaces',
        action: null,
      },
      {
        key: 'Mode',
        value: conn.modeLabel,
        tooltip: 'Click to toggle between Mode A (Native) and Mode B (XTerm Webview)',
        action: 'switchMode',
        linkStyle: true,
      },
      {
        key: 'Machines',
        value:
          Array.isArray(conn.machines) && conn.machines.length > 0
            ? `${conn.machines.filter((m) => m.state === 'connected').length}/${conn.machines.length} connected · Manage…`
            : 'Add machine…',
        tooltip: 'Add or manage remote SSH machines',
        action: 'addMachine',
        linkStyle: true,
      },
    ];

    for (const item of rows) {
      const row = document.createElement('div');
      row.className = `conn-detail-row${item.action ? ' clickable' : ''}`;
      if (item.tooltip) {
        row.title = item.tooltip;
      }

      const keyEl = document.createElement('span');
      keyEl.className = 'conn-detail-key';
      keyEl.textContent = item.key;
      row.appendChild(keyEl);

      const valEl = document.createElement('span');
      valEl.className = `conn-detail-val${item.linkStyle ? ' action-link' : ''}`;
      valEl.textContent = item.value;
      row.appendChild(valEl);

      if (item.action) {
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', '0');
        const trigger = () =>
          vscode.postMessage({ type: 'connectionAction', action: item.action });
        row.addEventListener('click', trigger);
        row.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            trigger();
          }
        });
      }

      details.appendChild(row);
    }

    connectionStripEl.appendChild(details);
  }

  function renderAll() {
    if (!appState) {
      return;
    }
    renderSessionsBadge();
    renderToolbar();
    renderLists();
    renderConnectionStrip();
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.type !== 'state') {
      return;
    }
    providerIcons = msg.providerIcons || {};
    appState = msg;
    renderAll();
  });

  document.addEventListener('click', (e) => {
    if (
      !contextMenuEl.contains(e.target) &&
      !(contextSubmenuEl && contextSubmenuEl.contains(e.target))
    ) {
      closeMenus();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideTooltip();
      closeMenus();
    }
  });
  window.addEventListener('blur', () => {
    hideTooltip();
    closeMenus();
  });
  for (const root of [treeRootEl, sessionsRootEl]) {
    root.addEventListener('scroll', () => {
      hideTooltip();
      closeMenus();
    });
  }

  setupPaneDivider();
  vscode.postMessage({ type: 'ready' });
})();
