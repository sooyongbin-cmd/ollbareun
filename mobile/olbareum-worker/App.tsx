import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { APP_VERSION, BRAND_COLOR, START_URL, USER_AGENT_TOKEN, isAllowedHost, isAppUrl } from './src/config';
import { prepareNfc, readTagOnce } from './src/nfc';
import { FAIL_CALL, buildBridgeScript, buildDeliverCall, parseBridgeMessage } from './src/webBridge';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <WorkerScreen />
    </SafeAreaProvider>
  );
}

/** 근무자 웹앱을 띄우는 화면. 웹이 못 하는 NFC 읽기만 네이티브로 처리한다. */
function WorkerScreen() {
  const insets = useSafeAreaInsets();
  // 라이브러리 타입의 기본값(undefined)을 쓰면 props가 never로 풀리므로 object로 지정한다.
  const webViewRef = useRef<WebView<object>>(null);

  // 주입 스크립트가 NFC 지원 여부를 담고 있어서, 확인이 끝난 뒤에 웹뷰를 띄운다.
  const [nfcAvailable, setNfcAvailable] = useState<boolean | null>(null);
  // revision을 올리면 같은 주소라도 웹뷰를 새로 불러온다.
  const [target, setTarget] = useState({ uri: START_URL, revision: 0 });
  const [loadFailed, setLoadFailed] = useState(false);
  /** 웹의 순찰 화면이 `NDEFReader.scan()`을 호출한 경로. 이 경로에 있는 동안만 읽기 버튼을 보여준다. */
  const [armedPath, setArmedPath] = useState<string | null>(null);

  const open = useCallback((uri: string) => {
    setLoadFailed(false);
    setArmedPath(null);
    setTarget((current) => ({ uri, revision: current.revision + 1 }));
  }, []);

  useEffect(() => {
    let active = true;
    void prepareNfc().then((available) => {
      if (active) {
        setNfcAvailable(available);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // NFC 스티커 알림을 눌러 앱이 열린 경우, 스티커 주소로 이동한다.
  useEffect(() => {
    let active = true;
    void Linking.getInitialURL().then((url) => {
      if (active && url && isAppUrl(url)) {
        open(url);
      }
    });
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (isAppUrl(url)) {
        open(url);
      }
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [open]);

  const bridgeScript = useMemo(
    () => (nfcAvailable === null ? '' : buildBridgeScript({ nfcAvailable, appVersion: APP_VERSION })),
    [nfcAvailable],
  );

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    if (!isAllowedHost(event.nativeEvent.url)) {
      return;
    }
    const message = parseBridgeMessage(event.nativeEvent.data);
    if (message === null) {
      return;
    }
    if (message.action === 'arm') {
      setArmedPath(message.path);
    } else {
      setArmedPath((current) => (current !== null && current !== message.path ? null : current));
    }
  }, []);

  const handleShouldStartLoad = useCallback((request: ShouldStartLoadRequest) => {
    const { url } = request;
    const scheme = url.slice(0, url.indexOf(':')).toLowerCase();

    if (scheme === 'http' || scheme === 'https') {
      // 지도 등 화면 안에 끼워 넣은 프레임은 그대로 둔다.
      if (request.isTopFrame === false || isAllowedHost(url)) {
        return true;
      }
      void Linking.openURL(url).catch(() => undefined);
      return false;
    }
    if (scheme === 'about' || scheme === 'blob' || scheme === 'data') {
      return true;
    }
    // tel:, mailto:, sms: 등은 시스템 앱으로 넘긴다.
    void Linking.openURL(url).catch(() => undefined);
    return false;
  }, []);

  const handleScanPress = useCallback(async () => {
    const outcome = await readTagOnce();
    if (outcome.kind === 'records') {
      webViewRef.current?.injectJavaScript(buildDeliverCall(outcome.records));
    } else if (outcome.kind === 'failed') {
      webViewRef.current?.injectJavaScript(FAIL_CALL);
    }
  }, []);

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      {nfcAvailable === null ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" />
        </View>
      ) : (
        <WebView
          key={target.revision}
          ref={webViewRef}
          source={{ uri: target.uri }}
          style={styles.webView}
          injectedJavaScriptBeforeContentLoaded={bridgeScript}
          injectedJavaScriptBeforeContentLoadedForMainFrameOnly
          onMessage={handleMessage}
          onShouldStartLoadWithRequest={handleShouldStartLoad}
          // 새 문서가 뜨면 이전 화면의 읽기 대기는 끝난 것이다. 순찰 화면이면 곧 다시 요청한다.
          onLoadStart={() => setArmedPath(null)}
          onError={() => {
            setArmedPath(null);
            setLoadFailed(true);
          }}
          onContentProcessDidTerminate={() => {
            setArmedPath(null);
            webViewRef.current?.reload();
          }}
          applicationNameForUserAgent={`${USER_AGENT_TOKEN}/${APP_VERSION}`}
          allowsBackForwardNavigationGestures
          allowsInlineMediaPlayback
          // 사진 촬영 등 웹 화면의 카메라 요청. 앱 수준 권한은 iOS가 따로 묻는다.
          mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
          contentInsetAdjustmentBehavior="never"
          webviewDebuggingEnabled={__DEV__}
          startInLoadingState
          renderLoading={() => (
            <View style={[StyleSheet.absoluteFill, styles.centered]}>
              <ActivityIndicator size="large" />
            </View>
          )}
          renderError={() => <View style={[StyleSheet.absoluteFill, styles.root]} />}
        />
      )}

      {loadFailed ? (
        <View style={[StyleSheet.absoluteFill, styles.centered, styles.errorOverlay]}>
          <Text style={styles.errorText}>
            화면을 불러오지 못했습니다.{'\n'}인터넷 연결을 확인한 뒤 다시 시도해 주세요.
          </Text>
          <Pressable accessibilityRole="button" style={styles.retryButton} onPress={() => open(target.uri)}>
            <Text style={styles.retryButtonText}>다시 시도</Text>
          </Pressable>
        </View>
      ) : null}

      {armedPath !== null && !loadFailed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityHint="누른 뒤 휴대폰 윗부분을 NFC 스티커에 가까이 대주세요."
          // 웹앱의 하단 메뉴를 가리지 않도록 그 위에 띄운다.
          style={[styles.scanButton, { bottom: insets.bottom + 96 }]}
          onPress={handleScanPress}
        >
          <Text style={styles.scanButtonText}>NFC 태그 읽기</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  webView: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  errorOverlay: {
    paddingHorizontal: 32,
  },
  errorText: {
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 26,
    color: '#555555',
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 20,
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 14,
    backgroundColor: BRAND_COLOR,
  },
  retryButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  scanButton: {
    position: 'absolute',
    alignSelf: 'center',
    minHeight: 60,
    paddingVertical: 16,
    paddingHorizontal: 28,
    borderRadius: 16,
    justifyContent: 'center',
    backgroundColor: BRAND_COLOR,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  scanButtonText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
