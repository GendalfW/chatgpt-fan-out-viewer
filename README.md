# ChatGPT Fan-Out Viewer

[Українською](README.uk.md) · [Install with Tampermonkey](https://raw.githubusercontent.com/GendalfW/chatgpt-fan-out-viewer/main/ChatGPT-Fan-Out-Viewer.user.js) · [Privacy](PRIVACY.md) · [Changes](CHANGELOG.md)

**v1.3.0** · A movable panel for inspecting search queries and search captions exposed in ChatGPT web responses. Compare two prompts, see which terms appeared together, and copy or download the results. No API key, build step or server.

## Supported models and search data

Compatibility in v1.3.0, based on the maintainer's December 2026 testing: **GPT-6.3 Astra exposes search directions (captions), while the older models tested expose exact fan-out queries.**

| ChatGPT model | What the viewer shows | Counter / export |
| --- | --- | --- |
| GPT-6.3 Astra (`gpt-6.3-astra-wm`) | Search directions: ChatGPT's descriptions of individual search steps. Exact query strings were not observed. | `~N` / `source=search_caption` |
| GPT-6.2 (`gpt-6-2`) | Exact fan-out queries | `N` / query source |
| GPT-6.2 Sol | Exact fan-out queries | `N` / query source |
| GPT-6.2 Astra | Exact fan-out queries | `N` / query source |
| GPT-6.1 Sol | Exact fan-out queries | `N` / query source |
| GPT-6.1 Astra | Exact fan-out queries | `N` / query source |
| GPT-5.6 | Exact fan-out queries | `N` / query source |
| GPT-5.5 | Exact fan-out queries | `N` / query source |
| GPT-5.4 | Exact fan-out queries | `N` / query source |
| GPT-5.3 | Exact fan-out queries | `N` / query source |
| Other older models tested | Exact fan-out queries | `N` / query source |

The older-model rows reflect the maintainer's reported result for older models as a group; they are not a separate certification of every variant. The viewer has no model whitelist and uses the same detection logic for new and older models. The counter can still be zero, or show captions instead, if a particular response does not expose exact queries.

### What is displayed for any model

| Data received by the browser | Panel and export |
| --- | --- |
| Exact web-search strings (e.g. `search_model_queries.queries`, `appData.items[].queries`, `fast\|…` / `slow\|…` commands) | Unique query strings, a numeric counter, copy and CSV/JSON with the source field. |
| Image-search strings (`image_search_query`) | Query text marked “image search”; exported with `source=image_search_query`. |
| Search captions (`type: web_search` with a `label`), without exact queries | Unique descriptions of ChatGPT's search steps, counter `~N`, copy and CSV/JSON with `source=search_caption`. They are not exact fan-out queries. |
| Neither query strings nor captions | Counter `0`; search may still have taken place. |

If exact queries and captions are both available for the selected response, v1.3.0 displays and exports the queries. The model label is taken from response metadata when available. The script cannot recover queries that ChatGPT keeps server-side, and its output does not establish the total number of search requests. Search data can differ between Chat and Work modes, sessions and individual responses.

## Install or upgrade

1. Install [Tampermonkey](https://www.tampermonkey.net/) and allow it to run on [chatgpt.com](https://chatgpt.com/).
2. Open the **Install with Tampermonkey** link above and confirm. If you see plain code, replace the entire template in a new script with that code. If upgrading a manual copy, edit the existing entry instead of enabling two copies.
3. Reload ChatGPT, start a new conversation and request a web search. For an upgrade, check the version in the Tampermonkey dashboard.

## Automatic updates from GitHub

Tampermonkey checks the [script on main](https://raw.githubusercontent.com/GendalfW/chatgpt-fan-out-viewer/main/ChatGPT-Fan-Out-Viewer.user.js) on its own schedule. Enable update checks in Tampermonkey and for this script. Existing v1.1.1 installs from this repository already have the required URLs.

To check now, run the update check from the Tampermonkey menu. Confirm if prompted, verify the version in the dashboard and reload open ChatGPT tabs. If your local copy lacks the update URLs, install once from the link above.

## Compare two responses

Try “Find official opening hours for three Amsterdam museums.” Then ask “Which of those museums open late on Fridays?” Select each response in the drop-down and compare the terms. The wording, number of results and availability of query fields can vary.

| Control | What it does |
| --- | --- |
| Title and number | Drag to move. Counts unique queries, or captions with `~` if no exact queries were found. |
| − / + | Collapse or expand. The counter stays visible. |
| Response selector | Switch between the latest 30 groups in this tab. A new stream selects its own group. |
| Copy | Copy one query per line. Without exact queries, copies ChatGPT's search captions. |
| CSV / JSON | Download the selected response. Hover a query to see its source field. |
| Clear | Clear all groups, including the visible results of unfinished streams. |

The UI follows the browser language: Ukrainian for `uk`, English otherwise. The top-right panel remembers its last dragged position. Group history survives in-page navigation until you clear or reload.

## Reading the result

- **Response** is a local sequence number. Separate fetch responses start separate groups; explicit turn IDs can split a stream further. Retries may create extra groups. A group is not proof of a one-to-one mapping to a prompt.
- **Batch** is an incoming parsed event with at least one new query in that response. It is not a verified search-engine request. Repeated strings are counted only once per response, after trimming, with case preserved.
- **Model** comes from response metadata when present. Missing values stay blank. The parser does not whitelist models or infer them from prompt text.
- **No queries detected** means the stream had no supported matches. **Some data was skipped** indicates a parsing, limit or stream problem. Without a matching stream the panel can remain idle. None of these states proves search did not run.

### Export format

Each JSON object or CSV row contains `response`, `model`, `batch`, `query`, `source`. CSV uses UTF-8 with BOM, quotes fields and prefixes formula-like cells with an apostrophe. Use JSON for unmodified trimmed strings. Exports do not include original prompts, full messages or account IDs.

## Detection and limits

The script reads copies of same-origin fetch streams and selected POST responses. It supports search metadata (`message.metadata.search_model_queries.queries`), `web_search_call.action.queries` when the action is `search`, common search fields, selected JSON patches, and some split web-tool arguments. SSE framing, UTF-8 chunk boundaries and argument fragments are handled separately. A supported API-shaped example does not imply that ChatGPT web uses that schema.

The script skips ordinary chat text and reads only streamed replies on the page's chatgpt.com WebSockets. It does not instrument XHR, workers or server-only operations. Some generic event envelopes can still cause false matches. Format changes, early requests and truncated fields can cause omissions. Limits: 500 unique entries per group, 2,000 UTF-16 units per string, 24 unfinished argument buffers per response, roughly one million units per buffered event, argument or plain JSON body. This is a diagnostic sample, not a complete search log.

## Troubleshooting and checks

The script also reads compact fast/slow web commands and system1_search_query. It checks the last buffered record if the stream breaks.

Saved ChatGPT chats often omit query text, and follow-up search batches may never be sent to the browser. Keep the script running **before** you send the prompt.

A `~` before the count means that ChatGPT sent no exact query text, only its own **search captions**: short descriptions of each step, such as “Checking reviews on Trustpilot”. They show what was being searched, but they are not the strings sent to the search engine. Exports mark them with `search_caption` in the `source` field. See the model compatibility table above.

When the page reloads a chat, the viewer reads the last reply on the selected branch as **Saved chat**. It keeps the live reply selected unless the saved copy has more captions. Keep the tab in front while ChatGPT answers: switching away can make the page drop the stream.

If the panel is missing, check site access and reload. If it stays empty, try a fresh web search and disable other fetch wrappers. For a bug report, share versions and a non-sensitive reproduction, not a full network capture or private conversation. [Report an issue](https://github.com/GendalfW/chatgpt-fan-out-viewer/issues).

Run with Node.js 20+ from the repository root:

```sh
node --check ChatGPT-Fan-Out-Viewer.user.js
node tests/smoke.test.cjs
```

Tests use simulated fetch responses and controls. Verify installation, streamed queries, controls and position manually with your browser and Tampermonkey. No live model or browser compatibility guarantee.

[MIT](LICENSE) © 2026 Roman Piliuta. Independent project, not affiliated with OpenAI or Tampermonkey.
