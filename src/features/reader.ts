import { parseRoute, type Route } from '../github/context';
import { loadModel, readFile, type Model } from '../github/model';
import { focusNative, nativeMode, nativeUrl, saveResume, type Resume } from '../github/native';
import { loadSettings, maxSidebarWidth, minSidebarWidth, modes, saveSettings, type Mode, type Settings } from '../settings';
import { renderCode } from './code';
import { renderPatch } from './patch';
import { button, fileTree } from './tree';

const labels: Record<Mode, string> = { before: '旧版', after: '新版', unified: '合并', split: '左右' };
const sourceMode = (mode: Mode): mode is 'before' | 'after' => mode === 'before' || mode === 'after';

export class Reader {
  private readonly shell = document.createElement('section');
  private readonly code = document.createElement('div');
  private readonly message = document.createElement('div');
  private readonly navigation = document.createElement('nav');
  private readonly panel = document.createElement('aside');
  private readonly resizeHandle = document.createElement('div');
  private readonly settingsPanel = document.createElement('aside');
  private readonly settings = loadSettings();
  private readonly modeButtons = new Map<Mode, HTMLButtonElement>();
  private readonly previous = button('‹', () => this.select(this.index - 1));
  private readonly next = button('›', () => this.select(this.index + 1));
  private readonly choose = button('选择文件', () => this.toggleFiles());
  private readonly side = button('☰', () => this.toggleFiles());
  private readonly gear = button('⚙', () => this.toggleSettings());
  private readonly closeButton = button('×', () => this.close());
  private readonly desktop = matchMedia('(orientation: landscape) and (min-width: 641px)');
  private readonly controller = new AbortController();
  private readonly cache = new Map<string, string>();
  private readonly nativeAncestors: HTMLElement[] = [];
  private pending?: AbortController;
  private model?: Model;
  private index = 0;
  private drawer = false;
  private resumeScroll: number;
  private returnFocus: HTMLElement | null = null;
  private readonly originalScroll = { x: window.scrollX, y: window.scrollY };

  constructor(private readonly root: HTMLElement | null, private readonly route: Route,
    private readonly close: () => void, private readonly resume?: Resume) {
    if (resume) this.settings.mode = resume.mode;
    this.resumeScroll = resume?.scrollTop ?? 0;
    this.shell.className = 'gir-shell';
    this.shell.setAttribute('aria-label', 'GitHub 沉浸式阅读');
    this.code.className = 'gir-code';
    this.code.tabIndex = 0;
    this.message.className = 'gir-message';
    this.message.setAttribute('role', 'status');
    this.settingsPanel.className = 'gir-settings';
    this.settingsPanel.hidden = true;
    this.panel.className = 'gir-panel';
    this.panel.setAttribute('aria-label', '变更文件');
    this.panel.id = 'gir-file-panel';
    this.navigation.className = 'gir-navigation';
    this.navigation.setAttribute('aria-label', '文件导航');
    this.previous.setAttribute('aria-label', '上一个文件');
    this.next.setAttribute('aria-label', '下一个文件');
    this.choose.setAttribute('aria-controls', this.panel.id);
    this.side.setAttribute('aria-label', '切换文件树');
    this.side.setAttribute('aria-controls', this.panel.id);
    this.gear.setAttribute('aria-label', '阅读设置');
    this.settingsPanel.id = 'gir-settings-panel';
    this.gear.setAttribute('aria-controls', this.settingsPanel.id);
    this.gear.setAttribute('aria-expanded', 'false');
    this.closeButton.setAttribute('aria-label', '退出沉浸式阅读');
    const toolbar = document.createElement('header');
    toolbar.className = 'gir-toolbar';
    const modeGroup = document.createElement('div');
    modeGroup.className = 'gir-modes';
    modeGroup.setAttribute('role', 'group');
    modeGroup.setAttribute('aria-label', '阅读模式');
    modes.forEach((mode) => {
      const control = button(labels[mode], () => this.changeMode(mode));
      this.modeButtons.set(mode, control);
      modeGroup.append(control);
    });
    const title = document.createElement('span');
    title.className = 'gir-title';
    title.textContent = '#' + this.route.number;
    toolbar.append(this.side, title, this.navigation, modeGroup, this.gear, this.closeButton);
    this.navigation.append(this.previous, this.choose, this.next);
    this.buildResizeHandle();
    this.shell.append(toolbar, this.panel, this.resizeHandle, this.code, this.settingsPanel);
    this.buildSettings();
  }

