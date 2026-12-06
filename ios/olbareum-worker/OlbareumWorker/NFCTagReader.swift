import CoreNFC
import Foundation

/// 태그에서 읽은 NDEF 레코드 한 건. 웹의 Web NFC 레코드 모양에 맞춰 전달한다.
struct NFCRecord {
    /// "url" 또는 "text"
    let recordType: String
    let text: String
    let lang: String?
}

/// Core NFC로 NDEF 태그를 한 번 읽는다.
final class NFCTagReader: NSObject, NFCNDEFReaderSessionDelegate {
    enum Outcome {
        case records([NFCRecord])
        /// 사용자가 닫았거나 시간이 지나 끝난 경우. 오류로 알리지 않는다.
        case cancelled
        case failed(String)
    }

    static var isAvailable: Bool {
        NFCNDEFReaderSession.readingAvailable
    }

    private var session: NFCNDEFReaderSession?
    private var completion: ((Outcome) -> Void)?

    var isReading: Bool {
        session != nil
    }

    func begin(completion: @escaping (Outcome) -> Void) {
        guard Self.isAvailable else {
            completion(.failed("이 기기에서는 NFC 태그 읽기를 사용할 수 없습니다."))
            return
        }
        guard session == nil else {
            return
        }

        self.completion = completion
        let session = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: true)
        session.alertMessage = "휴대폰 윗부분을 NFC 스티커에 가까이 대주세요."
        self.session = session
        session.begin()
    }

    // MARK: - NFCNDEFReaderSessionDelegate

    func readerSessionDidBecomeActive(_ session: NFCNDEFReaderSession) {}

    func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {
        let records = messages.flatMap { $0.records }.compactMap { Self.record(from: $0) }
        if records.isEmpty {
            finish(.failed("NFC 태그 내용을 읽을 수 없습니다."))
        } else {
            session.alertMessage = "NFC 태그를 읽었습니다."
            finish(.records(records))
        }
    }

    func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
        self.session = nil

        guard let readerError = error as? NFCReaderError else {
            finish(.failed(error.localizedDescription))
            return
        }

        switch readerError.code {
        case .readerSessionInvalidationErrorFirstNDEFTagRead,
             .readerSessionInvalidationErrorUserCanceled,
             .readerSessionInvalidationErrorSessionTimeout,
             .readerSessionInvalidationErrorSystemIsBusy:
            finish(.cancelled)
        default:
            finish(.failed(readerError.localizedDescription))
        }
    }

    // MARK: - Private

    /// 결과는 세션당 한 번만 전달한다. 읽기에 성공한 뒤 오는 세션 종료 알림은 무시된다.
    private func finish(_ outcome: Outcome) {
        guard let completion else {
            return
        }
        self.completion = nil
        completion(outcome)
    }

    private static func record(from payload: NFCNDEFPayload) -> NFCRecord? {
        switch payload.typeNameFormat {
        case .nfcWellKnown:
            if let url = payload.wellKnownTypeURIPayload() {
                return NFCRecord(recordType: "url", text: url.absoluteString, lang: nil)
            }
            let (text, locale) = payload.wellKnownTypeTextPayload()
            if let text {
                return NFCRecord(recordType: "text", text: text, lang: locale?.identifier)
            }
            return nil
        case .absoluteURI:
            // 절대 URI 형식은 주소가 payload가 아니라 type 필드에 들어 있다.
            guard let text = String(data: payload.type, encoding: .utf8), !text.isEmpty else {
                return nil
            }
            return NFCRecord(recordType: "url", text: text, lang: nil)
        default:
            return nil
        }
    }
}
