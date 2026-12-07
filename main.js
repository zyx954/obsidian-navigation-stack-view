"use strict";

const {
  ItemView,
  MarkdownView,
  Menu,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
  setTooltip
} = require("obsidian");

const VIEW_TYPE_NAVIGATION_STACK = "navigation-stack-view";
const CORE_GO_BACK_COMMAND_ID = "app:go-back";
const CORE_GO_FORWARD_COMMAND_ID = "app:go-forward";
const DEFAULT_SETTINGS = Object.freeze({
  // Off by default: Obsidian's Back/Forward commands keep their native behaviour
  // until the user opts in to routing them through this plugin's stack.
  overrideCoreNavigationCommands: false
});
const NAVIGABLE_VIEW_TYPES = new Set([
  "markdown"
]);

// ---------------------------------------------------------------------------
// confirm-destructive (vendored)
// ---------------------------------------------------------------------------
// Contract: resolves to a boolean; Cancel has the default focus (Enter never
// triggers the destructive action); Esc, clicking the backdrop or closing the
// dialog all resolve to false.

function createConfirmDestructive(Modal) {
  return function confirmDestructive(app, options) {
    const {
      title,
      detail,
      confirmText = "Confirm",
      cancelText = "Cancel",
      items = null,
      maxItems = 12
    } = options || {};

    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      const modal = new Modal(app);
      modal.onOpen = () => {
        const { contentEl, titleEl } = modal;
        titleEl.setText(title || "Confirm");
        contentEl.empty();

        if (detail) {
          contentEl.createEl("p", { text: detail });
        }

        if (Array.isArray(items) && items.length > 0) {
          const shown = items.slice(0, maxItems);
          const list = contentEl.createEl("ul");
          for (const item of shown) {
            list.createEl("li", { text: String(item) });
          }
          if (items.length > shown.length) {
            contentEl.createEl("p", {
              text: `… and ${items.length - shown.length} more (${items.length} in total)`
            });
          }
        }

        const buttons = contentEl.createDiv({ cls: "modal-button-container" });
        const cancelBtn = buttons.createEl("button", { text: cancelText });
        cancelBtn.addEventListener("click", () => {
          finish(false);
          modal.close();
        });

        const confirmBtn = buttons.createEl("button", { text: confirmText });
        confirmBtn.classList.add("mod-warning");
        confirmBtn.addEventListener("click", () => {
          finish(true);
          modal.close();
        });

        // Focus Cancel by default: Enter must not trigger the destructive action.
        window.setTimeout(() => cancelBtn.focus(), 0);
      };
      modal.onClose = () => {
        modal.contentEl.empty();
        finish(false);
      };
      modal.open();
    });
  };
}

// ---------------------------------------------------------------------------
// NavigationEntry helpers
// ---------------------------------------------------------------------------

/**
 * A navigation entry for a content view supported by this plugin.
 *
 * @typedef {Object} NavigationEntry
 * @property {string} key        – stable dedup key (viewType + identity fields)
 * @property {string} viewType   – e.g. "markdown"
 * @property {Object} viewState  – full Obsidian ViewState for leaf.setViewState()
 * @property {string} title      – human-readable display name
 * @property {string} subtitle   – secondary info (file path)
 * @property {number} timestamp  – Date.now() when entry was created
 */

function buildEntryKey(viewType, state) {
  if (viewType === "markdown") {
    return `markdown::${state?.file ?? ""}`;
  }
  return `${viewType}::`;
}

function entryFromMarkdownFile(file) {
  if (!file || !(file instanceof TFile)) return null;
  // Only Markdown notes are tracked; other files (PDF, images, canvas) keep their native history.
  if (file.extension !== "md") return null;
  const viewState = {
    type: "markdown",
    state: { file: file.path, mode: "source" }
  };
  return {
    key: buildEntryKey("markdown", viewState.state),
    viewType: "markdown",
    viewState,
    title: file.basename,
    subtitle: file.path,
    timestamp: Date.now()
  };
}

function entryFromMarkdownPath(path, vault) {
  if (typeof path !== "string" || path.length === 0) return null;
  const file = vault.getFileByPath(path);
  if (file) return entryFromMarkdownFile(file);
  // File may have been deleted but we still need an entry for display
  const lastSegment = path.split("/").pop() ?? path;
  const basename = lastSegment.replace(/\.md$/i, "");
  return {
    key: buildEntryKey("markdown", { file: path }),
    viewType: "markdown",
    viewState: { type: "markdown", state: { file: path, mode: "source" } },
    title: basename,
    subtitle: path,
    timestamp: Date.now()
  };
}

