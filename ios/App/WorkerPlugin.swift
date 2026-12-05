import AVFoundation
import Capacitor
import CoreNFC
import Speech
import UIKit
import UserNotifications

@objc(WorkerPlugin)
final class WorkerPlugin: CAPPlugin, CAPBridgedPlugin, NFCNDEFReaderSessionDelegate {
    let identifier = "WorkerPlugin"
    let jsName = "OlbareumWorker"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scanTag", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notificationPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "registerNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumeEducationTap", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startSpeechRecognition", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopSpeechRecognition", returnType: CAPPluginReturnPromise)
    ]

    private var reader: NFCNDEFReaderSession?
    private var scanCall: CAPPluginCall?
    private var registrationCall: CAPPluginCall?
    private var educationTap = false
    private var speechSession: WorkerSpeechSession?

    private func onWorkerPage(_ call: CAPPluginCall, perform: @escaping () -> Void) {
        DispatchQueue.main.async {
            guard let url = self.bridge?.webView?.url,
                  url.scheme == "https", url.host == "www.olbareum.com",
                  url.port == nil || url.port == 443,
                  url.path == "/guard" || url.path.hasPrefix("/guard/") else {
                call.reject("근무자 화면에서만 사용할 수 있습니다.")
                return
            }
            perform()
        }
    }

    @objc func scanTag(_ call: CAPPluginCall) {
        onWorkerPage(call) {
            guard NFCNDEFReaderSession.readingAvailable else {
                call.reject("이 기기에서는 NFC 태그를 읽을 수 없습니다.")
                return
            }
            guard self.reader == nil else {
                call.reject("이미 NFC 태그를 읽는 중입니다.")
                return
            }

            let session = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: true)
            session.alertMessage = "아이폰 위쪽을 점검용 NFC 태그에 가까이 대세요."
            self.scanCall = call
            self.reader = session
            session.begin()
        }
    }

    func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {
        guard session === reader else { return }
        let values = messages.flatMap { message in
            message.records.compactMap { record -> String? in
                if let url = record.wellKnownTypeURIPayload() { return url.absoluteString }
                return record.wellKnownTypeTextPayload().0
            }
        }
        scanCall?.resolve(["records": values])
        scanCall = nil
    }

    func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
        guard session === reader else { return }
        if let nfcError = error as? NFCReaderError,
           nfcError.code == .readerSessionInvalidationErrorUserCanceled {
            scanCall?.resolve(["records": [], "cancelled": true])
        } else {
            scanCall?.reject("NFC 태그를 읽지 못했습니다. 다시 시도해 주세요.")
        }
        scanCall = nil
        reader = nil
    }

    @objc func notificationPermission(_ call: CAPPluginCall) {
        onWorkerPage(call) {
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                let status: String
                switch settings.authorizationStatus {
                case .authorized, .provisional, .ephemeral: status = "granted"
                case .notDetermined: status = "prompt"
                default: status = "denied"
                }
                call.resolve(["status": status])
            }
        }
    }

    @objc func registerNotifications(_ call: CAPPluginCall) {
        onWorkerPage(call) {
            guard self.registrationCall == nil else {
                call.reject("이미 알림을 연결하는 중입니다.")
                return
            }
            self.registrationCall = call
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                DispatchQueue.main.async {
                    guard granted else {
                        self.finishRegistration(token: nil)
                        return
                    }
                    UIApplication.shared.registerForRemoteNotifications()
                    DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
                        guard self.registrationCall === call else { return }
                        self.finishRegistration(token: nil)
                    }
                }
            }
        }
    }

    func finishRegistration(token: Data?) {
        guard let call = registrationCall else { return }
        registrationCall = nil
        guard let token, let environment = Bundle.main.infoDictionary?["APNSEnvironment"] as? String else {
            call.reject("알림을 연결하지 못했습니다. 아이폰 설정과 인터넷 연결을 확인해 주세요.")
            return
        }
        call.resolve([
            "token": token.map { String(format: "%02x", $0) }.joined(),
            "environment": environment
        ])
    }

    func openEducation() {
        educationTap = true
        notifyListeners("educationTap", data: [:])
    }

    @objc func consumeEducationTap(_ call: CAPPluginCall) {
        onWorkerPage(call) {
            call.resolve(["opened": self.educationTap])
            self.educationTap = false
        }
    }

    @objc func startSpeechRecognition(_ call: CAPPluginCall) {
        onWorkerPage(call) {
            guard let id = call.getString("sessionId"), !id.isEmpty else {
                call.reject("음성 입력을 시작하지 못했습니다.")
                return
            }
            guard self.bridge?.webView?.url?.path == "/guard/main/special-remarks" else {
                call.reject("특이사항 화면에서만 음성 입력을 사용할 수 있습니다.")
                return
            }
            guard self.speechSession == nil else {
                call.reject("이미 음성 입력 중입니다.")
                return
            }

            let session = WorkerSpeechSession(id: id, call: call)
            self.speechSession = session
            self.authorizeSpeech(session)
        }
    }

    @objc func stopSpeechRecognition(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let session = self.speechSession, session.id == call.getString("sessionId") {
                self.finishSpeechRecognition(session)
            }
            call.resolve()
        }
    }

    func interruptSpeechRecognition() {
        if let session = speechSession {
            finishSpeechRecognition(session, error: "음성 입력이 중단되었습니다. 다시 시도해 주세요.")
        }
    }

    private func authorizeSpeech(_ session: WorkerSpeechSession) {
        SFSpeechRecognizer.requestAuthorization { status in
            DispatchQueue.main.async {
                guard self.speechSession === session else { return }
                guard status == .authorized else {
                    self.finishSpeechRecognition(session, error: "iPhone 설정에서 올바름 근무자의 음성 인식을 허용해 주세요.")
                    return
                }
                let onMicrophonePermission: (Bool) -> Void = { granted in
                    DispatchQueue.main.async {
                        guard self.speechSession === session else { return }
                        guard granted else {
                            self.finishSpeechRecognition(session, error: "iPhone 설정에서 올바름 근무자의 마이크를 허용해 주세요.")
                            return
                        }
                        self.beginSpeechRecognition(session)
                    }
                }
                if #available(iOS 17.0, *) {
                    AVAudioApplication.requestRecordPermission(completionHandler: onMicrophonePermission)
                } else {
                    AVAudioSession.sharedInstance().requestRecordPermission(onMicrophonePermission)
                }
            }
        }
    }

    private func beginSpeechRecognition(_ session: WorkerSpeechSession) {
        guard UIApplication.shared.applicationState != .background,
              bridge?.webView?.url?.path == "/guard/main/special-remarks" else {
            finishSpeechRecognition(session, error: "특이사항 화면을 열고 음성 입력을 다시 시도해 주세요.")
            return
        }
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR")), recognizer.isAvailable else {
            finishSpeechRecognition(session, error: "한국어 음성 인식 서비스를 사용할 수 없습니다. 인터넷 연결을 확인해 주세요.")
            return
        }
        let audio = AVAudioSession.sharedInstance()
        do {
            session.previousAudioSettings = (audio.category, audio.mode, audio.categoryOptions)
            try audio.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .mixWithOthers])
            try audio.setActive(true)

            let engine = AVAudioEngine()
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.channelCount > 0, format.sampleRate > 0 else {
                finishSpeechRecognition(session, error: "마이크 입력을 사용할 수 없습니다.")
                return
            }

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            request.taskHint = .dictation
            request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                request.append(buffer)
            }
            session.engine = engine
            session.recognizer = recognizer
            session.request = request
            session.task = recognizer.recognitionTask(with: request) { result, error in
                DispatchQueue.main.async {
                    guard self.speechSession === session else { return }
                    if let result {
                        session.transcript = result.bestTranscription.formattedString
                        if result.isFinal {
                            self.finishSpeechRecognition(session)
                            return
                        }
                        self.notifyListeners("speechResult", data: ["sessionId": session.id, "transcript": session.transcript])
                    }
                    if error != nil {
                        self.finishSpeechRecognition(session, error: "음성을 인식하지 못했습니다. 다시 시도해 주세요.")
                    }
                }
            }
            engine.prepare()
            try engine.start()
            let timeout = DispatchWorkItem { [weak self, weak session] in
                guard let self, let session else { return }
                self.finishSpeechRecognition(session)
            }
            session.timeout = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 55, execute: timeout)
        } catch {
            finishSpeechRecognition(session, error: "마이크를 시작하지 못했습니다. 다시 시도해 주세요.")
        }
    }

    private func finishSpeechRecognition(_ session: WorkerSpeechSession, error: String? = nil) {
        guard speechSession === session else { return }
        speechSession = nil
        session.timeout?.cancel()
        if let engine = session.engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
        }
        session.request?.endAudio()
        session.task?.cancel()
        session.task = nil
        if let (category, mode, options) = session.previousAudioSettings {
            let audio = AVAudioSession.sharedInstance()
            try? audio.setActive(false, options: .notifyOthersOnDeactivation)
            try? audio.setCategory(category, mode: mode, options: options)
        }
        if let error {
            session.call.reject(error)
        } else {
            session.call.resolve(["transcript": session.transcript])
        }
    }
}

private final class WorkerSpeechSession {
    let id: String
    let call: CAPPluginCall
    var transcript = ""
    var engine: AVAudioEngine?
    var recognizer: SFSpeechRecognizer?
    var request: SFSpeechAudioBufferRecognitionRequest?
    var task: SFSpeechRecognitionTask?
    var timeout: DispatchWorkItem?
    var previousAudioSettings: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

    init(id: String, call: CAPPluginCall) {
        self.id = id
        self.call = call
    }
}
