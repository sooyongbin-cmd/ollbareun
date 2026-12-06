# 올바름 근무자 — iOS 앱

근무자 웹앱(`https://www.olbareum.com/guard`)을 그대로 띄우고, iOS 웹에서는 불가능한 NFC 태그 읽기만 네이티브로 처리하는 앱입니다.

- 앱 이름: 올바름 근무자
- Bundle ID: `com.olbareum.worker` (Android `applicationId`와 동일하게 맞춤. 등록 시 변경 가능)
- iOS 16.0 이상, iPhone 전용, Swift 5, 외부 라이브러리 없음
- Xcode 16 이상 필요 (프로젝트 형식 objectVersion 77)

> 2026-12-02 기준 확인 상태
> - 확인함: Xcode 빌드, iPhone 실기기 설치, 순찰 화면의 "NFC 태그 읽기" 버튼으로 태깅 후 점검 저장
> - 아직 확인 못 함: 스티커 주소로 앱 열기(Universal Links). 아래 "웹 쪽 작업"이 배포된 뒤 확인이 필요합니다.
>
> 저장소에는 서명 팀을 비워 두었습니다. 빌드하려면 "첫 빌드 확인"대로 Team을 선택하세요.

## 왜 앱이 필요한가

iPhone에서는 웹사이트가 NFC를 읽을 수 없고(Web NFC 미지원), 홈 화면에 추가한 웹앱과 Safari가 로그인 정보를 공유하지 않습니다.
그래서 스티커를 태깅하면 로그인되지 않은 Safari가 열립니다. 이 앱은 두 가지를 한곳으로 모읍니다.

## 동작 방식

웹 코드는 고치지 않습니다. 웹 화면이 뜨기 전에 스크립트(`WebBridgeScript.swift`)를 주입해 기존 순찰 화면이 그대로 동작하게 합니다.

| 웹이 기대하는 것 | 앱이 해 주는 것 |
|---|---|
| `navigator.standalone === true` (홈 화면 앱 여부) | `true`로 응답 |
| `window.NDEFReader` (Android Chrome의 Web NFC) | 같은 모양의 객체를 만들어 Core NFC에 연결 |

### 태그를 읽는 두 가지 경로

1. **앱 안에서 읽기**: 순찰 화면이 `NDEFReader.scan()`을 호출하면 화면 아래에 "NFC 태그 읽기" 버튼이 나타납니다. 누르면 iOS의 NFC 읽기 창이 뜨고, 읽은 내용이 웹의 `onreading`으로 전달됩니다.
2. **앱 밖에서 태깅**: 스티커에 대면 iOS가 알림을 띄우고, 누르면 스티커 주소(`/guard/main/inspection-nfc?s=...`)가 이 앱으로 열립니다(Universal Links). 아래 "웹 쪽 작업"이 끝나야 동작합니다.

## 파일 구성

| 파일 | 역할 |
|---|---|
| `OlbareumWorker/AppConfig.swift` | 시작 주소, 허용 호스트 등 고정 값 |
| `OlbareumWorker/AppDelegate.swift`, `SceneDelegate.swift` | 앱 시작, Universal Links 수신 |
| `OlbareumWorker/WebViewController.swift` | 웹뷰, 읽기 버튼, 외부 링크·권한·오류 처리 |
| `OlbareumWorker/NFCTagReader.swift` | Core NFC로 NDEF 태그 1회 읽기 |
| `OlbareumWorker/WebBridgeScript.swift` | 웹에 주입하는 스크립트 |
| `Info.plist` | 권한 안내 문구(NFC, 카메라, 위치) |
| `OlbareumWorker.entitlements` | NFC 태그 읽기, Associated Domains |
| `apple-app-site-association.template.json` | 웹 서버에 올릴 인증 파일의 틀 |

## 첫 빌드 확인

1. `OlbareumWorker.xcodeproj`를 Xcode로 엽니다.
2. 타깃 → Signing & Capabilities에서 Team을 선택합니다.
   - NFC Tag Reading과 Associated Domains는 유료 Apple Developer 계정에서만 서명됩니다.