/** Resolves after `count` animation frames, or after a short timeout when frames are paused (hidden window). */
function waitForNextFrames(count) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const step = (remaining) => {
      if (remaining <= 0) {
        finish();
        return;
      }
      window.requestAnimationFrame(() => step(remaining - 1));
    };
    step(count);
    window.setTimeout(finish, 200);
  });
}

function isNavigableLeaf(leaf) {
  const viewType = leaf?.view?.getViewType?.();
  return NAVIGABLE_VIEW_TYPES.has(viewType);
}

function entryFromActiveLeaf(leaf) {
  if (!leaf || !leaf.view) return null;
  const viewType = leaf.view.getViewType?.();
  if (!viewType) return null;

  if (viewType === "markdown") {
    const file = leaf.view.file;
    if (file instanceof TFile) return entryFromMarkdownFile(file);
    return null;
  }

  // Sidebars and other generic views must never become navigation entries.
  return null;
}


// ---------------------------------------------------------------------------
// NavigationStackView (sidebar panel)
// ---------------------------------------------------------------------------

class NavigationStackView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() {
    return VIEW_TYPE_NAVIGATION_STACK;
  }

  getDisplayText() {
    return "Navigation stack";
  }

  getIcon() {
    return "history";
  }

  async onOpen() {
    this.render();
  }

  async onClose() {
    this.contentEl.empty();
  }

  onPaneMenu(menu) {
    menu
      .addItem((item) =>
        item
          .setTitle("Refresh")
          .setIcon("refresh-cw")
          .onClick(() => this.render())
      )
      .addItem((item) =>
        item
          .setTitle("Clear navigation stack")
          .setIcon("trash-2")
          .onClick(() => this.plugin.requestClearStack())
      )
      .addItem((item) =>
        item
          .setTitle("Close")
          .setIcon("cross")
          .onClick(() => this.app.workspace.detachLeavesOfType(VIEW_TYPE_NAVIGATION_STACK))
      );
  }

  render() {
    const container = this.contentEl;
    container.empty();

    const root = container.createDiv({ cls: "navigation-stack-view" });
    const toolbar = root.createDiv({ cls: "navigation-stack-view__toolbar" });

    this.createToolbarButton(toolbar, "Back", () => {
      void this.plugin.goBack();
    }, !this.plugin.canGoBack());
    this.createToolbarButton(toolbar, "Forward", () => {
      void this.plugin.goForward();
    }, !this.plugin.canGoForward());
    this.createToolbarButton(toolbar, "Clear", () => {
      this.plugin.requestClearStack();
    }, !this.plugin.hasAnyEntries());

    const snapshot = this.plugin.getStackSnapshot();

    this.renderSection(root, "Back", snapshot.backEntries, {
      emptyText: "No previous files.",
      onClick: (entry) => {
        void this.plugin.jumpToBackEntry(entry.actualIndex);
      }
    });

    this.renderSection(root, "Current", snapshot.currentEntry ? [snapshot.currentEntry] : [], {
      emptyText: "No active file.",
      current: true,
      onClick: (entry) => {
        void this.plugin.restoreEntry(entry);
      }
    });

    this.renderSection(root, "Forward", snapshot.forwardEntries, {
      emptyText: "No next files.",
      onClick: (entry) => {
        void this.plugin.jumpToForwardEntry(entry.actualIndex);
      }
    });
  }

  createToolbarButton(container, label, onClick, disabled) {
    const button = container.createEl("button", {
      cls: "navigation-stack-view__button",
      text: label
    });

    button.disabled = Boolean(disabled);
    button.addEventListener("click", onClick);
  }

  renderSection(root, title, entries, options) {
    const section = root.createDiv({ cls: "navigation-stack-view__section" });
    const header = section.createDiv({ cls: "navigation-stack-view__section-header" });

    header.createDiv({
      cls: "navigation-stack-view__section-title",
      text: title
    });
    header.createDiv({
      cls: "navigation-stack-view__section-count",
      text: `${entries.length}`
    });

    const body = section.createDiv({ cls: "navigation-stack-view__section-body" });

    if (entries.length === 0) {
      body.createDiv({
        cls: "navigation-stack-view__empty",
        text: options.emptyText
      });
      return;
    }

    entries.forEach((entry) => {
      const item = body.createDiv({
        cls: `navigation-stack-view__item${options.current ? " navigation-stack-view__current" : ""}`
      });
      // A div with role="button" rather than a <button>: Obsidian's global
      // button styles (fixed height, centred text, filled background) would
      // otherwise clip the two-line title/path layout.
      const button = item.createDiv({
        cls: "navigation-stack-view__item-button",
        attr: { role: "button", tabindex: "0" }
      });

      button.createDiv({
        cls: "navigation-stack-view__item-title",
        text: entry.title
      });
      button.createDiv({
        cls: "navigation-stack-view__item-path",
        text: entry.subtitle
      });

      setTooltip(button, entry.subtitle);
      button.addEventListener("click", () => options.onClick(entry));
      button.addEventListener("keydown", (evt) => {
        if (evt.key === "Enter" || evt.key === " ") {
          evt.preventDefault();
          options.onClick(entry);
        }
      });
    });
  }
}


