import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// Run the two standalone pairing pages without a browser, server or real device.
async function loadPage(name, fetch, extra = {}) {
  const source = await readFile(new URL('../public/' + name + '.js', import.meta.url), 'utf8');
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, {
      addEventListener() {},
      getAttribute(key) { return this[key]; },
      removeAttribute(key) { delete this[key]; }
    });
    return nodes.get(id);
  };
  const document = {getElementById:get, querySelector:get, addEventListener() {}};
  const context = {document, window:{addEventListener() {}}, fetch,
    setInterval() {}, setTimeout, clearTimeout, AbortController, ...extra};
  await runInNewContext(source, context, {filename:name + '.js'});
  return {get, context};
}

test('连接页切换到仅本机或失去连接时清空二维码、配对码和过期地址', async () => {
  const state = {lan:true, address:'http://example.invalid:47831/', port:47831,
    settings:{preferredPort:47831}, pairCode:true, code:'12345678', qr:'mock-qr', expires:Date.now()+60000};
  const {get, context} = await loadPage('connect', async () => ({ok:true, json:async () => state}));
  assert.equal(get('qr').src, state.qr);
  assert.equal(get('pin').textContent, state.code);
  assert.equal(get('refreshPin').disabled, false);
  state.lan = false;
  await context.poll();
  assert.equal(get('lanHelp').hidden, false);
  assert.equal(get('lanCommand').textContent,'node manage.mjs lan');
  state.bundledNode=true;
  await context.poll();
  assert.equal(get('lanCommand').textContent,'.\\bin\\node.exe manage.mjs lan');
  assert.equal(get('pairSteps').hidden, true);
  assert.equal(get('address').textContent, '仅本机可用');
  assert.equal(get('qr').src, undefined);
  assert.notEqual(get('pin').textContent, state.code);
  for (const id of ['.qrFrame', '.codeBox', 'refreshPin']) assert.equal(get(id).hidden, true);
  state.lan = true;
  state.pairCode = false;
  state.code = '';
  await context.poll();
  assert.equal(get('.qrFrame').hidden, false);
  assert.equal(get('refreshPin').hidden, true);
  assert.equal(get('address').textContent, state.address);
  context.fetch = async () => { throw Error('offline'); };
  await context.poll();
  assert.equal(get('address').textContent, '');
  assert.equal(get('qr').src, undefined);
  assert.equal(get('refreshPin').disabled, true);
});

test('手机扫码先移除地址栏中的配对码，再向电脑提交一次', async () => {
  const events = [];
  const fetch = async (path, options) => {
    events.push([path, options.body && JSON.parse(options.body)]);
    return {ok:true, json:async () => path === '/pair/mode' ? {pairCode:true} : {ok:true}};
  };
  await loadPage('pair', fetch, {
    location:{hash:'#12345678', reload:() => events.push('reload')},
    history:{replaceState:(_state, _title, url) => events.push(url)}
  });
  assert.deepEqual(events, ['/', ['/pair/mode', undefined], ['/pair', {code:'12345678'}], '/', 'reload']);
});
