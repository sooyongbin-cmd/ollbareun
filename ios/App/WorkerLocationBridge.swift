import CoreLocation
import UIKit
import WebKit

final class WorkerLocationBridge: NSObject, WKScriptMessageHandlerWithReply, CLLocationManagerDelegate {
    private typealias Reply = (Any?, String?) -> Void

    private struct LocationRequest {
        let reply: Reply
        let highAccuracy: Bool
        let timeout: TimeInterval
        var timer: DispatchWorkItem?
    }

    private enum Permission: String {
        case granted, prompt, denied
    }

    private enum PositionError: Int {
        case permissionDenied = 1
        case unavailable = 2
        case timeout = 3

        var response: [String: Int] { ["error": rawValue] }
    }

    private static let messageName = "olbareumLocation"
    private let manager = CLLocationManager()
    private var requests: [UUID: LocationRequest] = [:]
    private var requestingLocation = false

    func install(in controller: WKUserContentController) {
        manager.delegate = self
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(cancelLocationRequests(_:)),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )
        controller.addScriptMessageHandler(self, contentWorld: .page, name: Self.messageName)
        controller.addUserScript(WKUserScript(
            source: Self.script,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              origin.protocol == "https", origin.host == "www.olbareum.com",
              origin.port == 0 || origin.port == 443 else {
            replyHandler(nil, "Untrusted location request")
            return
        }
        guard let body = message.body as? [String: Any] else {
            replyHandler(nil, "Invalid location request")
            return
        }

        switch body["action"] as? String {
        case "permission":
            replyHandler(permission.rawValue, nil)
        case "position":
            requestPosition(options: body, reply: replyHandler)
        default:
            replyHandler(nil, "Invalid location request")
        }
    }

    private var permission: Permission {
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: return .granted
        case .notDetermined: return .prompt
        default: return .denied
        }
    }

