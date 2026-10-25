/* Compact editor chrome. Move the original controls to preserve their bindings. */
(() => {
  const make = (tag, className) => {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  };
  const top = document.querySelector('.topbar');
  const left = document.querySelector('.top-left');
  const right = document.querySelector('.top-right');
  const palette = document.querySelector('.palette-bar');
  const chords = document.querySelector('.chord-quickbar');
  const workspace = document.querySelector('.workspace');
  const fileGroups = [...left.querySelectorAll('.top-group')];
  const fileDrawer = make('section', 'chrome-drawer');
  const settingsDrawer = make('section', 'chrome-drawer');
  const libBtn = document.getElementById('btn-library');
  const save = document.getElementById('btn-save');
  if (libBtn) left.append(libBtn);
  if (save) left.append(save);
  fileGroups.forEach(group => fileDrawer.append(group));
  while (right.firstChild) settingsDrawer.append(right.firstChild);
  const toggleStdBtn = document.getElementById('btn-toggle-std');
  const viewModeBtn = document.getElementById('btn-view-mode');
  const fbBtn = document.getElementById('btn-fretboard');
  if (toggleStdBtn) right.append(toggleStdBtn);
  if (viewModeBtn) right.append(viewModeBtn);
  if (fbBtn) right.append(fbBtn);
  const drawers = [];
  function drawerButton(label, drawer, host, id) {
    drawer.id = id;
    drawer.hidden = true;
    drawer.setAttribute('aria-label', label);
    const button = make('button', 'btn chrome-toggle');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-controls', id);
    button.setAttribute('aria-expanded', 'false');
    const close = make('button', 'btn drawer-close');
    close.textContent = '✕ 閉じる';
    close.type = 'button';
    function setOpen(open, focus = false) {
      drawer.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      button.classList.toggle('active', open);
      if (focus) button.focus();
    }
    button.addEventListener('click', () => {
      const open = drawer.hidden;
      drawers.forEach(item => item.setOpen(false));
      setOpen(open);
    });
    close.addEventListener('click', () => setOpen(false, true));
    drawer.prepend(close);
    host.append(button);
    drawers.push({ drawer, button, setOpen });
  }
  drawerButton('📁 ファイル・出力', fileDrawer, left, 'file-tools');
  drawerButton('⚙ 表示・設定', settingsDrawer, right, 'display-tools');
  top.after(fileDrawer, settingsDrawer);

  // 音価（sections[0]）は常に触れるよう上部ツールバー（.palette-bar）に常時表示しておく
  const sections = [...palette.querySelectorAll('.pal-section')];
  const durationSection = sections[0];
  palette.innerHTML = '';
  palette.classList.add('duration-topbar');
  if (durationSection) {
    palette.append(durationSection);
  }

  const editor = make('div', 'editor-area');
  const rail = make('nav', 'tool-rail');
  rail.setAttribute('aria-label', '楽譜編集ツール');
  const panel = make('aside', 'tool-panel');
  panel.id = 'editor-tools';
  panel.hidden = true;
  const heading = make('div', 'tool-panel-heading');
  const title = make('strong', '');
  const close = make('button', 'btn');
  close.textContent = '✕ 閉じる';
  close.setAttribute('aria-label', '編集ツールを閉じる');
  heading.append(title, close);
  panel.append(heading);

  const categories = [
    ['↔', '選択', [sections[1]]],
    ['▥', '小節', [sections[2]]],
    ['🎸', '奏法', [sections[3], sections[4]]],
    ['♯', '和音', [chords]]
  ];
  let activeButton = null;
  const groups = [];
  function closePanel(focus = false) {
    panel.hidden = true;
    if (activeButton) {
      activeButton.setAttribute('aria-expanded', 'false');
      activeButton.classList.remove('active');
      if (focus) activeButton.focus();
    }
    activeButton = null;
  }
  categories.forEach(([icon, label, controls], index) => {
    const group = make('div', 'tool-category');
    group.id = `tool-category-${index}`;
    group.hidden = true;
    controls.forEach(control => {
      if (control) group.append(control);
    });
    panel.append(group);
    groups.push(group);
    const button = make('button', 'btn rail-button');
    button.type = 'button';
    const symbol = make('span', 'rail-icon');
    symbol.textContent = icon;
    symbol.setAttribute('aria-hidden', 'true');
    const caption = make('span', 'rail-label');
    caption.textContent = label;
    button.append(symbol, caption);
    button.title = `${label}ツールを開閉`;
    button.setAttribute('aria-controls', group.id);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      const wasActive = activeButton === button;
      closePanel();
      if (wasActive) return;
      groups.forEach(item => { item.hidden = item !== group; });
      panel.hidden = false;
      title.textContent = `${label}ツール`;
      activeButton = button;
      button.classList.add('active');
      button.setAttribute('aria-expanded', 'true');
    });
    rail.append(button);
  });
  close.addEventListener('click', () => closePanel(true));
  workspace.before(editor);
  editor.append(rail, panel, workspace);

  document.addEventListener('pointerdown', event => {
    drawers.forEach(item => {
      if (!item.drawer.contains(event.target) && !item.button.contains(event.target)) item.setOpen(false);
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    drawers.forEach(item => { if (!item.drawer.hidden) item.setOpen(false, true); });
    closePanel(true);
  });
})();