// ---------------------------------------------------------------------------
// NavigationStackSettingTab
// ---------------------------------------------------------------------------

class NavigationStackSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Override core back/forward")
      .setDesc(
        "Route Obsidian's Back and Forward commands (and the hotkeys bound to them) through this plugin's " +
          "stack instead of the built-in history. When the current tab is not a Markdown note (PDF, canvas, graph) " +
          "or the stack has nowhere to go, the commands fall back to Obsidian's native history. Turn this off to " +
          "hand Back and Forward fully back to Obsidian; disabling the plugin does the same."
      )
      .addToggle((toggle) => {
        toggle.setValue(this.plugin.settings.overrideCoreNavigationCommands).onChange(async (value) => {
          this.plugin.settings.overrideCoreNavigationCommands = value;
          await this.plugin.saveSettings();

          if (value) {
            this.plugin.applyCoreNavigationOverride();
          } else {
            this.plugin.removeCoreNavigationOverride();
          }
        });
      });
  }
}


// ---------------------------------------------------------------------------
// NavigationStackPlugin (main plugin)
// ---------------------------------------------------------------------------

module.exports = class NavigationStackPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) || {});
    this.confirmDestructive = createConfirmDestructive(Modal);

    /** @type {NavigationEntry[]} */
    this.backStack = [];
    /** @type {NavigationEntry[]} */
    this.forwardStack = [];
    /** @type {NavigationEntry|null} */
    this.currentEntry = null;
    /** @type {NavigationEntry|null} The entry viewed right before the current one */
    this.previousEntry = null;
    /** @type {boolean} True while restoring history to suppress re-recording */
    this.isRestoringHistory = false;
    /** @type {WorkspaceLeaf|null} */
    this.navigationLeaf = null;
    /** @type {Array<() => void>} Undo functions for the core command override */
    this.coreOverrideRestorers = [];
    /** @type {boolean} */
    this.coreOverrideApplied = false;

    this.registerView(
      VIEW_TYPE_NAVIGATION_STACK,
      (leaf) => new NavigationStackView(leaf, this)
    );

    this.addSettingTab(new NavigationStackSettingTab(this.app, this));

    this.ribbonIconEl = this.addRibbonIcon("history", "Open navigation stack", async () => {
      await this.activateView();
    });
    this.ribbonIconEl.addClass("navigation-stack-view-ribbon-action");

    this.addCommand({
      id: "open-navigation-stack",
      name: "Open navigation stack",
      callback: async () => {
        await this.activateView();
      }
    });

    this.addCommand({
      id: "go-back-in-navigation-stack",
      name: "Go back in navigation stack",
      checkCallback: (checking) => {
        if (!this.canGoBack()) {
          return false;
        }

        if (!checking) {
          void this.goBack();
        }

        return true;
      }
    });

    this.addCommand({
      id: "go-forward-in-navigation-stack",
      name: "Go forward in navigation stack",
      checkCallback: (checking) => {
        if (!this.canGoForward()) {
          return false;
        }

        if (!checking) {
          void this.goForward();
        }

        return true;
      }
    });

    this.addCommand({
      id: "toggle-previous-note",
      name: "Toggle previous note",
      callback: () => {
        void this.togglePreviousNote();
      }
    });

    this.addCommand({
      id: "clear-navigation-stack",
      name: "Clear navigation stack",
      callback: () => {
        void this.requestClearStack();
      }
    });

    if (this.settings.overrideCoreNavigationCommands) {
      this.applyCoreNavigationOverride();
    }

    // --- Event Listeners ---

    // 1. file-open: track local file navigation (markdown and others)
    this.registerEvent(this.app.workspace.on("file-open", (file) => this.handleFileOpen(file)));

    // 2. vault rename/delete (update local markdown entries)
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.handleRename(file, oldPath)));
    this.registerEvent(this.app.vault.on("delete", (file) => this.handleDelete(file)));

    // 3. layout-change: ribbon placement + view refresh only
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      this.placeRibbonIconNearRecentFiles();
      this.refreshView();
    }));

    this.app.workspace.onLayoutReady(() => {
      this.syncCurrentWithActiveLeaf();
      this.placeRibbonIconNearRecentFiles();
      this.refreshView();
    });
  }

  onunload() {
    this.removeCoreNavigationOverride();
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_NAVIGATION_STACK);
  }

  // --- Settings ---

  async saveSettings() {
    await this.saveData(this.settings);
  }

  // --- Core navigation command override ---

  /**
   * Applies the core back/forward override. Idempotent: calling it while the
   * override is already active is a no-op, so the settings toggle can call it
   * freely.
   */
  applyCoreNavigationOverride() {
    if (this.coreOverrideApplied) return;
    this.coreOverrideApplied = true;

    this.overrideCoreNavigationCommand(CORE_GO_BACK_COMMAND_ID, () => this.goBack(), () => this.canGoBack());
    this.overrideCoreNavigationCommand(CORE_GO_FORWARD_COMMAND_ID, () => this.goForward(), () => this.canGoForward());
  }

  /**
   * Restores the original callbacks captured by overrideCoreNavigationCommand,
   * so disabling the setting hands Back/Forward back to Obsidian.
   */
  removeCoreNavigationOverride() {
    if (!this.coreOverrideApplied) return;

    for (const restore of this.coreOverrideRestorers) {
      restore();
    }
    this.coreOverrideRestorers = [];
    this.coreOverrideApplied = false;
  }

  overrideCoreNavigationCommand(commandId, callback, canRun) {
    const command = this.app.commands?.commands?.[commandId];

    if (!command) {
      return;
    }

    const originalCallback = command.callback;
    const originalCheckCallback = command.checkCallback;
    let restored = false;

    // Safe fallback: the stack only handles the command when the most recent
    // main-area tab is a Markdown note and the stack can move. Everything else
    // (PDF, canvas, graph, an empty stack) goes to Obsidian's original handler.
    const handledByStack = () => canRun() && isNavigableLeaf(this.app.workspace.getMostRecentLeaf());
    const runOriginal = (checking) => {
      if (typeof originalCheckCallback === "function") {
        return originalCheckCallback.call(command, checking);
      }
      if (typeof originalCallback === "function") {
        if (!checking) originalCallback.call(command);
        return true;
      }
      return false;
    };

    command.callback = () => {
      if (handledByStack()) {
        void callback();
      } else {
        runOriginal(false);
      }
    };
    command.checkCallback = (checking) => {
      if (!handledByStack()) {
        return runOriginal(checking);
      }

      if (!checking) {
        void callback();
      }

      return true;
    };

    this.coreOverrideRestorers.push(() => {
      if (restored) return;
      restored = true;
      command.callback = originalCallback;
      command.checkCallback = originalCheckCallback;
    });
  }

  // --- Stack queries ---

  canGoBack() {
    return this.currentEntry !== null && this.backStack.length > 0;
  }

  canGoForward() {
    return this.currentEntry !== null && this.forwardStack.length > 0;
  }

  hasAnyEntries() {
    return this.currentEntry !== null || this.backStack.length > 0 || this.forwardStack.length > 0;
  }

  // --- Push a new navigation entry ---

  pushNavigation(newEntry) {
    if (!newEntry) return;
    if (this.isRestoringHistory) return;

    // Dedup: same as current entry?
    if (this.currentEntry && this.currentEntry.key === newEntry.key) {
      this.refreshView();
      return;
    }

    // Normal navigation: push current to back, clear forward
    if (this.currentEntry) {
      this.backStack.push(this.currentEntry);
      this.forwardStack = [];
    }

    this.setCurrentEntry(newEntry);
    this.refreshView();
  }

  // --- Event handlers ---

  handleFileOpen(file) {
    if (this.isRestoringHistory) return;

    if (!(file instanceof TFile)) {
      this.refreshView();
      return;
    }

    const entry = entryFromMarkdownFile(file);
    if (!entry) {
      this.refreshView();
      return;
    }

    this.rememberNavigationLeaf();
    this.pushNavigation(entry);
  }

  handleRename(file, oldPath) {
    if (!(file instanceof TFile)) return;

    const oldKey = buildEntryKey("markdown", { file: oldPath });
    const updateEntry = (entry) => {
      if (entry.viewType === "markdown" && entry.key === oldKey) {
        entry.viewState.state.file = file.path;
        entry.key = buildEntryKey("markdown", { file: file.path });
        entry.title = file.basename;
        entry.subtitle = file.path;
      }
      return entry;
    };

    this.backStack = this.backStack.map(updateEntry);
    this.forwardStack = this.forwardStack.map(updateEntry);
    if (this.currentEntry) {
      updateEntry(this.currentEntry);
    }
    if (this.previousEntry) {
      updateEntry(this.previousEntry);
    }

    this.refreshView();
  }

  handleDelete(file) {
    if (!(file instanceof TFile)) return;

    const deletedKey = buildEntryKey("markdown", { file: file.path });
    const removedCurrent = this.currentEntry && this.currentEntry.key === deletedKey;

    this.backStack = this.backStack.filter((e) => e.key !== deletedKey);
    this.forwardStack = this.forwardStack.filter((e) => e.key !== deletedKey);

    if (this.previousEntry?.key === deletedKey) {
      this.previousEntry = null;
    }

    if (removedCurrent) {
      // Try to sync with whatever is now active
      this.currentEntry = null;
      this.syncCurrentWithActiveLeaf();
    }

    this.refreshView();
  }

  // --- Sync current with active leaf (startup, after delete) ---

  syncCurrentWithActiveLeaf() {
    if (this.currentEntry) return; // Already have a current entry

    const activeLeaf = this.getActiveMarkdownLeaf();
    if (!activeLeaf) return;

    const entry = entryFromActiveLeaf(activeLeaf);
    if (entry) {
      this.currentEntry = entry;
      this.rememberNavigationLeaf();
    }
  }

  // --- Leaf management ---

  /** The active leaf when it shows a Markdown note, otherwise null. */
  getActiveMarkdownLeaf() {
    return this.app.workspace.getActiveViewOfType(MarkdownView)?.leaf ?? null;
  }

  rememberNavigationLeaf() {
    const activeLeaf = this.getActiveMarkdownLeaf();
    if (!activeLeaf || !activeLeaf.view) return;

    // Only remember supported content leaves; never use a sidebar (such as
    // file-explorer) as a target for history restoration.
    if (!isNavigableLeaf(activeLeaf)) return;

    this.navigationLeaf = activeLeaf;
  }

  /**
   * Find a suitable leaf to restore a navigation entry into.
   * Priority:
   * 1. Cached navigationLeaf if it is a supported content leaf
   * 2. Active leaf if it is a supported content leaf
   * 3. First leaf matching the target viewType
   * 4. Create a new tab
   */
  getNavigationLeaf(targetViewType) {
    // 1. Cached leaf
    if (
      isNavigableLeaf(this.navigationLeaf)
    ) {
      return this.navigationLeaf;
    }

    // 2. Active leaf
    const activeLeaf = this.getActiveMarkdownLeaf();
    if (
      isNavigableLeaf(activeLeaf)
    ) {
      this.navigationLeaf = activeLeaf;
      return activeLeaf;
    }

    // 3. First leaf of target type
    if (targetViewType && NAVIGABLE_VIEW_TYPES.has(targetViewType)) {
      const typedLeaf = this.app.workspace.getLeavesOfType(targetViewType)[0];
      if (typedLeaf) {
        this.navigationLeaf = typedLeaf;
        return typedLeaf;
      }
    }

    // 4. First markdown leaf as fallback
    const markdownLeaf = this.app.workspace.getLeavesOfType("markdown")[0];
    if (markdownLeaf) {
      this.navigationLeaf = markdownLeaf;
      return markdownLeaf;
    }

    // 5. Create new tab
    return this.app.workspace.getLeaf("tab");
  }

  async revealMarkdownInFileExplorer(file, noteLeaf) {
    const explorerLeaf = this.app.workspace.getLeavesOfType("file-explorer")[0];
    const explorerView = explorerLeaf?.view;
    if (!explorerView || typeof explorerView.revealInFolder !== "function") {
      return;
    }
    // Only sync when the File Explorer is already on screen: revealing brings its
    // tab to the front, which would hide this panel when both share a sidebar.
    const el = explorerView.containerEl;
    if (!el || !el.isConnected || el.offsetParent === null) {
      return;
    }

    try {
      await explorerView.revealInFolder(file);
    } catch (error) {
      console.error("Navigation Stack View: failed to sync File Explorer selection", error);
      return;
    }

    // File Explorer activates its own leaf on the next frame after revealing a
    // file. Hand focus back to the note so typing goes to the editor and later
    // file-open events keep being recorded, unless the user moved on meanwhile.
    if (!noteLeaf) return;
    await waitForNextFrames(2);
    if (this.app.workspace.activeLeaf === explorerLeaf) {
      this.app.workspace.setActiveLeaf(noteLeaf, { focus: true });
    }
  }

  // --- Navigation: Back / Forward / Jump ---

  async goBack() {
    if (!this.currentEntry) return;

    while (this.backStack.length > 0) {
      const targetEntry = this.backStack.pop();

      // Validate: for markdown, check file still exists
      if (targetEntry.viewType === "markdown") {
        const filePath = targetEntry.viewState?.state?.file;
        if (filePath && !this.app.vault.getFileByPath(filePath)) {
          continue; // Skip deleted files
        }
      }

      this.forwardStack.push(this.currentEntry);
      await this.restoreEntry(targetEntry);
      return;
    }

    new Notice("Navigation stack has no previous file.");
    this.refreshView();
  }

  async goForward() {
    if (!this.currentEntry) return;

    while (this.forwardStack.length > 0) {
      const targetEntry = this.forwardStack.pop();

      // Validate: for markdown, check file still exists
      if (targetEntry.viewType === "markdown") {
        const filePath = targetEntry.viewState?.state?.file;
        if (filePath && !this.app.vault.getFileByPath(filePath)) {
          continue;
        }
      }

      this.backStack.push(this.currentEntry);
      await this.restoreEntry(targetEntry);
      return;
    }

    new Notice("Navigation stack has no next file.");
    this.refreshView();
  }

  async jumpToBackEntry(actualIndex) {
    if (!this.currentEntry || actualIndex === null || actualIndex < 0 || actualIndex >= this.backStack.length) {
      return;
    }

    const targetEntry = this.backStack[actualIndex];

    // Validate
    if (targetEntry.viewType === "markdown") {
      const filePath = targetEntry.viewState?.state?.file;
      if (filePath && !this.app.vault.getFileByPath(filePath)) {
        this.backStack.splice(actualIndex, 1);
        new Notice("Target file no longer exists.");
        this.refreshView();
        return;
      }
    }

    const newerBackEntries = this.backStack.slice(actualIndex + 1);
    this.backStack = this.backStack.slice(0, actualIndex);
    this.forwardStack = this.forwardStack.concat([this.currentEntry, ...newerBackEntries.slice().reverse()]);

    await this.restoreEntry(targetEntry);
  }

  async jumpToForwardEntry(actualIndex) {
    if (!this.currentEntry || actualIndex === null || actualIndex < 0 || actualIndex >= this.forwardStack.length) {
      return;
    }

    const targetEntry = this.forwardStack[actualIndex];

    // Validate
    if (targetEntry.viewType === "markdown") {
      const filePath = targetEntry.viewState?.state?.file;
      if (filePath && !this.app.vault.getFileByPath(filePath)) {
        this.forwardStack.splice(actualIndex, 1);
        new Notice("Target file no longer exists.");
        this.refreshView();
        return;
      }
    }

    const nearerForwardEntries = this.forwardStack.slice(actualIndex + 1);
    this.forwardStack = this.forwardStack.slice(0, actualIndex);
    this.backStack = this.backStack.concat([this.currentEntry, ...nearerForwardEntries.slice().reverse()]);

    await this.restoreEntry(targetEntry);
  }

  // --- Toggle between the current and the previous note ---

  setCurrentEntry(entry) {
    if (this.currentEntry && entry && this.currentEntry.key !== entry.key) {
      this.previousEntry = this.currentEntry;
    }
    this.currentEntry = entry;
  }

  /**
   * The entry to toggle to. Falls back to the stacks, then to Obsidian's recent
   * files so the command also works right after a restart.
   */
  getToggleTarget() {
    const currentKey = this.currentEntry?.key;
    const isUsable = (entry) =>
      Boolean(entry) &&
      entry.key !== currentKey &&
      (entry.viewType !== "markdown" || Boolean(this.app.vault.getFileByPath(entry.viewState.state.file)));

    const known = [this.previousEntry, this.backStack[this.backStack.length - 1]].find(isUsable);
    if (known) return known;

    for (const path of this.app.workspace.getLastOpenFiles()) {
      if (!path.endsWith(".md")) continue;
      const entry = entryFromMarkdownPath(path, this.app.vault);
      if (isUsable(entry)) return entry;
    }
    return null;
  }

  /** A main-area tab that already shows this note, if any. */
  findOpenLeaf(entry) {
    if (entry.viewType !== "markdown") return null;
    return this.app.workspace
      .getLeavesOfType("markdown")
      .find(
        (leaf) =>
          leaf.getRoot() === this.app.workspace.rootSplit &&
          leaf.getViewState().state?.file === entry.viewState.state.file
      ) ?? null;
  }

  /**
   * Rearranges the stacks for a toggle to `target` and returns the entry to
   * restore. When the target is already in the history (for example after a
   * jump from the sidebar), move along the stacks as a jump would, so that the
   * current note never ends up both current and in Back/Forward, and repeated
   * toggling does not pile A, B, A, B into the history.
   */
  moveStacksToward(target) {
    const findNearest = (stack) => {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].key === target.key) return i;
      }
      return -1;
    };

    const backIndex = findNearest(this.backStack);
    if (backIndex !== -1) {
      const found = this.backStack[backIndex];
      const newerBackEntries = this.backStack.slice(backIndex + 1);
      this.backStack = this.backStack.slice(0, backIndex);
      this.forwardStack = this.forwardStack.concat([this.currentEntry, ...newerBackEntries.reverse()]);
      return found;
    }

    const forwardIndex = findNearest(this.forwardStack);
    if (forwardIndex !== -1) {
      const found = this.forwardStack[forwardIndex];
      const nearerForwardEntries = this.forwardStack.slice(forwardIndex + 1);
      this.forwardStack = this.forwardStack.slice(0, forwardIndex);
      this.backStack = this.backStack.concat([this.currentEntry, ...nearerForwardEntries.reverse()]);
      return found;
    }

    this.backStack.push(this.currentEntry);
    return target;
  }

  async togglePreviousNote() {
    if (this.isRestoringHistory) return;
    this.syncCurrentWithActiveLeaf();
    if (!this.currentEntry) return;

    let target = this.getToggleTarget();
    if (!target) {
      new Notice("No previous note.");
      return;
    }

    target = this.moveStacksToward(target);

    const openLeaf = this.findOpenLeaf(target);
    if (openLeaf) {
      // Just switch tabs: keeps that tab's scroll position and view mode.
      this.setCurrentEntry(target);
      this.navigationLeaf = openLeaf;
      this.app.workspace.setActiveLeaf(openLeaf, { focus: true });
      await this.app.workspace.revealLeaf(openLeaf);
      this.refreshView();
      return;
    }

    // Opening into the current tab: stay in its reading / editing mode.
    const mode = this.getNavigationLeaf(target.viewType)?.view?.getMode?.();
    if (target.viewType === "markdown" && mode) {
      target.viewState.state.mode = mode;
    }
    await this.restoreEntry(target);
  }

  // --- Restore a navigation entry ---

  async restoreEntry(entry) {
    this.isRestoringHistory = true;

    try {
      if (entry.viewType === "markdown") {
        // Validate the target before converting the current content leaf.
        const filePath = entry.viewState?.state?.file;
        if (!filePath) {
          new Notice("Navigation entry has no file path.");
          return;
        }

        const file = this.app.vault.getFileByPath(filePath);
        if (!file) {
          new Notice("Target file no longer exists.");
          return;
        }

        const leaf = this.getNavigationLeaf("markdown");
        // setViewState() rather than openFile(): it explicitly sets the leaf
        // type, so the note is restored even if the leaf shows another view.
        await leaf.setViewState(entry.viewState);
        this.navigationLeaf = leaf;
        this.app.workspace.setActiveLeaf(leaf, { focus: true });
        await this.revealMarkdownInFileExplorer(file, leaf);
      } else {
        // For non-markdown views: use ViewState restoration
        const leaf = this.getNavigationLeaf(entry.viewType);

        try {
          await leaf.setViewState(entry.viewState);
          this.app.workspace.setActiveLeaf(leaf, { focus: true });
          this.navigationLeaf = leaf;
        } catch (error) {
          console.error("Navigation Stack View: failed to restore ViewState", error);
          new Notice(`Failed to restore navigation entry: ${entry.title}`);
          return;
        }
      }

      this.setCurrentEntry(entry);
    } catch (error) {
      console.error("Navigation Stack View: restore failed", error);
      new Notice("Failed to restore navigation target.");
    } finally {
      this.isRestoringHistory = false;
    }

    this.refreshView();
  }

  // --- Stack snapshot for view rendering ---

  getStackSnapshot() {
    return {
      backEntries: this.backStack
        .map((entry, index) => ({ ...entry, actualIndex: index }))
        .filter(Boolean)
        .reverse(),
      currentEntry: this.currentEntry ? { ...this.currentEntry, actualIndex: null } : null,
      forwardEntries: this.forwardStack
        .map((entry, index) => ({ ...entry, actualIndex: index }))
        .filter(Boolean)
        .reverse()
    };
  }

  // --- Clear ---

  /**
   * User-facing Clear entry point (toolbar button, pane menu, command palette).
   * Asks for confirmation first: unlike Obsidian's native history, a cleared
   * stack cannot be partially recovered by reopening a file.
   */
  async requestClearStack() {
    const backCount = this.backStack.length;
    const forwardCount = this.forwardStack.length;
    const totalEntries = backCount + forwardCount + (this.currentEntry ? 1 : 0);

    if (totalEntries === 0) {
      new Notice("Navigation stack is already empty.");
      return;
    }

    const confirmed = await this.confirmDestructive(this.app, {
      title: "Clear navigation stack?",
      detail:
        `This removes ${backCount} back and ${forwardCount} forward entr${forwardCount === 1 ? "y" : "ies"}, ` +
        `plus the current entry (${totalEntries} in total). Cleared history cannot be recovered.`,
      confirmText: "Clear stack",
      items: this.getClearPreviewItems()
    });

    if (!confirmed) return;

    this.clearStack();
  }

  /** Human-readable list of the entries the confirmation dialog will discard. */
  getClearPreviewItems() {
    const snapshot = this.getStackSnapshot();
    const labels = [];
    for (const entry of snapshot.backEntries) {
      labels.push(`← ${entry.subtitle || entry.title}`);
    }
    if (snapshot.currentEntry) {
      labels.push(`● ${snapshot.currentEntry.subtitle || snapshot.currentEntry.title}`);
    }
    for (const entry of snapshot.forwardEntries) {
      labels.push(`→ ${entry.subtitle || entry.title}`);
    }
    return labels;
  }

  /** Raw, unconfirmed clear. Callers that face the user must go through requestClearStack(). */
  clearStack() {
    this.backStack = [];
    this.forwardStack = [];
    this.isRestoringHistory = false;

    // Sync current with active leaf
    this.currentEntry = null;
    this.previousEntry = null;
    this.syncCurrentWithActiveLeaf();
    this.refreshView();
  }

  // --- View activation ---

  async activateView() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_NAVIGATION_STACK)[0];

    if (!leaf) {
      leaf = this.app.workspace.getLeftLeaf(false);
      await leaf.setViewState({
        type: VIEW_TYPE_NAVIGATION_STACK,
        active: true
      });
    }

    await this.app.workspace.revealLeaf(leaf);
    this.syncCurrentWithActiveLeaf();
    this.refreshView();
  }

  refreshView() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_NAVIGATION_STACK);

    for (const leaf of leaves) {
      if (leaf instanceof WorkspaceLeaf && leaf.view instanceof NavigationStackView) {
        leaf.view.render();
      }
    }
  }

  placeRibbonIconNearRecentFiles() {
    const ribbonIconEl = this.ribbonIconEl;
    const container = ribbonIconEl?.parentElement;

    if (!ribbonIconEl || !container) {
      return;
    }

    const siblingActions = Array.from(container.children);
    const recentFilesAction = siblingActions.find((element) => {
      if (element === ribbonIconEl) {
        return false;
      }

      const label = [
        element.getAttribute("aria-label"),
        element.getAttribute("data-tooltip"),
        element.getAttribute("title")
      ]
        .filter(Boolean)
        .join(" ");

      return /recent file/i.test(label);
    });

    if (recentFilesAction && recentFilesAction.nextSibling !== ribbonIconEl) {
      container.insertBefore(ribbonIconEl, recentFilesAction.nextSibling);
    }
  }
}
