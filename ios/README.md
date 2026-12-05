# 올바름 근무자 iOS 및 TestFlight

[OlbareumWorker.xcodeproj](OlbareumWorker.xcodeproj)를 Xcode 26 이상에서 엽니다. 공유 스킴은 `OlbareumWorker`, 번들 ID는 `com.olbareum.worker`, 최초 버전과 빌드는 `1.0.0 (1)`입니다. 최소 대상은 iOS 15이며, NFC는 Core NFC를 지원하는 실물 iPhone에서 테스트합니다. Xcode가 Swift Package Manager로 Capacitor 8.6.2를 내려받습니다.

앱은 운영 근무자 웹앱 `https://www.olbareum.com/guard`를 열어 기존 로그인과 업무 API를 사용합니다. 점검 화면의 **NFC 태그 읽기**를 누르면 iPhone에서 NDEF URL·텍스트 태그를 읽고 기존 점검 저장 및 중복 처리 흐름으로 전달합니다. 근무자 홈의 **알림 켜기**로 APNs를 등록하며, 교육 알림을 누르면 안전교육 화면이 열립니다.

## 서버 준비

1. [APNs 등록 마이그레이션](../supabase/migrations/20261202033234_register_worker_apns_subscription.sql)을 대상 Supabase에 적용한 뒤 이 작업의 Next.js 변경을 `www.olbareum.com`에 배포합니다.
2. Apple Developer에서 팀의 App ID `com.olbareum.worker`에 **Near Field Communication Tag Reading** 및 **Push Notifications**를 켭니다. 배포 프로비저닝 프로파일에 두 권한이 반영되었는지 확인합니다.
3. 운영 Next.js 서버에 `APNS_TEAM_ID`, `APNS_KEY_ID`, `APNS_PRIVATE_KEY`를 설정합니다. 개인 키는 APNs용 `.p8`의 PEM 내용입니다. Debug는 개발 APNs, Release와 TestFlight는 운영 APNs를 사용합니다. APNs 키의 허용 환경과 앱 범위를 이에 맞춥니다. 번들 ID를 변경한 경우 서버의 `APNS_BUNDLE_ID`도 설정합니다.
4. 기존 교육 독려 발송에서 관리자 수동 발송, 출근 후 예약 발송, 월말 예약 발송이 iOS 토큰을 사용합니다. 현재 구독 정책은 직원당 활성 기기 한 대를 전제로 합니다. iOS 등록은 그 직원의 기존 구독을 교체하며 로그아웃은 기존 API로 구독을 해제합니다.

## 서명 및 업로드

1. Xcode의 **Signing & Capabilities**에서 조직 Team을 선택하고 **Automatically manage signing**을 설정합니다. App Store Connect에 같은 번들 ID로 iOS 앱 레코드를 준비합니다.
2. 스킴 `OlbareumWorker`와 **Any iOS Device**를 선택하고 **Product → Archive**를 실행합니다. 다시 업로드할 때는 빌드 번호를 올립니다.
3. Organizer에서 **Distribute App → TestFlight Internal Only**로 내부 테스트 빌드를 업로드합니다. 같은 빌드를 외부 테스트에도 사용할 계획이면 **App Store Connect**로 업로드합니다.
4. App Store Connect에서 빌드 처리를 확인하고 필요한 수출 규정 및 베타 테스트 정보를 입력한 뒤 테스트 그룹에 추가합니다.

CLI로 서명된 Release 아카이브를 만들려면 저장소 루트에서 다음을 실행합니다. `APPLE_TEAM_ID`에는 조직의 Team ID를 설정합니다.

```sh
xcodebuild -project ios/OlbareumWorker.xcodeproj \
  -scheme OlbareumWorker -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath ios/build/OlbareumWorker.xcarchive \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$APPLE_TEAM_ID" archive
```

## 실물 iPhone 검증

- 회사 테스트 계정으로 로그인하고 기존 NFC 태그를 읽어 점검 기록 1건이 저장되는지 확인합니다. 같은 태그 재스캔, 스캔 취소, 다른 현장 태그도 확인합니다.
- 알림을 허용한 뒤 관리자 교육 독려를 보내 앱 실행 중과 백그라운드에서 수신을 확인합니다. 알림을 누르면 안전교육 화면이 열리는지, 로그아웃 후에는 새 알림이 발송되지 않는지 확인합니다.
- 앱을 종료한 뒤 알림을 눌러 시작하는 경우와 알림 권한을 거부했다가 설정에서 허용하는 경우를 테스트합니다.
- 운영 사이트 연결 실패 시 앱의 재시도 화면에서 다시 접속할 수 있는지 확인합니다.

[Apple 빌드 업로드 안내](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds) · [Core NFC 샘플](https://developer.apple.com/documentation/corenfc/building-an-nfc-tag-reader-app)