3. 실기기(iPhone)를 연결해 실행합니다. 시뮬레이터에서는 NFC가 없어 읽기 버튼이 나타나지 않습니다.
4. 확인할 것
   - 로그인 화면이 "홈화면 아이콘에서 실행해 주세요" 없이 바로 나오는지
   - 로그인 후 앱을 껐다 켜도 로그인이 유지되는지
   - 순찰 화면에서 "NFC 태그 읽기" 버튼이 나타나고, 태깅하면 점검이 저장되는지
   - 버튼이 웹 화면의 하단 메뉴나 목록을 가리지 않는지 (`WebViewController.swift`의 `-96` 값으로 조정)
   - 출퇴근 화면의 위치 확인, 특이사항 보고의 사진 촬영이 되는지

Bundle ID `com.olbareum.worker`가 선택한 팀에서 등록되지 않으면, 팀에 맞는 값으로 바꿔 빌드합니다.
이 경우 `apple-app-site-association`의 `appIDs`도 같은 값(`<Team ID>.<Bundle ID>`)이어야 합니다.

## 웹 쪽 작업 (별도 PR)

Universal Links가 동작하려면 웹 서버에 인증 파일이 있어야 합니다.

1. `apple-app-site-association.template.json`의 `TEAMID`를 Apple Developer Team ID로 바꿉니다.
2. `https://www.olbareum.com/.well-known/apple-app-site-association` 주소로 제공합니다.
   - 파일 이름에 확장자가 없어야 하고, `Content-Type: application/json`으로 응답해야 합니다.
   - 리다이렉트 없이 200으로 응답해야 합니다. `olbareum.com`으로도 접속된다면 그 호스트에서도 같아야 합니다.
3. 배포 후 앱을 지웠다가 다시 설치해야 iOS가 인증 파일을 새로 받아 갑니다.

현재는 스티커 주소(`/guard/main/inspection-nfc`)만 앱으로 열리게 해 두었습니다. `/guard` 전체를 앱으로 열고 싶으면 `components`의 경로를 `/guard/*`로 넓히면 됩니다.

함께 고치면 좋은 웹 동작:

- 로그인되지 않은 상태로 스티커 주소에 들어오면 `?s=`가 버려져 로그인 후 다시 태깅해야 합니다(`guard-session-gate.tsx`, `guard/page.tsx`). 로그인 후 원래 주소로 돌아오게 하면 한 번에 끝납니다.
- 앱 안에서는 `window.OlbareumNative`(`{ platform: "ios", version, nfc }`)가 정의됩니다. 웹 화면에 직접 읽기 버튼을 넣고 싶을 때 이 값으로 분기할 수 있습니다.

## 알려진 제한

- **푸시 알림 없음**: 웹 푸시는 앱 안의 웹뷰에서 동작하지 않습니다. 필요하면 APNs 연동을 따로 만들어야 합니다.
- **오프라인 화면 없음**: 서비스 워커가 동작하지 않으므로, 연결 실패 시 앱이 자체 안내와 "다시 시도" 버튼을 보여줍니다.
- **NFC 쓰기 미지원**: 관리자용 "NFC 쓰기"는 구현하지 않았습니다.
- **위치 권한 안내가 두 번** 나올 수 있습니다(앱 권한, 웹사이트 권한).
- 앱을 켠 채 스티커에 대도 iOS는 알림을 띄웁니다. 알림을 누르거나 "NFC 태그 읽기" 버튼을 쓰면 됩니다.

## App Store 제출 메모

- 심사용 테스트 계정(근무자 이름·전화번호)과 NFC 태깅 시연 영상을 준비합니다.
- 심사 메모에 "iOS 웹에서는 NFC를 읽을 수 없어 순찰 점검에 앱이 필요함"과 "직원 전용이라 비공개(Unlisted) 배포를 신청함"을 적습니다.
- 인증서, 프로비저닝 프로파일은 저장소에 올리지 않습니다(`.gitignore` 참고).