  mount(): void {
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const signal = this.controller.signal;
    this.desktop.addEventListener('change', () => {
      this.drawer = false;
      this.updateLayout();
    }, { signal });
    window.addEventListener('resize', () => this.applySidebarWidth(), { signal });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (!this.settingsPanel.hidden) {
        this.toggleSettings();
        this.gear.focus();
      } else if (this.drawer) {
        this.drawer = false;
        this.updateLayout();
        this.choose.focus();
      } else if (this.shell.contains(document.activeElement) || this.root?.contains(document.activeElement)) {
        this.close();
      }
    }, { signal });
    for (let parent = this.root?.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      parent.classList.add('gir-native-ancestor');
      this.nativeAncestors.push(parent);
    }
    this.root?.classList.add('gir-native');
    document.body.classList.add('gir-active');
    document.body.append(this.shell);
    this.updateLayout();
    this.closeButton.focus({ preventScroll: true });
    void this.load();
  }

  destroy(): void {
    this.controller.abort();
    this.pending?.abort();
    this.cache.clear();
    this.shell.remove();
    this.root?.classList.remove('gir-native');
    this.nativeAncestors.forEach((parent) => parent.classList.remove('gir-native-ancestor'));
    this.root?.style.removeProperty('--gir-font-size');
    document.body.classList.remove('gir-active');
    document.body.style.removeProperty('--gir-side-width');
    this.returnFocus?.focus({ preventScroll: true });
    window.scrollTo(this.originalScroll.x, this.originalScroll.y);
  }

  private async load(): Promise<void> {
    const { signal } = this.controller;
    this.updateNavigation();
    this.updateMode();
    this.show('正在读取变更文件…');
    try {
      this.model = await loadModel(this.root, this.route, signal);
      if (signal.aborted) return;
      const anchor = this.resume?.file || location.hash.slice(1);
      const start = this.model.files.findIndex((file) => file.id === anchor || anchor.startsWith(file.id + 'L') || anchor.startsWith(file.id + 'R'));
      this.index = Math.max(0, start);
      const header = document.createElement('strong');
      header.textContent = '变更文件 (' + this.model.files.length + ')';
      this.panel.replaceChildren(header);
      if (this.model.incomplete) {
        const alert = document.createElement('p');
        alert.className = 'gir-incomplete';
        alert.textContent = 'GitHub 只提供了部分文件，清单可能不完整。';
        this.panel.append(alert);
      }
      this.panel.append(fileTree(this.model.files, (index) => this.select(index)));
      this.updateNavigation();
      await this.display();
    } catch (error) {
      if (!signal.aborted) {
        this.show(error instanceof Error ? error.message : '无法读取 GitHub 变更清单', () => { void this.load(); });
      }
    }
  }

  private changeMode(mode: Mode): void {
    if (mode === this.settings.mode) return;
    this.settings.mode = mode;
    this.persist();
    this.updateMode();
    if (this.model) void this.display();
  }

  private select(index: number): void {
    if (!this.model?.files[index]) return;
    const same = this.index === index;
    this.index = index;
    this.drawer = false;
    this.updateLayout();
    this.updateNavigation();
    if (!same || !sourceMode(this.settings.mode)) void this.display();
  }

  private updateMode(): void {
    for (const [mode, element] of this.modeButtons) element.setAttribute('aria-pressed', String(mode === this.settings.mode));
  }

  private updateNavigation(): void {
    const files = this.model?.files ?? [];
    const file = files[this.index];
    this.previous.disabled = this.index === 0;
    this.next.disabled = this.index + 1 >= files.length;
    this.choose.textContent = file ? file.newPath.split('/').at(-1) + ' (' + (this.index + 1) + '/' + files.length + ')' : '变更文件';
    this.choose.title = file?.newPath ?? '';
    this.choose.disabled = files.length === 0;
    this.side.disabled = files.length === 0;
    this.panel.querySelectorAll<HTMLElement>('[data-file-index]').forEach((item) => {
      if (item.dataset.fileIndex === String(this.index)) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
  }

  private async display(): Promise<void> {
    this.pending?.abort();
    this.pending = new AbortController();
    const signal = this.pending.signal;
    const model = this.model!;
    const mode = this.settings.mode;
    const file = model.files[this.index];
    if (!file && sourceMode(mode)) {
      this.show(model.incomplete ? '文件清单暂不可用，请返回原生页面' : '没有变更文件');
      return;
    }
    if (!sourceMode(mode)) {
      if (!this.root) {
        if (!file) {
          this.show('没有变更文件。');
        } else if (typeof file.patch !== 'string' || file.patch.length > 250_000) {
          this.show('GitHub 没有提供可显示的文本 Diff。', undefined, nativeUrl());
        } else {
          try {
            this.code.replaceChildren(renderPatch(file.patch, mode === 'split'));
            this.code.scrollTo(0, 0);
            this.setSurface('source');
          } catch {
            this.show('此文件的文本 Diff 不可用。', undefined, nativeUrl());
          }
        }
        return;
      }
      const actual = nativeMode(this.root);
      if (actual && actual !== mode) {
        const url = nativeUrl(mode, file);
        if (new URL(location.href).searchParams.get('diff') === mode) {
          this.show('GitHub 未应用所选的 Diff 布局。', undefined, url);
          return;
        }
        if (Array.from(this.root.querySelectorAll<HTMLTextAreaElement>('textarea')).some((field) => field.value.trim())) {
          this.show('当前 Diff 有正在编辑的评论。请先处理评论，或在新标签页查看另一种布局。', undefined, url);
          return;
        }
        try {
          saveResume({ key: parseRoute(url)!.key, file: file?.id ?? '', mode, scrollTop: this.root.scrollTop });
        } catch {
          this.show('浏览器无法保存切换状态。', undefined, url);
          return;
        }
        location.assign(url.href);
        return;
      }
      this.setSurface('native');
      try {
        if (this.resumeScroll) {
          this.root.scrollTop = this.resumeScroll;
          this.resumeScroll = 0;
        }
        else if (file && !await focusNative(this.root, file, signal) && !signal.aborted) {
          this.show('GitHub 尚未载入此文件的 Diff。', () => { void this.display(); }, nativeUrl(mode, file));
        }
      } catch (error) {
        if (!signal.aborted) this.show(error instanceof Error ? error.message : '无法显示 GitHub 原生 Diff', undefined, nativeUrl(mode, file));
      }
      return;
    }
    if (!file) return;
    if (file.status === 'A' && mode === 'before' || file.status === 'D' && mode === 'after') {
      this.show(mode === 'before' ? '新增文件没有旧版。' : '删除文件没有新版。');
      return;
    }
    if (!model.revisions) {
      this.show('无法确认当前比较的提交 SHA。', undefined, nativeUrl(undefined, file));
      return;
    }
    const path = mode === 'before' ? file.oldPath : file.newPath;
    this.show('正在读取 ' + path + '…');
    try {
      const key = mode + ':' + file.id;
      const source = this.cache.get(key) ?? await readFile(this.route, model, file, mode, signal);
      if (signal.aborted) return;
      const rendered = renderCode(source, path);
      this.cache.delete(key);
      this.cache.set(key, source);
      if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value!);
      this.code.replaceChildren(rendered);
      this.code.scrollTo(0, 0);
      this.setSurface('source');
    } catch (error) {
      if (!signal.aborted) this.show(error instanceof Error ? error.message : '无法读取文件',
        () => { void this.display(); }, nativeUrl(undefined, file));
    }
  }

  private show(text: string, retry?: () => void, link?: URL): void {
    const description = document.createElement('p');
    description.textContent = text;
    this.message.replaceChildren(description);
    if (retry) this.message.append(button('重试', retry));
    if (link) {
      const open = document.createElement('a');
      open.href = link.href;
      open.target = '_blank';
      open.rel = 'noopener';
      open.textContent = '在新标签页使用 GitHub 原生查看';
      this.message.append(open);
    }
    this.code.replaceChildren(this.message);
    this.setSurface('source');
  }

  private setSurface(surface: 'source' | 'native'): void {
    this.shell.dataset.surface = surface;
    this.code.hidden = surface === 'native';
  }

  private persist(): void {
    if (!saveSettings(this.settings)) this.gear.title = '脚本管理器设置存储不可用';
  }

  private toggleFiles(): void {
    if (this.desktop.matches) {
      this.settings.sidebar = !this.settings.sidebar;
      this.persist();
    } else {
      this.drawer = !this.drawer;
    }
    this.updateLayout();
  }

  private toggleSettings(): void {
    this.settingsPanel.hidden = !this.settingsPanel.hidden;
    this.gear.setAttribute('aria-expanded', String(!this.settingsPanel.hidden));
  }

  private updateLayout(): void {
    this.shell.dataset.sidebar = String(this.desktop.matches && this.settings.sidebar);
    this.applySidebarWidth();
    this.shell.dataset.drawer = String(this.drawer);
    this.shell.dataset.selector = this.settings.selectorPosition;
    this.shell.dataset.wrap = String(this.settings.wrap);
    this.shell.dataset.lineNumbers = String(this.settings.lineNumbers);
    this.shell.dataset.highlighting = String(this.settings.highlighting);
    this.shell.style.setProperty('--gir-font-size', this.settings.fontSize + 'px');
    this.root?.style.setProperty('--gir-font-size', this.settings.fontSize + 'px');
    this.side.setAttribute('aria-expanded', String(this.desktop.matches ? this.settings.sidebar : this.drawer));
    this.choose.setAttribute('aria-expanded', String(this.drawer));
  }

  private sidebarLimit(): number {
    return Math.max(minSidebarWidth, Math.min(maxSidebarWidth, Math.floor(window.innerWidth * 0.55)));
  }

  private applySidebarWidth(): void {
    const limit = this.sidebarLimit();
    const width = Math.min(this.settings.sidebarWidth, limit);
    document.body.style.setProperty('--gir-side-width', width + 'px');
    this.resizeHandle.setAttribute('aria-valuemax', String(limit));
    this.resizeHandle.setAttribute('aria-valuenow', String(width));
  }

  private buildResizeHandle(): void {
    const handle = this.resizeHandle;
    handle.className = 'gir-resize-handle';
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-label', '调整文件树宽度');
    handle.setAttribute('aria-controls', this.panel.id);
    handle.setAttribute('aria-valuemin', String(minSidebarWidth));
    handle.title = '拖动调整文件树宽度';

    const resize = (width: number) => {
      this.settings.sidebarWidth = Math.min(this.sidebarLimit(), Math.max(minSidebarWidth, Math.round(width)));
      this.applySidebarWidth();
    };
    let drag: { pointer: number; x: number; width: number; savedWidth: number } | undefined;
    handle.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      drag = { pointer: event.pointerId, x: event.clientX, width: this.panel.offsetWidth,
        savedWidth: this.settings.sidebarWidth };
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('gir-dragging');
      event.preventDefault();
    });
    handle.addEventListener('pointermove', (event) => {
      if (event.pointerId !== drag?.pointer || event.clientX === drag.x && this.settings.sidebarWidth === drag.savedWidth) return;
      resize(drag.width + event.clientX - drag.x);
    });
    handle.addEventListener('lostpointercapture', (event) => {
      if (event.pointerId !== drag?.pointer) return;
      if (this.settings.sidebarWidth !== drag.savedWidth) this.persist();
      drag = undefined;
      handle.classList.remove('gir-dragging');
    });
    handle.addEventListener('keydown', (event) => {
      const width = Math.min(this.settings.sidebarWidth, this.sidebarLimit());
      const step = event.shiftKey ? 40 : 10;
      const target: Record<string, number> = { ArrowLeft: width - step, ArrowRight: width + step,
        Home: minSidebarWidth, End: this.sidebarLimit() };
      if (!Object.hasOwn(target, event.key)) return;
      event.preventDefault();
      resize(target[event.key]);
      this.persist();
    });
  }

  private buildSettings(): void {
    const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
      this.settings[key] = value;
      this.persist();
      this.updateLayout();
    };
    const check = (label: string, key: 'wrap' | 'lineNumbers' | 'highlighting') => {
      const field = document.createElement('input');
      field.type = 'checkbox';
      field.checked = this.settings[key];
      field.addEventListener('change', () => set(key, field.checked));
      const wrapper = document.createElement('label');
      wrapper.append(field, label);
      return wrapper;
    };
    const size = document.createElement('input');
    size.type = 'range';
    size.min = '10';
    size.max = '24';
    size.value = String(this.settings.fontSize);
    const sizeLabel = document.createElement('label');
    const pixels = document.createElement('output');
    pixels.textContent = size.value + ' px';
    sizeLabel.append('字号 ', size, pixels);
    size.addEventListener('input', () => {
      set('fontSize', Number(size.value));
      pixels.textContent = size.value + ' px';
    });
    const position = document.createElement('select');
    position.add(new Option('底部', 'bottom'));
    position.add(new Option('顶部', 'top'));
    position.value = this.settings.selectorPosition;
    position.addEventListener('change', () => set('selectorPosition', position.value === 'top' ? 'top' : 'bottom'));
    const positionLabel = document.createElement('label');
    positionLabel.append('竖屏文件选择器 ', position);
    this.settingsPanel.append(sizeLabel, check('自动换行', 'wrap'), check('行号', 'lineNumbers'),
      check('语法高亮', 'highlighting'), positionLabel);
  }
}
