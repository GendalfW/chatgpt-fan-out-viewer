// Run with Node.js 20+ from the repository root: node tests/smoke.test.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const js = fs.readFileSync(path.join(__dirname, '..', 'ChatGPT-Fan-Out-Viewer.user.js'), 'utf8');

// Preserve the update path for existing installs, including those on 1.1.1.
const headerBlock = js.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)\r?\n\/\/ ==\/UserScript==/);
assert.ok(headerBlock, 'Missing userscript metadata block');
const fields = [...headerBlock[1].matchAll(/^\/\/[ \t]+@(\S+)[ \t]+(.+)$/gm)];
function scriptTag(key) {
  const values = fields.filter(([, name]) => name === key);
  assert.equal(values.length, 1, 'Expected exactly one @' + key);
  return values[0][2].trim();
}
const rawScript = 'https://raw.githubusercontent.com/GendalfW/chatgpt-fan-out-viewer/main/ChatGPT-Fan-Out-Viewer.user.js';
assert.equal(scriptTag('name'), 'ChatGPT Fan-Out Viewer');
assert.equal(scriptTag('namespace'), 'https://roman-piliuta.pp.ua/');
assert.equal(scriptTag('updateURL'), rawScript);
assert.equal(scriptTag('downloadURL'), rawScript);
const changelog = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
const release = changelog.match(/^## (\d+\.\d+\.\d+)\b/m);
assert.ok(release, 'Missing release version in CHANGELOG.md');
assert.equal(scriptTag('version'), release[1], 'Update @version and CHANGELOG.md together');

const base = 'https://chatgpt.com/backend-api/f/conversation';
const sleep = () => new Promise(resolve => setImmediate(resolve));
const storage = new Map();
let clipboard, download, response, panel, css, header;
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.style = {};
    this.classList = {toggle: name => (this.className = this.className ? '' : name)};
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this[key] = value; }
  click() { if (this.tag === 'a') download = this.download; else if (!this.disabled) this.onclick(); }
  getBoundingClientRect() {
    return {left:parseFloat(this.style.left ?? 16), top:parseFloat(this.style.top ?? 16), width:340,height:180};
  }
  setPointerCapture() {}
}
class FakeSocket extends EventTarget { constructor(url){super();this.url=url;} }
function boot(lang = 'uk') {
  const ctx = {
    requests:[], Response, AbortController, clearTimeout,
    unsafeWindow:{fetch:(...args) => {ctx.requests.push(args);return Promise.resolve(response);},WebSocket:FakeSocket}, navigator:{language:lang},
    location:new URL(base), document:{readyState:'complete',getElementById:()=>null,
      body:{append:el=>{ panel = el; }}, createElement:tag => new Element(tag)},
    Blob, URL:class extends URL { static createObjectURL(b){ctx.blob = b;return 'blob:test';} },
    localStorage:{getItem:k => storage.get(k), setItem:(k,v)=>storage.set(k,v)},
    GM_addStyle:text=>{css=text;}, GM_setClipboard:text=>{clipboard=text;},
    ResizeObserver:class {observe(){}}, window:{addEventListener(){}}, innerWidth:800,innerHeight:600,
    requestAnimationFrame:fn=>fn(), setTimeout:()=>{}, TextDecoder, TextEncoder, ReadableStream
  };
  vm.runInNewContext(js,ctx);
  const [head,body] = panel.children;
  header = head;
  const [name,toggle] = head.children;
  const [picker,actions,status,list] = body.children;
  const [copy,clear,csv,json] = actions.children;
  assert.equal(actions.children.length,4);
  return {ctx,picker,toggle,copy,clear,csv,json,list,status,count:name.children[0]};
}
const sse = (...events) => events.map(x=>'data: '+JSON.stringify(x)+'\r\n\r\n').join('')+'data: [DONE]';
const metadata = queries => ({message:{author:{role:'assistant'},metadata:{
  resolved_model_slug:'example-model',search_model_queries:{type:'search_model_queries',queries}
}}});

