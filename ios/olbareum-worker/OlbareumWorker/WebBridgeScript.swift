import Foundation

/// 웹 화면이 뜨기 전에 주입하는 스크립트.
///
/// 근무자 웹앱은 Android Chrome의 Web NFC(`NDEFReader`)로 태그를 읽고,
/// 홈 화면에 설치된 앱인지 `navigator.standalone`으로 판단한다.
/// iOS 웹뷰에는 둘 다 없으므로 여기서 같은 모양으로 만들어 주면
/// 웹 코드를 고치지 않고도 기존 순찰 화면이 그대로 동작한다.
enum WebBridgeScript {
    static let messageHandlerName = "olbareumNFC"

    static func source(nfcAvailable: Bool, appVersion: String) -> String {
        template
            .replacingOccurrences(of: "__NFC_AVAILABLE__", with: nfcAvailable ? "true" : "false")
            .replacingOccurrences(of: "__APP_VERSION__", with: sanitizedVersion(appVersion))
            .replacingOccurrences(of: "__HANDLER_NAME__", with: messageHandlerName)
    }

    /// 읽은 레코드를 웹의 `NDEFReader.onreading`으로 넘기는 호출문.
    static func deliverCall(records: [NFCRecord]) -> String? {
        let payload: [[String: String]] = records.map { record in
            var item = ["recordType": record.recordType, "text": record.text]
            if let lang = record.lang {
                item["lang"] = lang
            }
            return item
        }
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else {
            return nil
        }
        return "window.__olbareumNFC && window.__olbareumNFC.deliver(\(json));"
    }

    static let failCall = "window.__olbareumNFC && window.__olbareumNFC.fail();"

    private static func sanitizedVersion(_ version: String) -> String {
        String(version.filter { $0.isNumber || $0 == "." })
    }

    private static let template = """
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

      if (!nfcAvailable) { return; }

      var activeReader = null;

      function post(message) {
        try {
          window.webkit.messageHandlers.__HANDLER_NAME__.postMessage(message);
          return true;
        } catch (error) {
          return false;
        }
      }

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
    """
}
