/**
 * 웹 화면이 뜨기 전에 주입하는 스크립트.
 *
 * 근무자 웹앱은 Android Chrome의 Web NFC(`NDEFReader`)로 태그를 읽고,
 * 홈 화면에 설치된 앱인지 `navigator.standalone`으로 판단한다.
 * iOS 웹뷰에는 둘 다 없으므로 여기서 같은 모양으로 만들어 주면
 * 웹 코드를 고치지 않고도 기존 순찰 화면이 그대로 동작한다.
 */

/** 태그에서 읽은 NDEF 레코드 한 건. 웹의 Web NFC 레코드 모양에 맞춰 전달한다. */
export type BridgeRecord = {
  recordType: 'url' | 'text';
  text: string;
  lang?: string;
};

/** 웹 화면이 앱으로 보내는 메시지. */
export type BridgeMessage =
  /** 순찰 화면이 `NDEFReader.scan()`을 호출했다. 읽기 버튼을 보여준다. */
  | { action: 'arm'; path: string }
  /** 새로고침 없이 화면이 바뀌었다. 순찰 화면을 벗어났으면 읽기 버튼을 숨긴다. */
  | { action: 'path'; path: string };

export function parseBridgeMessage(data: string): BridgeMessage | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const { action, path } = parsed as { action?: unknown; path?: unknown };
    if ((action === 'arm' || action === 'path') && typeof path === 'string') {
      return { action, path };
    }
    return null;
  } catch {
    return null;
  }
}

export function buildBridgeScript(options: { nfcAvailable: boolean; appVersion: string }): string {
  const version = options.appVersion.replace(/[^0-9.]/g, '');
  return `${TEMPLATE.replace('__NFC_AVAILABLE__', options.nfcAvailable ? 'true' : 'false').replace('__APP_VERSION__', version)}\ntrue;`;
}

/** 읽은 레코드를 웹의 `NDEFReader.onreading`으로 넘기는 호출문. */
export function buildDeliverCall(records: BridgeRecord[]): string {
  return `window.__olbareumNFC && window.__olbareumNFC.deliver(${JSON.stringify(records)}); true;`;
}

export const FAIL_CALL = 'window.__olbareumNFC && window.__olbareumNFC.fail(); true;';

const TEMPLATE = `
(function () {
  'use strict';
  if (window.__olbareumNativeInstalled) { return; }
  window.__olbareumNativeInstalled = true;

  var nfcAvailable = __NFC_AVAILABLE__;

  // 웹앱이 "홈 화면에 설치된 앱"으로 인식하도록 한다.
  try {
    Object.defineProperty(window.navigator, 'standalone', {
      configurable: true,
      get: function () { return true; }
    });
  } catch (error) {}

  window.OlbareumNative = { platform: 'ios', version: '__APP_VERSION__', nfc: nfcAvailable };

  function post(message) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
      return true;
    } catch (error) {
      return false;
    }
  }

  // 웹앱은 화면 이동을 새로고침 없이 처리하므로, 주소가 바뀔 때마다 앱에 알린다.
  function reportPath() {
    post({ action: 'path', path: window.location.pathname });
  }
  ['pushState', 'replaceState'].forEach(function (name) {
    var original = window.history[name];
    if (typeof original !== 'function') { return; }
    window.history[name] = function () {
      var result = original.apply(this, arguments);
      reportPath();
      return result;
    };
  });
  window.addEventListener('popstate', reportPath);

  if (!nfcAvailable) { return; }

  var activeReader = null;

  // Web NFC의 NDEFReader 중 웹앱이 쓰는 부분(scan, onreading, onreadingerror)만 구현한다.
  function NDEFReader() {
    this.onreading = null;
    this.onreadingerror = null;
  }

  NDEFReader.prototype.scan = function () {
    var reader = this;
    return new Promise(function (resolve, reject) {
      if (!post({ action: 'arm', path: window.location.pathname })) {
        reject(new Error('NFC 태그 읽기를 시작하지 못했습니다.'));
        return;
      }
      activeReader = reader;
      resolve();
    });
  };

  NDEFReader.prototype.write = function () {
    return Promise.reject(new Error('이 앱에서는 NFC 쓰기를 지원하지 않습니다.'));
  };

  window.NDEFReader = NDEFReader;

  window.__olbareumNFC = {
    deliver: function (records) {
      var reader = activeReader;
      if (!reader || typeof reader.onreading !== 'function') { return false; }
      var encoder = new TextEncoder();
      var mapped = (records || []).map(function (record) {
        var bytes = encoder.encode(String(record.text || ''));
        return {
          recordType: record.recordType,
          id: '',
          encoding: record.recordType === 'text' ? 'utf-8' : undefined,
          lang: record.lang,
          data: new DataView(bytes.buffer)
        };
      });
      reader.onreading({ serialNumber: '', message: { records: mapped } });
      return true;
    },
    fail: function () {
      var reader = activeReader;
      if (reader && typeof reader.onreadingerror === 'function') {
        reader.onreadingerror();
      }
    }
  };
})();
`;
