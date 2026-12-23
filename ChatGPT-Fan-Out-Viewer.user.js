// ==UserScript==
// @name         ChatGPT Fan-Out Viewer
// @namespace    https://roman-piliuta.pp.ua/
// @version      1.3.0
// @description  Shows web-search queries exposed in ChatGPT's browser stream.
// @author       Roman Piliuta (GendalfW)
// @license      MIT
// @homepageURL  https://github.com/GendalfW/chatgpt-fan-out-viewer
// @supportURL   https://github.com/GendalfW/chatgpt-fan-out-viewer/issues
// @updateURL    https://raw.githubusercontent.com/GendalfW/chatgpt-fan-out-viewer/main/ChatGPT-Fan-Out-Viewer.user.js
// @downloadURL  https://raw.githubusercontent.com/GendalfW/chatgpt-fan-out-viewer/main/ChatGPT-Fan-Out-Viewer.user.js
// @description:uk Показує пошукові запити з відповідей ChatGPT за окремими потоками, з копіюванням та експортом.
// @noframes
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_addStyle
// @grant        GM_setClipboard
// ==/UserScript==

(() => {
  'use strict';

  const version = '1.3.0';
  const page = unsafeWindow;
  const positionKey = 'cgpt-fanout-position';
  const searchKeys = ['search_query', 'search_queries', 'web_search_queries', 'searches', 'web_search', 'search_model_queries', 'system1_search_query', 'system2_search_query', 'system3_search_query'];
  const webTool = /^(?:web(?:\.run|\.search|_search(?:_preview)?)?|browser\.search|search\.web|web_search_call|(?:mcp__codex_apps__)?search_service[._]web_run)$/i;
  const searchField = /\/(search_model_queries|search_queries|web_search_queries|(?:system[123]_)?search_query|searches|web_search)(?:\/queries)?(?:\/(?:-|\d+))?(?:\/(?:query|q|text|query_text))?$/;
  const limit = 1024 * 1024;
  const parse = text => { try { return JSON.parse(text); } catch { return null; } };

  // A parser belongs to one response. Never join fragments from different fetches.
  function makeParser(receive, warn, stats, note) {
    const buffers = new Map(), webCalls = new Set();
    let references = new Set();
    let lastPath = '', lastOp = '', role = '', recipient = '', messageId = '';
    // delta_encoding v1 interleaves messages; a frame's "c" says which one it patches.
    const messages = new Map();
    let current = -1, nextIndex = 0;
    function focus(index) {
      if (index === current) return;
      messages.set(current, {role, recipient, messageId, references});
      current = index;
      ({role, recipient, messageId, references} = messages.get(index) ||
        {role:'', recipient:'', messageId:'', references:new Set()});
    }
    let turn = '', model = '', indexed = false;

    // Any sign of a search, even when its query text is missing.
    function signal() { stats.signals = true; }

    function collect(value, source) {
      if (Array.isArray(value)) return value.forEach(item => collect(item, source));
      if (value && typeof value === 'object') {
        const child = value.queries ?? value.q ?? value.query ?? value.search_query ??
          value.query_text ?? value.search_queries ?? (source !== 'web_search' ? value.text : undefined);
        return collect(child, source);
      }
      if (typeof value === 'string' && value.trim()) receive(turn, model, value.trim(), source);
    }

    function command(line) {
      const match = line.match(/^\s*(fast|slow)\|([^|\r\n]+)(?:\|.*)?$/i);
      if (!match || !match[2].trim()) return;
      collect(match[2], 'web.' + match[1].toLowerCase());
    }

    // At a message boundary, only use closed JSON strings/containers under known
    // search keys. Never invent a suffix for an unfinished query.
    function flush(interrupted = false) {
      for (const {text, source, direct, lines} of buffers.values()) {
        if (lines) {
          // A cut-off final line without a closing delimiter is not a known query.
          if (!interrupted || /^\s*(?:fast|slow)\|[^|]+\|/i.test(text)) command(text);
          continue;
        }
        warn('fragment');
        if (source !== 'tool' && !direct && source !== 'delta') continue;
        const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\]:,]/g;
        let key = '', prev = '', depth = 0, list = -1;
        for (const [token] of text.matchAll(tokens)) {
          if (token === '{' || token === '[') {
            depth++;
            if (token === '[' && (key || (direct && depth === 1))) list = depth;
            key = '';
          } else if (token === '}' || token === ']') {
            if (depth === list) list = -1;
            depth--;
          } else if (token === ':') {
            const name = parse(prev);
            key = searchKeys.includes(name) || (name === 'queries' && source === 'tool') ||
              (['q','query'].includes(name) && (list > 0 || direct || (source === 'tool' && depth === 1))) ? name : '';
          } else if (token.startsWith('"') && ((prev === ':' && key) ||
            (depth === list && (prev === '[' || prev === ',')))) {
            collect(parse(token), 'partial.' + (key || source));
          }
          prev = token;
        }
      }
      buffers.clear();
    }

    function fragment(id, chunk, append, source, direct = false, allowLines = source === 'tool') {
      if (typeof chunk !== 'string') return;
      const text = (append ? buffers.get(id)?.text || '' : '') + chunk;
      if (text.length > limit || (!buffers.has(id) && buffers.size >= 24)) {
        buffers.delete(id);
        warn('limit');
        return;
      }
      if (!/^\s*[\[{]/.test(text)) {
        if (!allowLines || !text.trim() && !buffers.has(id)) return;
        const parts = text.split(/\r?\n/);
        const tail = parts.pop();
        parts.forEach(command);
        if (tail) buffers.set(id, {text:tail, lines:true});
        else buffers.delete(id);
        return;
      }
      const value = parse(text);
      if (!value) { buffers.set(id, {text, source, direct}); return; }
      buffers.delete(id);
      if (direct) collect(value, source);
      else visit(value, source === 'tool');
    }

    // The search activity widget sits under a changing metadata key, so look for its own field names.
    function readWidgets(value) {
      if (!value || typeof value !== 'object') return;
      if (value.type === 'web_search') {
        note(value.label);
        if (Object.hasOwn(value, 'queries')) {
          signal();
          collect(value.queries, 'appData.queries');
        }
      }
      for (const [name, item] of Object.entries(value)) {
        if (name === 'image_search_query') {
          signal();
          collect(item, name);
          continue;
        }
        if (name === 'appData' && item && Object.hasOwn(item, 'queries')) {
          signal();
          collect(item.queries, 'appData.queries');
        }
        readWidgets(item);
      }
    }

    // Inspect only query metadata. Result text, snippets, links and titles are not queries.
    function readResult(item, group = false) {
      if (!item || typeof item !== 'object') return;
      const fields = ['search_query','search_queries','search_model_queries','web_search_queries'];
      if (group) fields.push('query','queries');
      for (const key of fields) {
        if (!Object.hasOwn(item, key)) continue;
        signal();
        collect(item[key], 'search_result_groups.' + key);
      }
    }

    function readGroup(group) {
      signal();
      readResult(group, true);
      for (const items of [group?.entries, group?.results]) {
        if (!Array.isArray(items)) continue;
        for (const item of items) readResult(item);
      }
    }

    function patch(path, op, value) {
      if (op === 'remove' || typeof path !== 'string') return;
      if (path.endsWith('/author/role')) { role = value; recipient = ''; return; }
      if (path.endsWith('/recipient')) { recipient = value; return; }
      if (path === '/message' || path === '') { visit(value); return; }
      if (role === 'user' || role === 'system' || role === 'developer') return;
      if (/\/appData\/items\/(?:-|\d+)\/label$/.test(path)) return note(value);
      if (/\/appData(?:\/items\/(?:-|\d+))?\/queries(?:\/(?:-|\d+))?(?:\/(?:q|query|text))?$/.test(path)) {
        signal();
        return collect(value, 'appData.queries');
      }
      readWidgets({[path.split('/').pop()]: value});
      if (/\/(?:resolved_model_slug|model_slug|model)$/.test(path)) { setModel(value); return; }
      if (path.endsWith('/metadata')) return visit(value);
      if (path.endsWith('/metadata/content_references')) return visit({content_references:value});
      if (path.endsWith('/metadata/search_result_groups')) return visit({search_result_groups:value});
      if (/\/metadata\/search_result_groups\/(?:-|\d+)$/.test(path)) return readGroup(value);
      if (/\/metadata\/search_result_groups\/(?:-|\d+)\/(?:entries|results)(?:\/(?:-|\d+))?$/.test(path)) {
        const items = Array.isArray(value) ? value : [value];
        for (const item of items) readResult(item);
        return;
      }
      const ref = path.match(/\/content_references\/(\d+|-)(.*)$/);
      if (ref) {
        if (!ref[2]) {
          if (value?.type === 'search_model_queries') references.add(ref[1]);
          else references.delete(ref[1]);
          visit(value);
        } else if (ref[2] === '/type' && value === 'search_model_queries') references.add(ref[1]);
        else if (references.has(ref[1]) && /^\/queries(?:\/(?:-|\d+))?$/.test(ref[2])) collect(value, 'search_model_queries');
        else if (ref[2].endsWith('/search_model_queries')) collect(value, 'search_model_queries');
        return;
      }
      const field = path.match(searchField);
      if (field && !/\/(?:parts|content|text)\//.test(path)) {
        signal();
        if (typeof value === 'string' && (/^\s*[\[{]/.test(value) || buffers.has(path))) {
          fragment(path, value, op === 'append', field[1], true);
        } else collect(value, field[1]);
        return;
      }
      if (webTool.test(recipient) && /\/(?:arguments|input|content\/text|content\/parts\/\d+)$/.test(path)) {
        if (typeof value === 'object') visit(value, true);
        else fragment(messageId + path, value, op === 'append', 'tool', false, role !== 'tool');
      } else if (webTool.test(recipient) && path === '/message/content') {
        visit({recipient,content:value});
      } else if (/\/metadata\/(?:content_references|search_result_groups|tool_calls|search_results)(?:\/\d+)?$/.test(path)) {
        visit(value);
      }
    }

    function setModel(value) {
      if (typeof value === 'string' && /^[\w.:-]{1,100}$/.test(value)) {
        model = value;
        receive(turn, model);
      }
    }

    function visit(obj, inWebTool = false) {
      if (!obj || typeof obj !== 'object') return;
      if (Array.isArray(obj)) return obj.forEach(item => visit(item, inWebTool));
      const sender = obj.author?.role ?? obj.role;
      if (sender) {
        // Indexed streams may still append to an earlier message, so keep its buffers.
        if (!indexed && (messageId !== (obj.id || '') || !obj.id)) flush();
        references = new Set();
        lastPath = ''; lastOp = '';
        role = sender;
        recipient = obj.recipient || '';
        messageId = obj.id || '';
      }
      if (['user','system','developer'].includes(sender)) return;
      if (sender) readWidgets(obj);
      const key = obj.turn_id ?? obj.turn ?? obj.metadata?.turn_id;
      if ((typeof key === 'string' || typeof key === 'number') && String(key) !== turn) {
        flush();
        turn = String(key);
        model = '';
        webCalls.clear();
      }
      setModel(obj.metadata?.resolved_model_slug ?? obj.resolved_model_slug ?? obj.metadata?.model_slug ?? obj.model_slug ?? obj.model);

      if (obj.type === 'web_search_call') {
        signal();
        if (obj.action?.type === 'search') collect(obj.action.queries ?? obj.action.query, 'web_search_call');
        return;
      }
      if (obj.type === 'search_model_queries' || obj.type === 'web_search' || obj.content_type === 'search_model_queries') {
        signal();
        collect(obj.queries ?? obj.query, obj.type || obj.content_type);
      }
      const tool = inWebTool || [obj.recipient,obj.name,obj.function?.name,obj.tool,obj.author?.name].some(name => typeof name === 'string' && webTool.test(name));
      for (const field of searchKeys) {
        if (!Object.hasOwn(obj, field)) continue;
        signal();
        const raw = obj[field];
        if (typeof raw === 'string' && /^\s*(?:\{\s*"|\[\s*["{])/.test(raw)) {
          fragment('field:' + field, raw, false, field, true);
        } else collect(raw, field);
      }
      if (obj.content?.content_type === 'search_model_queries') visit(obj.content);
      if (Array.isArray(obj.content_references)) {
        obj.content_references.forEach((ref,i) => {
          if (ref?.type === 'search_model_queries') references.add(String(i));
          visit(ref);
        });
      }
      if (Array.isArray(obj.search_result_groups)) obj.search_result_groups.forEach(readGroup);
      if (tool) {
        if (!inWebTool) signal();
        collect(obj.queries ?? obj.query ?? obj.q, 'tool');
        const args = obj.function?.arguments ?? obj.arguments ?? obj.content?.text ?? obj.input ?? obj.cmd ?? (typeof obj.content === 'string' ? obj.content : undefined);
        const argPath = obj.content?.text === args ? '/message/content/text' : obj.input === args ? '/message/input' : '/message/arguments';
        if (typeof args === 'string') fragment((obj.id || messageId) + argPath, args, false, 'tool', false, sender !== 'tool');
        else if (args) visit(args, true);
        if (Array.isArray(obj.content?.parts)) {
          obj.content.parts.forEach((part, i) => fragment(messageId + '/message/content/parts/' + i, part, false, 'tool', false, sender !== 'tool'));
        }
      }
      if (tool && ['function_call','custom_tool_call'].includes(obj.type) && obj.id) webCalls.add(obj.id);
      if (!tool && !sender && !obj.type && !obj.name && !obj.tool && typeof obj.arguments === 'string') {
        visit(parse(obj.arguments));
      }
      const knownCall = webTool.test(obj.name) || webCalls.has(obj.item_id);
      if (['response.function_call_arguments.delta','response.custom_tool_call_input.delta'].includes(obj.type) && knownCall) {
        fragment(obj.item_id || obj.call_id || 'args', obj.delta, true, 'tool');
      } else if (typeof obj.delta === 'string' && (tool || !obj.type && !sender && !role)) {
        // Only structured arguments in an otherwise untyped delta envelope.
        fragment(obj.call_id || obj.item_id || 'delta', obj.delta, true, tool ? 'tool' : 'delta');
      }
      if (obj.type === 'response.function_call_arguments.done' && knownCall) {
        visit(parse(obj.arguments), true);
      }
      if (obj.type === 'response.custom_tool_call_input.done' && knownCall && typeof obj.input === 'string') {
        buffers.delete(obj.item_id || obj.call_id || 'args');
        obj.input.split(/\r?\n/).forEach(command);
      }
      if ('v' in obj) {
        const seed = (obj.v?.message || obj.v?.author) && !obj.p;
        const hasIndex = Number.isInteger(obj.c);
        if (hasIndex) indexed = true;
        if (hasIndex || seed) focus(hasIndex ? obj.c : nextIndex);
        if (seed) nextIndex = Math.max(nextIndex, current + 1);
        // A frame with only "v" repeats the previous path and op, including "patch".
        if (typeof obj.p === 'string') lastPath = obj.p;
        if (obj.o) lastOp = obj.o;
        if (seed) lastPath = '';
        if (lastOp === 'patch' && Array.isArray(obj.v)) {
          obj.v.forEach(item => item && patch(item.p ?? '', item.o, item.v));
        } else if (lastPath) patch(lastPath, lastOp, obj.v);
        else visit(obj.v);
      }
      if (typeof obj.path === 'string' && 'value' in obj) patch(obj.path, obj.op, obj.value);
      // Do not recursively parse arbitrary JSON inside chat text, citations or snippets.
      for (const field of ['message','metadata','data','item','output','response','event','events','result','payload','tool_calls','tool_call','delta','choices','patches']) {
        if (obj[field] && typeof obj[field] === 'object') visit(obj[field]);
      }
    }

    return {read: value => visit(value), finish: flush};
  }

  // Line framing is independent of network chunk boundaries and tool-argument deltas.
  async function readResponse(response, accept, warn, snapshot, stats) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const json = snapshot || /\bjson\b/i.test(response.headers.get('content-type') || '') &&
      !/ndjson|jsonl|json-seq/i.test(response.headers.get('content-type'));
    const bodyLimit = snapshot ? 16 * limit : limit;
    let buffer = '', data = '', skip = false, dropLine = false;
    function dispatch(raw) {
      const text = raw.trim();
      if (text === '[DONE]') { stats.done = true; return; }
      if (!text) return;
      const item = parse(text);
      if (item) {
        try { accept(item); } catch { warn('event'); }
      } else if (/^[\[{]/.test(text)) warn('json');
    }
    function line(raw) {
      if (skip) { if (!raw) skip = false; return; }
      if (!raw) { dispatch(data); data = ''; return; }
      if (raw.startsWith('data:')) {
        const part = raw.slice(5).trimStart();
        if (data && parse(data)) { dispatch(data); data = ''; }
        data += (data ? '\n' : '') + part;
        if (data.length > limit) { data = ''; skip = true; warn('limit'); }
      } else if (/^\s*[\[{]/.test(raw)) dispatch(raw);
    }
    function drain() {
      if (json) dispatch(buffer);
      else { line(buffer); line(''); }
      buffer = '';
    }
    try {
      while (true) {
        let item;
        try { item = await reader.read(); }
        catch (error) {
          drain();
          const name = error?.name;
          stats.readError = ['AbortError','TypeError','NetworkError'].includes(name) ? name : 'other';
          if (!stats.done) warn('stream');
          return;
        }
        const {value, done} = item;
        let chunk = done ? decoder.decode() : decoder.decode(value, {stream:true});
        if (dropLine) {
          const end = chunk.indexOf('\n');
          if (end < 0) { if (done) break; continue; }
          chunk = chunk.slice(end + 1);
          dropLine = false;
        }
        buffer += chunk;
        if (!json) {
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop();
          lines.forEach(line);
        }
        if (buffer.length > bodyLimit) {
          warn('limit');
          if (json) { reader.cancel().catch(() => {}); return; }
          buffer = data = '';
          dropLine = true;
        }
        if (done) break;
      }
      drain();
    } finally { reader.releaseLock(); }
  }

  const currentChat = () => location.pathname.match(/\/c\/([\w-]+)\/?$/)?.[1] || '';
  const savedPath = /^\/backend-(?:api|anon)\/(?:f\/)?conversations?\/([\w-]+)\/?$/;
  // Current chats arrive as an ordered "messages" list, older ones as a "mapping" tree.
  const findRecord = raw => [raw, raw?.conversation, raw?.data, raw?.data?.conversation]
    .find(item => item?.mapping || Array.isArray(item?.messages));
  // Only the selected branch, stopping before its last user message.
  function lastReply(raw, consume) {
    const snapshot = findRecord(raw);
    if (!snapshot) return;
    const {mapping, current_node} = snapshot;
    if ((snapshot.conversation_id || snapshot.id) && (snapshot.conversation_id || snapshot.id) !== currentChat()) return;
    if (!mapping) {
      const list = snapshot.messages.map(item => item?.message || item);
      const end = current_node ? list.findIndex(item => item?.id === current_node) : list.length - 1;
      const user = list.slice(0, end + 1).findLastIndex(item => item?.author?.role === 'user');
      if (user < 0) return;
      return list.slice(user + 1, end + 1).filter(item => ['assistant','tool'].includes(item?.author?.role)).forEach(consume);
    }
    if (!current_node) return;
    let id = current_node;
    const messages = [], visited = new Set();
    while (id && !visited.has(id) && visited.size < 500) {
      visited.add(id);
      const node = mapping[id];
      if (!node || node.message?.author?.role === 'user') break;
      if (['assistant','tool'].includes(node.message?.author?.role)) messages.push(node.message);
      id = node.parent;
    }
    if (!id || mapping[id]?.message?.author?.role !== 'user') return;
    for (const message of messages.reverse()) consume(message);
  }

  let runs = [], serial = 0, active = null, generation = 0, ui, queued = false, snapshotSeq = 0;
  function newRun(stats, chat) {
    const run = {id: ++serial, chat, model:'', batches:[], seen:new Set(), pending:true, stats};
    runs.push(run);
    if (runs.length > 30) runs.shift();
    active = run;
    redraw();
    return run;
  }
  // snapshot is a check that a saved chat is still the open one.
  // chat is set for a resumed reply: it continues the group its first part opened.
  async function monitor(response, stream, snapshot = null, resumed = '') {
    const epoch = generation;
    const groups = new Map();
    const prior = resumed && runs.findLast(run => run.chat === resumed && run.stats.mode === 'stream');
    let chat = resumed || currentChat();
    const stats = prior ? prior.stats : {mode:snapshot?'snapshot':stream?'stream':'post', events:0, signals:false,
      captions:new Set(), done:false, issues:{}};
    let initial = prior || (stream ? newRun(stats, chat) : null);
    if (prior) { prior.pending = true; active = prior; redraw(); }
    let batch, snapshotModel = '';
    const warn = code => { stats.issues[code] = (stats.issues[code] || 0) + 1; };
    const parser = makeParser((turn, model, query, source) => {
      if (generation !== epoch || (!query && !groups.has(turn) && !initial && !snapshot)) return;
      if (snapshot && model) snapshotModel = model;
      if (snapshot && !query && !groups.has(turn)) return;
      if (turn && !groups.has(turn) && groups.size === 1 && groups.has('')) {
        groups.set(turn, groups.get(''));
        groups.delete('');
      }
      if (!groups.has(turn)) {
        groups.set(turn, initial || newRun(stats, chat));
        initial = null;
      }
      const run = groups.get(turn);
      if (model && run.model !== model) { run.model = model; redraw(); }
      if (!query || run.seen.has(query)) return;
      if (query.length > 2000 || run.seen.size >= 500) { warn('limit'); return; }
      run.seen.add(query);
      if (!batch || batch.run !== run) {
        batch = {run, rows:[]};
        run.batches.push(batch.rows);
      }
      batch.rows.push({query, source});
      redraw();
    }, warn, stats, label => {
      if (generation === epoch && typeof label === 'string' && label.trim() && label.length <= 500 && stats.captions.size < 200) {
        stats.captions.add(label.trim());
        redraw();
      }
    });
    function processEvent(event) {
      stats.events++;
      const id = event?.conversation_id ?? event?.v?.conversation_id;
      if (!snapshot && typeof id === 'string' && id !== chat) {
        chat = id;
        for (const run of [...groups.values(), initial]) if (run) run.chat = id;
      }
      batch = null;
      parser.read(event);
    }
    try {
      await readResponse(response, event => {
        if (epoch !== generation) return;
        if (snapshot) {
          if (snapshot()) lastReply(event, processEvent);
        }
        else processEvent(event);
      }, warn, snapshot, stats);
    } catch { warn('reader'); }
    finally {
      if (generation === epoch) parser.finish(Boolean(stats.issues.stream || stats.issues.reader));
      if (generation === epoch && snapshot) {
        if (snapshot() && !groups.size && stats.events) {
          const previous = active;
          const live = runs.findLast(run => run.chat === chat && run.stats.mode !== 'snapshot');
          initial = newRun(stats, chat);
          initial.model = snapshotModel;
          // A saved copy without queries must not hide a live reply that shows as much or more.
          const shown = previous?.chat === chat && previous.stats.mode !== 'snapshot' ? previous : live;
          if (shown && (shown !== live || shown.pending || shown.seen.size || shown.stats.captions.size >= stats.captions.size)) active = shown;
        }
        // The page reloads the same chat often: keep one copy of identical results.
        for (const fresh of [...groups.values(), initial]) {
          const twin = fresh && runs.find(run => run !== fresh && run.chat === chat && listText(run) === listText(fresh));
          if (!twin) continue;
          runs = runs.filter(run => run !== fresh);
          if (active === fresh) active = twin;
        }
      }
      for (const group of [...groups.values(), initial]) {
        if (group) group.pending = false;
      }
      redraw();
    }
  }

  const nativeFetch = page.fetch;
  page.fetch = function (...args) {
    const promise = Reflect.apply(nativeFetch, this, args);
    promise.then(response => {
      try {
        const input = args[0];
        const url = new URL(response.url || input?.url || input, location.href);
        if (url.origin !== location.origin) return;
        const mime = response.headers.get('content-type') || '';
        const stream = /event-stream|ndjson|jsonl/i.test(mime);
        const method = String(args[1]?.method || input?.method || 'GET').toUpperCase();
        const saved = url.pathname.match(savedPath);
        if (method === 'GET' && !stream && saved && saved[1] === currentChat()) {
          if (url.searchParams.has('before')) return; // an older page never holds the last reply
          if (!response.ok || !response.body || !/json|text\/plain/i.test(mime)) return;
          const seq = ++snapshotSeq;
          monitor(response.clone(), false, () => seq === snapshotSeq && currentChat() === saved[1]).catch(() => {});
          return;
        }
        if (!response.ok || !response.body) return;
        if (!stream && !(method === 'POST' && /json|text\/plain/i.test(mime) &&
          /\/(?:conversation|responses|completion|completions|turns|chat)(?:\/|$)/.test(url.pathname))) return;
        monitor(response.clone(), stream, null, /\/conversation\/resume\/?$/.test(url.pathname) ? currentChat() : '').catch(() => {});
      } catch { /* Observation must never reject or consume the original response. */ }
    }, () => {});
    return promise;
  };

  // A handed-off reply can also continue over the page's WebSocket as SSE text in "encoded_item".
  // Only listens: the page's socket, messages and errors are untouched.
  const topics = new Map();
  function socketFrame(raw) {
    if (typeof raw !== 'string' || !raw.includes('"encoded_item"')) return;
    (function walk(node, topic, chat) {
      if (!node || typeof node !== 'object') return;
      topic = node.topic_id || topic;
      chat = node.conversation_id || chat;
      if (typeof node.encoded_item !== 'string') return Object.values(node).forEach(item => walk(item, topic, chat));
      const key = topic || chat;
      if (!topics.has(key)) {
        const body = new ReadableStream({start(out) { topics.set(key, out); }});
        monitor(new Response(body, {headers:{'content-type':'text/event-stream'}}), true, null, chat || currentChat()).catch(() => {});
      }
      const text = node.encoded_item;
      topics.get(key).enqueue(new TextEncoder().encode(text.endsWith('\n\n') ? text : text + '\n\n'));
      if (/^data: ?\[DONE\]/m.test(text)) { topics.get(key).close(); topics.delete(key); }
    })(parse(raw), '', '');
  }
  if (page.WebSocket) page.WebSocket = new Proxy(page.WebSocket, {construct(target, args, self) {
    const ws = Reflect.construct(target, args, self);
    try {
      if (/(?:^|\.)chatgpt\.com$/.test(new URL(ws.url).hostname)) {
        ws.addEventListener('message', event => { try { socketFrame(event.data); } catch { /* observation only */ } });
      }
    } catch { /* observation only */ }
    return ws;
  }});

  const uk = /^uk/i.test(navigator.language);
  const t = (ua, en) => uk ? ua : en;
  const label = {
    title:t('Fan-out запити','Fan-out queries'), copy:t('Копіювати','Copy'), clear:t('Очистити','Clear'),
    expand:t('Розгорнути','Expand'), collapse:t('Згорнути','Collapse'), run:t('Відповідь','Response'),
    group:t('Група','Batch'), waiting:t('Очікую відповідь із вебпошуком…','Waiting for a web search response…'),
    empty:t('Запитів не розпізнано. Пошук міг відбутися.','No queries detected. A search may still have run.'),
    pending:t('Отримую дані…','Receiving data…'), copied:t('Скопійовано','Copied'),
    partial:t('Частину даних пропущено','Some data was skipped'), all:t('Очистити всі відповіді','Clear all responses'),
    saved:t('З чату','Saved chat'),
    noText:t('ChatGPT не передав точні тексти запитів для цієї відповіді.','ChatGPT did not share the exact query text for this reply.'),
    hint:t('Лише унікальні запити, видимі в браузері.','Only unique queries visible in this browser.')
  };

  GM_addStyle(`
    #cgpt-fanout { position:fixed; z-index:2147483647; right:16px; top:16px; box-sizing:border-box;
      width:min(380px,calc(100vw - 16px)); max-height:min(65vh,620px); display:flex; flex-direction:column;
      color-scheme:light dark; color:#1a2634; background:#fff; border:1px solid #8896a655; border-radius:14px;
      box-shadow:0 7px 30px #0002; font:13px/1.45 system-ui,sans-serif; overflow:hidden; text-align:left; }
    #cgpt-fanout .fo-head, #cgpt-fanout .fo-actions { display:flex; align-items:center; gap:6px; padding:8px 10px; }
    #cgpt-fanout .fo-head { font-weight:650; cursor:grab; touch-action:none; user-select:none; }
    #cgpt-fanout .fo-head:active { cursor:grabbing; }
    #cgpt-fanout .fo-head span { flex:1; white-space:nowrap; }
    #cgpt-fanout b { background:#0e897624; padding:2px 7px; border-radius:20px; font-variant-numeric:tabular-nums; }
    #cgpt-fanout button, #cgpt-fanout select { font:inherit; color:inherit; background:#8091a51c;
      border:0; border-radius:7px; padding:5px 8px; cursor:pointer; }
    #cgpt-fanout select { width:100%; box-sizing:border-box; }
    #cgpt-fanout button:enabled:hover { background:#8091a539; }
    #cgpt-fanout button:disabled { opacity:.5; cursor:default; }
    #cgpt-fanout [data-min] { width:28px; padding:3px; font-size:16px; }
    #cgpt-fanout .fo-body { overflow:auto; overscroll-behavior:contain; padding:0 10px 10px; }
    #cgpt-fanout .fo-actions { padding:8px 0; flex-wrap:wrap; }
    #cgpt-fanout .fo-actions button:first-child:enabled { background:#087465; color:white; }
    #cgpt-fanout small { display:block; font-size:12px; opacity:.8; }
    #cgpt-fanout h4 { font:600 12px/1.5 system-ui; margin:10px 0 3px; opacity:.8; }
    #cgpt-fanout ol { margin:0; padding:0 0 0 25px; list-style:decimal; }
    #cgpt-fanout li { padding:5px 0; border-bottom:1px solid #8496a52b; overflow-wrap:anywhere; }
    #cgpt-fanout.minimized { width:max-content; max-width:100vw; }
    #cgpt-fanout.minimized .fo-body { display:none; }
    @media (prefers-color-scheme: dark) { #cgpt-fanout { color:#eee; background:#202429; } }
  `);

  function place() {
    const {panel} = ui;
    const box = panel.getBoundingClientRect();
    if (!ui.pos) return;
    const x = Math.max(0, Math.min(ui.pos.left, innerWidth - box.width));
    const y = Math.max(0, Math.min(ui.pos.top, innerHeight - box.height));
    Object.assign(panel.style, {left:x+'px', top:y+'px', right:'auto'});
  }

  function movable(header) {
    try {
      const pos = JSON.parse(localStorage.getItem(positionKey));
      if (Number.isFinite(pos?.left) && Number.isFinite(pos?.top)) ui.pos = pos;
    } catch { /* storage may be restricted */ }
    let drag;
    header.onpointerdown = event => {
      if (event.button !== 0 || drag || event.target.closest('button')) return;
      const box = ui.panel.getBoundingClientRect();
      header.setPointerCapture(event.pointerId);
      drag = {id:event.pointerId, x:event.clientX-box.left, y:event.clientY-box.top};
    };
    header.onpointermove = event => {
      if (!drag || drag.id !== event.pointerId) return;
      ui.pos = {left:event.clientX-drag.x, top:event.clientY-drag.y};
      place();
    };
    header.onlostpointercapture = event => {
      if (!drag || drag.id !== event.pointerId) return;
      drag = null;
      const {left, top} = ui.panel.getBoundingClientRect();
      ui.pos = {left, top};
      try { localStorage.setItem(positionKey, JSON.stringify(ui.pos)); } catch { /* session only */ }
    };
    window.addEventListener('resize', place);
    new ResizeObserver(place).observe(ui.panel);
    place();
  }

  // Without exact queries, fall back to ChatGPT's own step captions, marked by their source.
  function rows(run) {
    if (!run.seen.size) return [...run.stats.captions].map(query => ({response:run.id, model:run.model, batch:1, query, source:'search_caption'}));
    return run.batches.flatMap((group, i) => group.map(item => ({
      response:run.id, model:run.model, batch:i+1, ...item
    })));
  }
  const listText = run => rows(run).map(row => row.query).join('\n');
  // "~" marks captions, which are not exact queries.
  const total = run => run.seen.size || (run.stats.captions.size ? '~' + run.stats.captions.size : 0);

  function exportData(format) {
    const data = active ? rows(active) : [];
    if (!data.length) return;
    const cell = value => {
      const text = String(value);
      const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text) ? "'" + text : text;
      return '"' + safe.replace(/"/g,'""') + '"';
    };
    const csv = format === 'csv';
    const body = csv ? '\uFEFFresponse,model,batch,query,source\r\n' +
      data.map(row => Object.values(row).map(cell).join(',')).join('\r\n') : JSON.stringify(data, null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], {type:csv?'text/csv;charset=utf-8':'application/json'}));
    a.download = 'fanout-' + active.id + '.' + format;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function redraw() {
    if (!ui || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const {count, picker, copy, clear, csv, json, status, list} = ui;
      count.textContent = active ? total(active) : 0;
      picker.replaceChildren(...runs.slice().reverse().map(run => {
        const prefix = run.stats.mode === 'snapshot' ? label.saved : label.run;
        const option = el('option', prefix + ' #' + run.id + (run.model ? ' · '+run.model : '') + ' (' + total(run) + ')');
        option.value = String(run.id);
        return option;
      }));
      picker.hidden = !active;
      if (active) picker.value = String(active.id);
      copy.disabled = csv.disabled = json.disabled = !active || !total(active);
      clear.disabled = !active;
      const stats = active?.stats;
      const state = !active ? label.waiting : active.pending ? label.pending : active.seen.size ? label.hint :
        stats.signals ? label.noText : label.empty;
      const aborted = stats?.readError === 'AbortError' && !stats.done && !active.pending;
      status.textContent = (aborted ? t('Сторінка перервала потік до кінця відповіді. Не перемикай вкладку, поки ChatGPT відповідає. ','The page stopped the stream early. Keep this tab in front while ChatGPT answers. ') :
        Object.keys(stats?.issues || {}).length ? label.partial + '. ' : '') + state;
      list.replaceChildren();
      active?.batches.forEach((batch, i) => {
        const ol = el('ol');
        for (const {query, source} of batch) {
          const li = el('li', query);
          li.title = source;
          if (source === 'image_search_query') li.append(el('small', t('пошук зображень','image search')));
          ol.append(li);
        }
        list.append(el('h4',label.group + ' ' + (i+1) + ' · ' + batch.length), ol);
      });
      const captions = active && !active.seen.size ? [...active.stats.captions] : [];
      if (captions.length) {
        const ol = el('ol');
        ol.append(...captions.map(text => el('li', text)));
        list.append(el('h4', t('Підписи пошуку від ChatGPT (не точні запити)','ChatGPT search captions (not exact queries)') + ' · ' + captions.length), ol);
      }
      place();
    });
  }

  function mount() {
    if (document.getElementById('cgpt-fanout')) return;
    const panel = el('aside');
    panel.id = 'cgpt-fanout';
    panel.setAttribute('aria-label', label.title);
    const head = el('div'), body = el('div'), actions = el('div'), name = el('span',label.title+' ');
    head.className = 'fo-head';
    body.className = 'fo-body';
    actions.className = 'fo-actions';
    const count = el('b',0), picker = el('select'), status = el('small'), list = el('div');
    const copy = el('button', label.copy), clear = el('button', label.clear);
    const csv = el('button','CSV'), json = el('button','JSON'), toggle = el('button','−');
    for (const btn of [copy,clear,csv,json,toggle]) btn.type = 'button';
    name.title = 'ChatGPT Fan-Out Viewer ' + version;
    ui = {panel,count,picker,status,list,copy,clear,csv,json};
    toggle.setAttribute('data-min','');
    toggle.setAttribute('aria-expanded','true');
    toggle.title = label.collapse;
    picker.setAttribute('aria-label',label.run);
    status.setAttribute('role','status');
    clear.title = label.all;
    name.append(count);
    head.append(name, toggle);
    actions.append(copy, clear, csv, json);
    body.append(picker, actions, status, list);
    panel.append(head, body);
    picker.onchange = () => {
      active = runs.find(run => run.id === Number(picker.value)) || runs.at(-1);
      body.scrollTop = 0;
      redraw();
    };
    copy.onclick = () => {
      if (!active || !total(active)) return;
      GM_setClipboard(listText(active));
      copy.textContent = label.copied;
      setTimeout(() => { copy.textContent = label.copy; }, 1200);
    };
    clear.onclick = () => {
      generation++;
      runs = [];
      active = null;
      redraw();
    };
    csv.onclick = () => exportData('csv');
    json.onclick = () => exportData('json');
    toggle.onclick = () => {
      const small = panel.classList.toggle('minimized');
      toggle.textContent = small ? '+' : '−';
      toggle.title = small ? label.expand : label.collapse;
      toggle.setAttribute('aria-expanded',String(!small));
      place();
    };
    document.body.append(panel);
    movable(head);
    redraw();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',mount,{once:true});
  else mount();
})();
