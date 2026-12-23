# Privacy and permissions

Version 1.3.0 · Independent userscript by Roman Piliuta.

## What the script reads

On the two matched ChatGPT origins, in the top frame, it observes copies of same-origin fetch responses. These include SSE/NDJSON/JSONL streams and selected JSON or plain-text POST responses on conversation, chat, turn, completion and response paths. It also listens to messages on the page's own chatgpt.com WebSockets and reads only streamed reply items. Responses can include personal conversation data. The script does not read request bodies. It examines structured fields and buffers pieces of split messages temporarily; it does not save raw responses to disk.

The tab keeps up to 30 response groups in memory, including detected strings, search captions, source labels, model labels when available and local sequence numbers. A stream parser may temporarily hold turn identifiers. Changing chats inside the same page does not automatically erase earlier entries. The panel is part of the page DOM, so text on screen can be visible to the page and other scripts. Collapsing the panel is not deletion.

## Storage, exports and deletion

When the page loads a conversation, the viewer can inspect a copy. The script sends no requests of its own. The response may contain the complete conversation; only assistant and tool messages after the latest user message in the selected branch are checked for queries.

- Dragging saves only the panel coordinates in the site's `localStorage` under `cgpt-fanout-position`.
- Copy writes the selected response's strings to the system clipboard. CSV and JSON create local downloads only when clicked. Files contain response number, model label, batch number, query and source field. Query text may include personal information.
- Clear drops the visible history and ignores later events from already monitored streams. Closing or refreshing the tab also clears in-memory history. These actions do not erase downloaded files, clipboard history, the saved panel position or data stored by other services.
- To remove the coordinates, remove that one key from the site's local storage. To stop observation, disable the script in Tampermonkey and reload open ChatGPT tabs.

## Network and updates

The script adds no query-upload endpoint, analytics or runtime library download. It passes the page's existing fetch calls through; normal ChatGPT traffic continues.

Tampermonkey may independently contact the configured GitHub raw URLs to check and download updates according to its settings. GitHub receives ordinary request information for those downloads, not the detected query list. Automatic updates can change future behavior; inspect the source and manage updates in Tampermonkey as appropriate.

## Requested permissions

| Item | Use |
| --- | --- |
| `@match https://chatgpt.com/*` | Run on ChatGPT pages. |
| `@match https://chat.openai.com/*` | Legacy ChatGPT address. |
| `unsafeWindow` | Access and wrap the page's `fetch` and `WebSocket`. |
| `GM_addStyle` | Style the floating panel. |
| `GM_setClipboard` | Write the selected list on Copy. |
| `@noframes` | Avoid running inside embedded frames. |
| `@run-at document-start` | Try to install the wrapper before page requests. |

No API key, cookies export, credential collection, remote query storage or telemetry is implemented. This describes the bundled script, not the privacy policies of ChatGPT, GitHub, the browser or Tampermonkey.

## Safe bug reports

Use a synthetic prompt and redact personal information. Do not upload full HAR captures, authorization headers, cookies, session tokens or conversation exports to public issues.
