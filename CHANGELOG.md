# Changelog

## 0.1.0 (not released)

- XBPM in the side bar of VS Code, with the windows of XBPM Desktop in the colours of the VS Code theme.
- Sign in with the browser (OAuth client `xbpm-vscode`), the refresh token in the VS Code secret storage and shared
  safely by several windows.
- Processes with their forms, a run with the typed text and its result.
- Setting "Open in": side bar, beside, first, second or third column.
- Text from the editor for every text field: the selection, the method or the class under the cursor, the whole file,
  names, the path and the list of open tabs. Files, tabs and long texts as attachments.
- Commands in the menus of the editor, the explorer and the tabs, in the command palette, and `Ctrl+K X`
  (`Cmd+K X`) for the selection or the method under the cursor.
- A summary of what goes to XBPM before the start. A text over the limit is never cut, files with keys and passwords
  ask first, and attachments stay on the computer until the start.
- The result in an editor tab, compared with the selection, or in its place when the document has not changed. Steps
  of a run and its files.
- Tasks (with "I'll take it"), the history, chats with agents, remotes of the Pilot add-on and the knowledge behind a
  result. Text and files from the editor go to a chat too.
- New tasks are announced once, however many windows are open, by the window used last. The status bar button counts
  the tasks and shows a run in progress, also with the panel closed.
- A run left open in the history by a closed window gets its ending from XBPM.
- Colours for the high contrast themes and a layout for a narrow panel.
- Pinned actions: a process, what to take from the editor and the file types. They show in the light bulb, in the
  command palette and, when turned on, above classes and methods. An action opens the filled in form, the start is
  always a click. Actions are kept in the folder of the extension, never read from a repository.