async function send(ui, text, type='text/event-stream', url=base, method='POST') {
  const bytes = new TextEncoder().encode(text);
  let pos = 0;
  response = new Response(new ReadableStream({pull(c){
    if (pos < bytes.length) c.enqueue(bytes.slice(pos,++pos));
    else c.close();
  }}),{headers:{'content-type':type}});
  const original = await ui.ctx.unsafeWindow.fetch(url,{method});
  assert.equal(original,response);
  assert.equal(await original.text(),text);
  await sleep();
  assert.doesNotMatch(ui.status.textContent,/Отримую дані/);
}
async function test(){
  const ui = boot();
  await send(ui,sse(metadata(['Київ','Paris','London']), metadata(['Paris','Kyiv'])));
  assert.equal(ui.count.textContent,4);
  assert.match(ui.picker.children[0].textContent,/example-model/);
  assert.equal(ui.list.children.length,4);
  ui.copy.click();
  assert.equal(clipboard,'Київ\nParis\nLondon\nKyiv');
  await send(ui,sse({type:'web_search_call',action:{type:'search',queries:['Paris','Rome']}},
    {type:'web_search_call',action:{type:'open_page',queries:['ignore']}}));
  assert.equal(ui.picker.children.length,2);
  ui.copy.click();
  assert.equal(clipboard,'Paris\nRome');
  ui.picker.value='1';
  ui.picker.onchange();
  assert.equal(ui.count.textContent,4);
  ui.json.click();
  assert.match(download,/^fanout-1.json$/);
  const data = JSON.parse(await ui.ctx.blob.text());
  assert.deepEqual(data.map(row=>row.batch),[1,1,1,2]);
  assert.equal(data[0].model,'example-model');

  await send(ui,sse({delta:'{"search_query":['},{delta:'{"q":"Berlin"}]}'},
    {o:'patch',v:[{p:'/message/metadata/search_model_queries/queries',o:'add',v:['Bonn']}]},
    {type:'response.output_item.added',item:{id:'x',type:'function_call',name:'web_search'}},
    {type:'response.function_call_arguments.delta',item_id:'x',delta:'{"queries":['},
    {type:'response.function_call_arguments.delta',item_id:'x',delta:'"Leipzig"]}'}));
  ui.copy.click();
  assert.equal(clipboard,'Berlin\nBonn\nLeipzig');
  await send(ui,sse({v:{message:{author:{role:'assistant'},recipient:'web.run',id:'123',content:{text:'{"search_'}}}},
    {p:'/message/content/text',o:'append',v:'query":[{"q":"Lisbon"}]}'},
    {v:{message:{author:{role:'user'},content:{parts:['{"search_query":["fake"]}']}}}},
    {role:'assistant',content:{parts:['{"search_query":["fake"]}']}},
    {type:'response.output_text.delta',delta:'{"search_query":["fake"]}'},
    {search_history:{q:'ignore'},query:'ignore',snippets:[{search_query:'ignore'}]}));
  ui.copy.click();
  assert.equal(clipboard,'Lisbon');
  await send(ui,sse({turn:1,search_queries:[{q:'a'},{query:'b'}]},
    {turn:2,web_search_queries:['b','c']},{turn:2,arguments:'{"search_query":["d"]}'}));
  ui.copy.click();
  assert.equal(clipboard,'b\nc\nd');
  assert.equal(ui.picker.children.length,6);
  await send(ui, JSON.stringify({web_search:{query:'=2+2'},searches:['"A",B']},null,2),'application/json');
  ui.csv.click();
  const csv = await ui.ctx.blob.text();
  assert.ok(csv.includes('"\u0027=2+2"') && csv.includes('"""A"",B"'));
  assert.equal(ui.picker.children.length,7);
  await send(ui,'data: {"search_query":\ndata: [{"q":"multi"}]}\n\n');
  ui.copy.click();
  assert.equal(clipboard,'multi');
  await send(ui,'{"search_query":["history"]}','application/json',base,'GET');
  await send(ui,sse(metadata(['other'])),'text/event-stream','https://example.org/test');
  await send(ui,'{"search_query":"other"}','application/json','/backend-api/unrelated');
  assert.equal(ui.picker.children.length,8);
  await send(ui,sse({author:{role:'user'},content:{parts:['{"search_query":["fake"]}']}}));
  assert.equal(ui.count.textContent,0);
  assert.ok(ui.copy.disabled);
  assert.match(ui.status.textContent,/не розпізнано/);
  await send(ui,sse({delta:'{"query":"not a search"}'},{system3_search_query:[{q:'Berlin weather'}]},
    {type:'web_search',queries:['Amsterdam weather']},{delta:'{"search_query":['}));
  ui.copy.click();
  assert.equal(clipboard,'Berlin weather\nAmsterdam weather');
  assert.match(ui.status.textContent,/пропущено/);
  // Clear must also suppress late arrivals from a previously open stream.
  let stream;
  response = new Response(new ReadableStream({start(c){stream=c;}}),{headers:{'content-type':'text/event-stream'}});
  const stillOpen = await ui.ctx.unsafeWindow.fetch(base);
  ui.clear.click();
  stream.enqueue(new TextEncoder().encode(sse(metadata(['old']))));
  stream.close();
  await stillOpen.text();
  await sleep();
  assert.equal(ui.picker.children.length,0);
  await send(ui,sse({search_query:['fresh']}));
  assert.equal(ui.count.textContent,1);
  ui.toggle.click();
  assert.equal(panel.className,'minimized');
  assert.equal(ui.toggle['aria-expanded'],'false');
  assert.match(css,/minimized \.fo-body\s*\{[^}]*display:\s*none/);
  ui.toggle.click();
  assert.equal(ui.toggle['aria-expanded'],'true');
  header.onpointerdown({button:0,pointerId:1,target:{closest:()=>null},clientX:26,clientY:26});
  header.onpointermove({pointerId:1,clientX:230,clientY:800});
  header.onlostpointercapture({pointerId:1});
  assert.deepEqual(JSON.parse(storage.get('cgpt-fanout-position')),{left:220,top:420});
  ui.clear.click();
  assert.equal(ui.picker.children.length,0);
  assert.equal(ui.count.textContent,0);
  const en = boot('en-US');
  assert.equal(panel.style.left,'220px');
  assert.equal(en.copy.textContent,'Copy');
  const search = {author:{role:'assistant'},metadata:{model_slug:'gpt-6.3-astra-wm'},recipient:'web.run'};
  const fresh = boot();
  const refPath = '/message/metadata/content_references/0';
  await send(fresh,sse({v:{message:{...search,content:{text:'{"search_query":[{"q":"twitter video downloader"}],'}}}},
    {o:'patch',v:[{p:refPath,o:'add',v:{type:'search_model_queries',queries:['twitter video downloader']}}]}));
  assert.equal(fresh.count.textContent,1);
  fresh.copy.click();
  assert.equal(clipboard,'twitter video downloader');
  assert.match(fresh.status.textContent,/пропущено/);
  await send(fresh,sse({message:{...search,content:{text:'{"system3_search_query":[{"q":"first complete"},{"q":"partial'}}}));
  fresh.copy.click();
  assert.equal(clipboard,'first complete');
  await send(fresh,sse({message:{...search,content:{text:'{"system3_search_query":[{"q":"unfinished'}}}));
  assert.equal(fresh.count.textContent,0);
  await send(fresh,sse({message:{author:{role:'assistant'},metadata:{content_references:[
    {type:'search_model_queries',queries:['one']},{type:'citation',query:'not a search'}
  ]}}},{p:refPath+'/queries/1',o:'add',v:'two'},
  {p:refPath.slice(0,-1)+'1/queries/1',o:'add',v:'not a search'},
  {p:refPath.slice(0,-1)+'2',o:'add',v:{type:'search_model_queries',queries:['three']}}));
  fresh.copy.click();
  assert.equal(clipboard,'one\ntwo\nthree');
  await send(fresh,sse({message:{...search,recipient:'mcp__codex_apps__search_service.web_run',
    content:{text:'{"system3_'}}},{o:'append',p:'/message/content/text',v:'search_query":['},{v:'{"q":"X video tools"}]}'}));
  fresh.copy.click();
  assert.equal(clipboard,'X video tools');
  // A broken frame must not stop the rest of the stream.
  await send(fresh,'data: {broken\n\n'+sse(metadata(['after bad JSON'])));
  fresh.copy.click();
  assert.equal(clipboard,'after bad JSON');
  assert.match(fresh.status.textContent,/пропущено/);
  const snapshot = JSON.stringify({current_node:'end',mapping:{
    old:{message:metadata(['prior user turn']).message},
    user:{parent:'old',message:{author:{role:'user'},metadata:{search_query:'private'}}},
    sibling:{parent:'user',message:metadata(['other branch']).message},
    tool:{parent:'user',message:{author:{role:'tool'},metadata:{search_model_queries:{queries:['saved query']}}}},
    end:{parent:'tool',message:{author:{role:'assistant'},metadata:{model_slug:'example-model'}}}
  }});
  fresh.clear.click();
  fresh.ctx.location.pathname='/g/example/c/active';
  await send(fresh,snapshot,'application/json','/backend-api/conversation/other','GET');
  assert.equal(fresh.picker.children.length,0);
  await send(fresh,snapshot,'application/json','/backend-api/conversation/active','GET');
  assert.match(fresh.picker.children[0].textContent,/З чату/);
  fresh.copy.click();
  assert.equal(clipboard,'saved query');
  const check = boot();
  check.ctx.location.pathname='/g/project/c/my-chat-id/';
  const endpoint='/backend-api/conversations/my-chat-id';
  response = new Response('no access',{status:404});
  await check.ctx.unsafeWindow.fetch(endpoint);
  const wrapped = JSON.stringify({data:{conversation:{...JSON.parse(snapshot),id:'my-chat-id'}}});
  await send(check,wrapped.replace('my-chat-id','other-id'),'application/json',endpoint,'GET');
  await send(check,'{"unrelated":true}','application/json',endpoint,'GET');
  assert.equal(check.picker.children.length,0);
  await send(check,wrapped,'application/json',endpoint,'GET');
  check.copy.click();
  assert.equal(clipboard,'saved query');
  await send(check,wrapped,'application/json',endpoint,'GET');
  assert.equal(check.picker.children.length,1,'reloading the same chat must not add copies');
  assert.equal(check.ctx.requests.length,5,'the script itself sends no requests');
  check.clear.click();
  // Leaving the chat or clearing while a saved copy loads must drop it.
  for (const leave of [() => { check.ctx.location.pathname='/c/other-id'; }, async () => {
    await send(check,sse(metadata(['visible']))); // Clear is enabled only when there is something to clear
    check.clear.click();
  }]) {
    check.ctx.location.pathname='/c/my-chat-id';
    let body;
    response = new Response(new ReadableStream({start(c){body=c;}}),{headers:{'content-type':'application/json'}});
    await check.ctx.unsafeWindow.fetch(endpoint);
    await sleep();
    await leave();
    body.enqueue(new TextEncoder().encode(wrapped));
    body.close();
    for (let i = 0; i < 5; i++) await sleep();
    assert.equal(check.picker.children.length,0);
  }
  console.log('PASS: saved copies, HTTP failure, route changes, clear and last-turn isolation.');
  const lines = boot();
  await send(lines,sse(
    {message:{...search,id:'tool1',content:{text:'fa'}}},
    {p:'/message/content/text',o:'append',v:'st|завантажити '},
    {v:'відео|30|example.org\nlength|long\nslow|X video tools'},
    {message:{author:{role:'assistant'},content:{parts:['fast|do not read this']}}},
    {message:{author:{role:'tool',name:'web.run'},content:{parts:['fast|result text']}}},
    {message:{author:{role:'user'},content:{parts:['slow|prompt']}}}
  ));
  lines.copy.click();
  assert.equal(clipboard,'завантажити відео\nX video tools');
  await send(lines,sse({system1_search_query:[{q:'first'}]},
    {search_model_queries:{queries:[{text:'second'},{query_text:'third'},{secret_field:'unknown value'}]}},
    {search_queries:[],web_search_queries:null}));
  lines.copy.click();
  assert.equal(clipboard,'first\nsecond\nthird');
  await send(lines,sse({type:'response.output_item.added',item:{id:'call1',type:'custom_tool_call',name:'web.run'}},
    {type:'response.custom_tool_call_input.delta',item_id:'call1',delta:'fast|part'},
    {type:'response.custom_tool_call_input.delta',item_id:'call1',delta:' two\nslow|extra'}));
  lines.copy.click();
  assert.equal(clipboard,'part two\nextra');
  async function interrupted(text,name='TypeError'){
    let control;
    response=new Response(new ReadableStream({start(c){control=c;}}),{headers:{'content-type':'text/event-stream'}});
    const original=await lines.ctx.unsafeWindow.fetch(base);
    const failure=assert.rejects(original.text(),/private reason/);
    control.enqueue(new TextEncoder().encode(text));
    await sleep();
    control.error(Object.assign(new Error('private reason'),{name}));
    await failure;
    await sleep();
    return lines.status.textContent;
  }
  const cut=await interrupted('data: '+JSON.stringify(metadata(['last complete record'])));
  assert.match(cut,/пропущено/);
  assert.equal(lines.count.textContent,1);
  lines.copy.click();
  assert.equal(clipboard,'last complete record');
  const after=await interrupted(sse({message:{...search,content:{text:'fast|complete'}}}));
  assert.doesNotMatch(after,/пропущено|перервала/);
  assert.equal(lines.count.textContent,1);
  const partial=await interrupted('data: '+JSON.stringify({message:{...search,content:{text:'fast|incom'}}}),'AbortError');
  assert.match(partial,/Не перемикай вкладку/);
  assert.equal(lines.count.textContent,0);
  // Shapes below follow recorded ChatGPT traffic (December 2026).
  const copied = ui => { clipboard = ''; ui.copy.click(); return clipboard; };
  const webTool = queries => ({message:{id:'tool',author:{role:'tool',name:'web.run'},recipient:'all',
    metadata:queries ? {search_model_queries:{type:'search_model_queries',queries}} : {}}});
  const call = {message:{id:'call',author:{role:'assistant'},recipient:'web.run',content:{content_type:'text',text:''},metadata:{model_slug:'gpt-6-2'}}};
  const now = boot();
  now.ctx.location.pathname = '/c/chat-a';
  await send(now,sse({p:'',o:'add',v:call,c:0},{v:webTool(),c:1},
    {p:'/message/content/text',o:'append',v:'{"search_query":[{"q":"inter',c:0},
    {p:'',o:'patch',v:[{p:'/message/status',o:'replace',v:'x'}],c:1},
    {v:[{p:'/message/metadata',o:'append',v:webTool(['bare patch']).message.metadata}],c:1},
    {p:'/message/content/text',o:'append',v:'leaved"}]}',c:0}));
  assert.equal(copied(now),'bare patch\ninterleaved');
  now.clear.click();
  await send(now,sse({type:'resume_conversation_token',conversation_id:'chat-a'},{v:webTool(['live one']),c:0},
    {type:'stream_handoff',conversation_id:'chat-a'}));
  await send(now,sse({v:webTool(['live one']),c:0},{v:webTool(['live two']),c:1}),'text/event-stream',base+'/resume');
  assert.equal(now.picker.children.length,1);
  assert.equal(copied(now),'live one\nlive two');
  const list = queries => JSON.stringify({conversation_id:'chat-a',current_node:'end',messages:[
    {id:'t0',author:{role:'tool',name:'web.run'},metadata:webTool(['older turn']).message.metadata},
    {id:'u',author:{role:'user'}}, {...webTool(queries).message,id:'t1'},
    {id:'end',author:{role:'assistant'},metadata:{model_slug:'gpt-6-2'}}]});
  const plural = '/backend-api/conversations/chat-a?num_turns=100';
  await send(now,list(),'application/json',plural,'GET');
  assert.equal(copied(now),'live one\nlive two','an empty saved chat must not hide live queries');
  now.clear.click();
  await send(now,list(['older page']),'application/json',plural+'&before=x','GET');
  assert.equal(now.picker.children.length,0);
  await send(now,list(['saved list']),'application/json',plural,'GET');
  assert.equal(copied(now),'saved list');
  now.clear.click();
  const savedGroups = groups => JSON.stringify({id:'chat-a',messages:[
    {author:{role:'user'},content:{parts:['private prompt']}},
    {author:{role:'assistant'},metadata:{model_slug:'test-model',search_result_groups:groups}}]});
  const results = n => Array.from({length:n},()=>({domain:'private.org',entries:[
    {title:'private title',url:'https://private.org',snippet:'private snippet',query:'not a search'}]}));
  await send(now,savedGroups(results(6)),'application/json',plural,'GET');
  assert.equal(now.count.textContent,0);
  assert.match(now.status.textContent,/не передав точні/);
  now.clear.click();
  now.ctx.location.pathname='/c/chat-a';
  now.clear.click();
  await send(now,savedGroups([{queries:['one'],entries:[{search_query:'two',title:'skip'}],
    results:[{search_model_queries:{queries:['three','two']}},{text:'skip'}]}]),'application/json',plural,'GET');
  assert.equal(copied(now),'one\ntwo\nthree');
  await send(now,sse({p:'/message/metadata/search_result_groups/-',o:'add',v:{entries:[{search_queries:['four']}]}},
    {p:'/message/metadata/search_result_groups/0/results/-',o:'add',v:{search_query:'five'}}));
  assert.equal(copied(now),'four\nfive');
  now.clear.click();
  // An empty saved copy must never hide live queries, including after visiting another chat.
  const uuid = '6b18110b-0000-4000-8000-00000000b6a0', back = boot();
  back.ctx.location.pathname='/c/'+uuid;
  await send(back,sse({v:webTool(['kept query']),c:0}));
  await send(back,list().replace('chat-a',uuid),'application/json',plural.replace('chat-a',uuid),'GET');
  assert.equal(copied(back),'kept query');
  back.ctx.location.pathname='/c/chat-b';
  await send(back,sse({v:webTool([]),c:0}));
  back.ctx.location.pathname='/c/'+uuid;
  await send(back,list().replace('chat-a',uuid),'application/json',plural.replace('chat-a',uuid),'GET');
  assert.equal(copied(back),'kept query');
  // Field names seen in a December 2026 saved chat; the live value shapes are assumed.
  const widget = queries => ({'widget.v2-x':{code:'private code',appData:{title:'private title',webSearchVariant:'list',moreQueriesLabel:'',queries}}});
  const activity = (id,metadata) => ({message:{id,author:{role:'assistant'},recipient:'all',content:{content_type:'thoughts',thoughts:[]},metadata}});
  const appData = '/message/metadata/widget.v2-x/appData';
  const active = boot();
  await send(active,sse({p:'',o:'add',v:activity('w1',widget([])),c:0},
    {p:'',o:'patch',v:[{p:appData+'/queries',o:'append',v:['first search']},{p:appData+'/queries/1',o:'add',v:{query:'second search'}}],c:0},
    {v:[{p:appData,o:'replace',v:widget(['first search','third search'])['widget.v2-x'].appData}],c:0},
    {v:activity('w2',{content_references:[{type:'image_group',images:[{image_search_query:'picture search',title:'private'}]}]}),c:1},
    {v:{message:{author:{role:'user'},metadata:widget(['private'])}},c:2}));
  assert.equal(copied(active),'first search\nsecond search\nthird search\npicture search');
  active.clear.click();
  await send(active,sse({v:activity('w1',widget([])),c:0}));
  assert.equal(active.count.textContent,0);
  assert.match(active.status.textContent,/не передав точні/);
  // Item shape as reported from a December 2026 chat: queries come empty, labels do not.
  const item = (label,queries=[]) => ({id:'x',type:'web_search',label,queries,resources:[{type:'web_search_source',title:'private page'}]});
  const items = list => ({'widget.v2-x':{appData:{items:list,webSearchVariant:'standard'}}});
  active.clear.click();
  active.ctx.location.pathname='/c/'+uuid;
  await send(active,sse({v:activity('w1',items([item('caption one')])),c:0},
    {p:appData+'/items/-',o:'add',v:item('caption two'),c:0},{p:appData+'/items/1/label',o:'replace',v:'caption three',c:0}));
  assert.equal(active.count.textContent,'~3');
  assert.match(active.list.children[0].textContent,/не точні запити/);
  assert.equal(copied(active),'caption one\ncaption two\ncaption three');
  active.json.click();
  assert.deepEqual(JSON.parse(await active.ctx.blob.text()).map(row => row.source),Array(3).fill('search_caption'));
  const savedItems = n => JSON.stringify({conversation_id:uuid,messages:[{id:'u',author:{role:'user'}},
    activity('w1',items(Array.from({length:n},(_,i) => item('saved '+i)))).message]});
  await send(active,savedItems(2),'application/json',plural.replace('chat-a',uuid),'GET');
  assert.equal(active.count.textContent,'~3','a shorter saved copy must not replace the live reply');
  await send(active,savedItems(5),'application/json',plural.replace('chat-a',uuid),'GET');
  assert.equal(active.count.textContent,'~5','a fuller saved copy completes an interrupted reply');
  active.clear.click();
  await send(active,sse({v:activity('w1',items([item('caption',['nested one'])])),c:0},{p:appData+'/items/0/queries/-',o:'add',v:'nested two',c:0}));
  assert.equal(copied(active),'nested one\nnested two');
  assert.equal(active.list.children.length,4);
  console.log('PASS: search activity widget, captions and image queries.');
  console.log('PASS: live queries survive saved copies.');
  console.log('PASS: result groups and nested query fields.');
  const ws = new now.ctx.unsafeWindow.WebSocket('wss://ws.chatgpt.com/p');
  assert.ok(ws instanceof FakeSocket);
  const frame = item => ws.dispatchEvent(Object.assign(new Event('message'),{data:JSON.stringify([{type:'message',
    topic_id:'topic',payload:{conversation_id:'chat-a',payload:{encoded_item:item}}}])}));
  frame('event: delta\ndata: '+JSON.stringify({v:webTool(['over socket']),c:0})+'\n\n');
  frame('data: [DONE]\n\n');
  ws.dispatchEvent(Object.assign(new Event('message'),{data:'not json "encoded_item"'}));
  for (let i = 0; i < 5; i++) await sleep();
  assert.equal(copied(now),'over socket');
  console.log('PASS: message lists, interleaved deltas, handoff to resume and socket, live queries kept.');
  console.log('PASS: compact calls, split commands, empty values and interrupted streams.');
  console.log('PASS: partial web calls, indexed references, malformed records and active-branch fallback.');
  console.log('PASS: fetch, UTF-8/SSE, metadata, action, deltas, patches, chat exclusions, groups, export, controls, position and locale.');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
