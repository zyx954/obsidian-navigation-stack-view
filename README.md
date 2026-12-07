# Navigation History

*Formerly named Navigation Stack View. The plugin id `navigation-stack-view` is unchanged.*

See your back/forward history as a list in the sidebar, and jump straight to any note in it.

![Demo](assets/demo.gif)

![Screenshot](assets/screenshot.png)

- **Visible history**: a sidebar panel shows the notes you can go back to, the current note and the notes you can go forward to.
- **Jump anywhere**: click any entry to go there in one step; the entries in between move to the other side of the stack, as with repeated Back or Forward.
- **Toggle previous note**: switch between the current note and the one before it. Repeated toggling does not pile up history, and if the other note is already open in a tab, that tab is focused with its scroll position and view mode.
- **Keeps up with your vault**: renamed notes are updated in place, deleted notes are dropped.
- Desktop and mobile.

The stack tracks Markdown notes. Other views (PDF, images, canvas, graph) are not recorded.

## Usage

Open the panel from the ribbon icon (history) or the command **Open navigation stack**. The panel has Back, Forward and Clear buttons; the pane menu also offers Refresh and Clear.

Commands:

- **Open navigation stack**
- **Go back in navigation stack**
- **Go forward in navigation stack**
- **Toggle previous note**
- **Clear navigation stack** (asks for confirmation)

No hotkeys are set by default; assign them in **Settings → Hotkeys**.

## Settings

**Override core back/forward** (off by default)

When on, Obsidian's own **Navigate back** and **Navigate forward** commands, and the hotkeys bound to them, go through this plugin's stack instead of the built-in history, so the panel and Back/Forward always agree.

How the override stays safe:

- **Fallback to native history**: the stack only handles a command when the most recent tab shows a Markdown note and the stack has an entry to move to. In every other case (a PDF, canvas or graph tab, or an empty stack) the command runs Obsidian's original handler.
- **Fully reversible**: turning the setting off, disabling the plugin or uninstalling it restores Obsidian's original commands immediately, without a restart.
- **No hotkey changes**: only the behaviour of the two commands is changed; your hotkey bindings stay as they are.

If you prefer not to change core commands, leave the setting off and bind hotkeys to **Go back in navigation stack** and **Go forward in navigation stack** instead.

## Compatibility

The override replaces the handlers of Obsidian's built-in `app:go-back` and `app:go-forward` commands at runtime, which is not part of the public plugin API. If a future Obsidian version renames those commands, the override is skipped and Obsidian's native Back/Forward keep working.

## Data and privacy

The stack lives in memory only and is cleared when Obsidian restarts. The single setting is saved in the plugin's own `data.json` inside your vault's `.obsidian/plugins/navigation-stack-view/`. The plugin makes no network requests.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for "Navigation History".

Manual: download `main.js`, `manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/navigation-stack-view/`, then enable the plugin.

## License

[MIT](LICENSE)
