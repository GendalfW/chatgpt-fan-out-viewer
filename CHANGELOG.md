# Changelog

## 1.3.0 — 2026-12-23

- Copy and export ChatGPT's search captions when a reply has no exact queries. The counter marks them with `~`, exports with `search_caption`.
- Remove the Diagnostics, Structure, Check chat and Open JSON buttons with their code. The script sends no requests of its own.
- Keep one entry when the page reloads the same chat. A fuller saved copy completes an interrupted reply.

## 1.2.8 — 2026-12-23

- Read `queries` inside the search widget's `items`, where ChatGPT actually puts them.
- When ChatGPT sends query fields empty, say so with a count and list its own search captions separately. Captions are not counted, copied or exported as queries.
- The Structure report always includes the latest live stream of the open chat.

## 1.2.7 — 2026-12-23

- Read `queries` in ChatGPT's search activity widget (`appData`) while a reply streams. Saved chats keep this field empty.
- Read `image_search_query` and mark those entries as image searches.

## 1.2.6 — 2026-12-23

- An empty saved copy no longer hides live queries after a visit to another chat or a click on Check chat.
- Say when the page itself stopped the stream before the reply ended.
- Add a separate Structure report: field names, value kinds and protocol labels for this chat, the page's socket and `/backend-` paths. No text, queries, URLs or IDs.

## 1.2.5 — 2026-12-23

- Check chat now selects a local capture for the open conversation. No additional GET or guessed conversation URL.
- Keep a live response selected when the page loads a saved copy with no queries. Report the snapshot source and last same-chat stream counters separately.
- Inspect explicit query fields in result groups and their entries/results. Count result items separately from queries. Never infer queries from titles or URLs.

## 1.2.4 — 2026-12-23

- Read saved chats from the current `/backend-api/conversations/{id}` endpoint and its `messages` list. Older `mapping` trees still work.
- Follow delta frames that repeat the previous patch path, and frames for interleaved messages.
- Keep a reply that ChatGPT hands off to `conversation/resume` in one response group. Listen for the same stream on the page's WebSocket (synthetic test only).
- A saved chat without query text no longer replaces queries captured live.

## 1.2.3 — 2026-12-23

- Enable diagnostics even before a response has been captured; distinguish missing snapshots, unsupported structures, empty fields and read failures.
- Support wrapped conversation data and trailing slashes. Add an explicit, same-origin check for the current chat and a local JSON file fallback.
- Keep last-turn isolation. Never use page links or prompt text as substitute queries.

## 1.2.2 — 2026-12-23

- Read fast/slow commands in web tool inputs (including split lines), system1_search_query and additional structured query values.
- Drain complete buffered records on read failure. Do not treat a read failure after the DONE marker as a missing record.
- Report field names from a fixed list, empty and unknown value counts, command counts and stream termination separately.

## 1.2.1 — 2026-12-23

- Handle indexed search references, nested metadata, extra search tools and split arguments. Recover complete search values from unfinished web calls.
- Inspect only the active last turn when ChatGPT loads a conversation snapshot. No additional requests.
- Add a local diagnostic summary with counters and fixed issue codes, without conversation text.

## 1.2.0 — 2026-12-23

- Read `search_model_queries.queries`, `web_search_call` search actions, structured web arguments and selected streamed patches/deltas.
- Skip ordinary message text, user/system/developer messages and unrelated JSON responses. Retain distinct queries per response rather than per tab.
- Select recent responses, review batches in arrival order, and inspect a model label when the response provides one.
- Copy or export the selected response as CSV or JSON. Add Ukrainian and English labels, status messages and a clear-all action that also ignores stale streams.
- Preserve the install identity, update URLs, drag position key and compact panel. No new grants.
- Check the Tampermonkey update and download URLs, script identity and release version in the smoke test.
- Test with synthetic fetch responses, not a live model certification.

## 1.1.1 — GitHub distribution package

- Added author, MIT license, homepage, support and GitHub update/download metadata.
- Added English/Ukrainian documentation, privacy notes, publishing guide and dependency-free synthetic checks.
- Runtime detection and panel behavior are unchanged from 1.1.0.
- GitHub URLs assume `GendalfW/chatgpt-fan-out-viewer`, branch `main`; publish there or adjust them before distribution.

## 1.1.0

- Hid Copy and Clear while collapsed.
- Moved the default panel position to the top-right.
- Added dragging by the header and local persistence of the last dragged position.
- Added viewport bounds on placement and resize.

## 1.0.0

- Initial floating panel, heuristic query extraction from fetch responses, deduplication, copying and clearing.

No historical release dates or live cross-browser validation are asserted here.
