// 주입 스크립트가 웹앱의 태그 해석 로직과 맞물려 동작하는지 Node에서 확인한다.
// 실행: npm run check:bridge
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/webBridge.ts', import.meta.url), 'utf8');
const match = /const TEMPLATE = `([\s\S]*?)`;/.exec(source);
assert.ok(match, 'TEMPLATE을 찾지 못했습니다.');
const build = (nfcAvailable) =>
  match[1].replace('__NFC_AVAILABLE__', String(nfcAvailable)).replace('__APP_VERSION__', '1.0.0');

function install(nfcAvailable, pathname) {
  const posted = [];
  const navigatorPrototype = { get standalone() { return false; } };
  const listeners = {};
  globalThis.window = {
    navigator: Object.create(navigatorPrototype),
    location: { pathname },
    history: {
      pushState(_state, _title, url) { window.location.pathname = url; },
      replaceState() {},
    },
    addEventListener(name, handler) { listeners[name] = handler; },
    ReactNativeWebView: { postMessage: (data) => posted.push(JSON.parse(data)) },
  };
  (0, eval)(build(nfcAvailable));
  return { posted, listeners };
}

// --- 웹앱(inspection-nfc-screen.tsx)의 로직을 옮긴 부분 ---
function decodeRecordText(record) {
  const data = record.data;
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder(record.encoding || 'utf-8').decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder(record.encoding || 'utf-8').decode(data);
  return '';
}
function parseInspectionSourceText(value) {
  try {
    return { type: 'payload', value: JSON.parse(value) };
  } catch {
    const siteId = value.match(/[?&]s=([^&]+)/)?.[1];
    return siteId ? { type: 'site-id', value: decodeURIComponent(siteId) } : null;
  }
}
function extractSourceFromReading(event) {
  for (const record of event?.message?.records ?? []) {
    if (record.recordType === 'url' || record.recordType === 'text') {
      const parsed = parseInspectionSourceText(decodeRecordText(record));
      if (parsed) return parsed;
    }
  }
  return null;
}
// -----------------------------------------------------------

{
  const { posted, listeners } = install(true, '/guard/main/work');
  assert.equal(window.navigator.standalone, true);
  assert.deepEqual(window.OlbareumNative, { platform: 'ios', version: '1.0.0', nfc: true });

  const reader = new window.NDEFReader();
  let received = null;
  let errors = 0;
  reader.onreading = (event) => { received = extractSourceFromReading(event); };
  reader.onreadingerror = () => { errors += 1; };
  await reader.scan();
  assert.deepEqual(posted, [{ action: 'arm', path: '/guard/main/work' }]);

  const records = [{ recordType: 'url', text: 'https://www.olbareum.com/guard/main/inspection-nfc?s=820797c5-cd1e' }];
  assert.equal((0, eval)(`window.__olbareumNFC && window.__olbareumNFC.deliver(${JSON.stringify(records)}); true;`), true);
  assert.deepEqual(received, { type: 'site-id', value: '820797c5-cd1e' });

  (0, eval)('window.__olbareumNFC && window.__olbareumNFC.fail(); true;');
  assert.equal(errors, 1);
  await assert.rejects(reader.write({ records: [] }));

  // 새로고침 없는 화면 이동을 앱에 알리는지
  window.history.pushState({}, '', '/guard/main');
  assert.deepEqual(posted.at(-1), { action: 'path', path: '/guard/main' });
  listeners.popstate();
  assert.equal(posted.length, 3);
}

{
  // NFC가 없는 기기: 설치 앱으로는 인식시키되 NDEFReader는 만들지 않는다.
  install(false, '/guard');
  assert.equal(window.navigator.standalone, true);
  assert.equal(window.NDEFReader, undefined);
}

console.log('bridge check passed');