    private func requestPosition(options: [String: Any], reply: @escaping Reply) {
        guard UIApplication.shared.applicationState != .background else {
            reply(PositionError.unavailable.response, nil)
            return
        }

        let status = permission
        guard status != .denied else {
            reply(PositionError.permissionDenied.response, nil)
            return
        }

        let maximumAge = (options["maximumAge"] as? Double ?? 0) / 1000
        let highAccuracy = options["enableHighAccuracy"] as? Bool ?? false
        if status == .granted, maximumAge > 0, let location = manager.location,
           location.horizontalAccuracy >= 0, -location.timestamp.timeIntervalSinceNow <= maximumAge,
           !highAccuracy || manager.desiredAccuracy == kCLLocationAccuracyBest {
            reply(positionResponse(location), nil)
            return
        }

        let isFirstRequest = requests.isEmpty
        let timeoutMilliseconds = options["timeout"] as? Double ?? 30_000
        let timeout = timeoutMilliseconds.isFinite
            ? min(max(timeoutMilliseconds, 0), Double(UInt32.max)) / 1000 : 30
        requests[UUID()] = LocationRequest(reply: reply, highAccuracy: highAccuracy, timeout: timeout)
        if status == .granted {
            beginLocationRequest()
        } else if isFirstRequest {
            manager.requestWhenInUseAuthorization()
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard !requests.isEmpty else { return }
        switch permission {
        case .granted: beginLocationRequest()
        case .denied: finishRequests(with: PositionError.permissionDenied.response)
        case .prompt: break
        }
    }

    @objc private func cancelLocationRequests(_ notification: Notification) {
        guard !requests.isEmpty else { return }
        finishRequests(with: PositionError.unavailable.response)
    }

    private func beginLocationRequest() {
        // The position timeout starts after the user answers the authorization prompt.
        for (id, request) in requests where request.timer == nil {
            let timer = DispatchWorkItem { [weak self] in
                self?.expireRequest(id)
            }
            requests[id]?.timer = timer
            DispatchQueue.main.asyncAfter(deadline: .now() + request.timeout, execute: timer)
        }
        manager.desiredAccuracy = requests.values.contains(where: \.highAccuracy)
            ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters
        guard !requestingLocation else { return }
        requestingLocation = true
        manager.requestLocation()
    }

    private func expireRequest(_ id: UUID) {
        guard let request = requests.removeValue(forKey: id) else { return }
        if requests.isEmpty {
            manager.stopUpdatingLocation()
            requestingLocation = false
        }
        request.reply(PositionError.timeout.response, nil)
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last(where: { $0.horizontalAccuracy >= 0 }) else {
            finishRequests(with: PositionError.unavailable.response)
            return
        }
        finishRequests(with: positionResponse(location))
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let reason: PositionError = (error as? CLError)?.code == .denied ? .permissionDenied : .unavailable
        finishRequests(with: reason.response)
    }

    private func finishRequests(with response: [String: Any]) {
        let pending = requests.values
        requests.removeAll()
        requestingLocation = false
        manager.stopUpdatingLocation()
        for request in pending {
            request.timer?.cancel()
            request.reply(response, nil)
        }
    }

    private func positionResponse(_ location: CLLocation) -> [String: Any] {
        let coords: [String: Any] = [
            "latitude": location.coordinate.latitude,
            "longitude": location.coordinate.longitude,
            "accuracy": location.horizontalAccuracy,
            "altitude": location.verticalAccuracy >= 0 ? location.altitude as Any : NSNull(),
            "altitudeAccuracy": location.verticalAccuracy >= 0 ? location.verticalAccuracy as Any : NSNull(),
            "heading": location.course >= 0 ? location.course as Any : NSNull(),
            "speed": location.speed >= 0 ? location.speed as Any : NSNull()
        ]
        return ["position": ["coords": coords, "timestamp": location.timestamp.timeIntervalSince1970 * 1000]]
    }

    // Install before the hosted web app reads browser permissions or starts location tracking.
    private static let script = #"""
    (() => {
      if (location.origin !== "https://www.olbareum.com") return;
      const bridge = window.webkit.messageHandlers.olbareumLocation;
      const geolocation = navigator.geolocation;
      const permissions = navigator.permissions;
      const browserQuery = permissions?.query?.bind(permissions);
      const watches = new Map();
      let nextWatchId = 0;

      const query = async (descriptor) => {
        if (descriptor?.name === "geolocation") {
          return { state: await bridge.postMessage({ action: "permission" }) };
        }
        if (browserQuery) return browserQuery(descriptor);
        throw new TypeError("Unsupported permission");
      };
      if (permissions) {
        Object.defineProperty(permissions, "query", { value: query, configurable: true });
      } else {
        Object.defineProperty(navigator, "permissions", { value: { query }, configurable: true });
      }

      const positionError = (code) => ({
        code,
        message: {
          1: "Location permission denied",
          2: "Current position unavailable",
          3: "Location request timed out"
        }[code],
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3
      });
      const milliseconds = (value) => Math.min(Math.max(Number(value) || 0, 0), 4294967295);

      async function requestPosition(options) {
        try {
          return await bridge.postMessage({
            action: "position",
            enableHighAccuracy: Boolean(options?.enableHighAccuracy),
            maximumAge: milliseconds(options?.maximumAge),
            timeout: options?.timeout === undefined ? 30000 : milliseconds(options.timeout)
          });
        } catch {
          return { error: 2 };
        }
      }

      function getCurrentPosition(success, failure, options) {
        if (typeof success !== "function") throw new TypeError("A position callback is required");
        requestPosition(options).then(({ position, error }) => {
          if (position) success(position);
          else failure?.(positionError(error));
        });
      }

      // The attendance page watches while mounted. Request fresh fixes in the foreground
      // and discard any in-flight reply after clearWatch or navigation.
      function watchPosition(success, failure, options) {
        if (typeof success !== "function") throw new TypeError("A position callback is required");
        const id = ++nextWatchId;
        const schedule = () => watches.set(id, setTimeout(update, 4000));
        async function update() {
          if (document.hidden) {
            schedule();
            return;
          }
          const { position, error } = await requestPosition(options);
          if (!watches.has(id)) return;
          if (error === 1) watches.delete(id);
          else schedule();
          if (position) success(position);
          else failure?.(positionError(error));
        }
        watches.set(id, setTimeout(update, 0));
        return id;
      }

      function clearWatch(id) {
        clearTimeout(watches.get(id));
        watches.delete(id);
      }

      Object.defineProperties(geolocation, {
        getCurrentPosition: { value: getCurrentPosition, configurable: true },
        watchPosition: { value: watchPosition, configurable: true },
        clearWatch: { value: clearWatch, configurable: true }
      });
    })();
    """#
}
