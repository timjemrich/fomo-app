import UIKit
import Capacitor
import CoreLocation
import UserNotifications

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // iOS can start the app in the background when the phone crosses into or out of a venue. Picking the location work
        // back up here is what lets that happen with nobody opening FOMO.
        UNUserNotificationCenter.current().delegate = self
        FomoBackground.shared.start()
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        FomoBackground.shared.start()
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }

    // Apple hands the phone its notification address; pass it to the server.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        FomoBackground.shared.savePushToken(deviceToken.map { String(format: "%02x", $0) }.joined())
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("FOMO push registration failed: \(error.localizedDescription)")
    }

    // Show a notification even when FOMO is the app on screen.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}

// The web view, plus FOMO's own bridge so the screens can talk to the code below.
class FomoViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(FomoPlugin())
    }
}

// What the screens can ask the phone to do.
@objc(FomoPlugin)
public class FomoPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FomoPlugin"
    public let jsName = "Fomo"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAlways", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enablePush", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ]

    // The signed-in app hands over the server address, the public key and this phone's own key.
    @objc func configure(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), let key = call.getString("key"), let device = call.getString("device") else {
            call.reject("missing settings"); return
        }
        FomoBackground.shared.configure(url: url, key: key, device: device)
        FomoBackground.shared.status { call.resolve($0) }
    }

    @objc func status(_ call: CAPPluginCall) {
        FomoBackground.shared.status { call.resolve($0) }
    }

    @objc func requestAlways(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            FomoBackground.shared.requestAlways()
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { FomoBackground.shared.status { call.resolve($0) } }
        }
    }

    @objc func enablePush(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            DispatchQueue.main.async {
                if granted { UIApplication.shared.registerForRemoteNotifications() }
                FomoBackground.shared.status { call.resolve($0) }
            }
        }
    }

    // Signing out: stop reporting and forget this phone's key.
    @objc func forget(_ call: CAPPluginCall) {
        FomoBackground.shared.forget()
        call.resolve()
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }
}

// Arrival detection with the app closed.
// The phone watches the doorways of the nearest venues (iOS allows 20). Crossing one wakes FOMO for a moment; it then reports
// its position until the server says "here" (after three minutes) or "nothing nearby". Once here it goes quiet again and waits
// for the phone to leave. Positions are sent only to be compared with venue addresses; the server never stores them.
final class FomoBackground: NSObject, CLLocationManagerDelegate {
    static let shared = FomoBackground()

    private let manager = CLLocationManager()
    private let store = UserDefaults.standard
    private var tracking = false                 // reporting continuously while near a venue
    private var misses = 0                       // reports in a row with nothing nearby
    private var lastPing = Date.distantPast
    private var lastWatch: CLLocation?           // where the watched doorways were last chosen from
    private var busy = false

    private override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = 10
        manager.pausesLocationUpdatesAutomatically = false
    }

    private var base: String? { store.string(forKey: "fomo.url") }
    private var apiKey: String? { store.string(forKey: "fomo.key") }
    private var deviceKey: String? { store.string(forKey: "fomo.device") }
    private var always: Bool { manager.authorizationStatus == .authorizedAlways }
    private var allowed: Bool { always || manager.authorizationStatus == .authorizedWhenInUse }

    func configure(url: String, key: String, device: String) {
        store.set(url, forKey: "fomo.url"); store.set(key, forKey: "fomo.key"); store.set(device, forKey: "fomo.device")
        if let token = store.string(forKey: "fomo.push") { savePushToken(token) }
        start()
    }

    func forget() {
        if let device = deviceKey { call("device_forget", ["p_key": device]) { _ in } }
        ["fomo.url", "fomo.key", "fomo.device"].forEach { store.removeObject(forKey: $0) }
        stopTracking()
        manager.stopMonitoringSignificantLocationChanges()
        manager.monitoredRegions.filter { $0.identifier.hasPrefix("fomo.") }.forEach { manager.stopMonitoring(for: $0) }
    }

    // Safe to call any time: does nothing until the app has been configured and location is allowed.
    func start() {
        guard deviceKey != nil, allowed else { return }
        if always {
            manager.allowsBackgroundLocationUpdates = true
            manager.startMonitoringSignificantLocationChanges()
        }
        manager.requestLocation()
    }

    func requestAlways() {
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse: manager.requestAlwaysAuthorization()
        default: break
        }
    }

    func status(_ done: @escaping ([String: Any]) -> Void) {
        let location: String
        switch manager.authorizationStatus {
        case .authorizedAlways: location = "always"
        case .authorizedWhenInUse: location = "inuse"
        case .denied, .restricted: location = "denied"
        default: location = "unset"
        }
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let push: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral: push = "on"
            case .denied: push = "denied"
            default: push = "unset"
            }
            DispatchQueue.main.async { done(["location": location, "push": push, "native": true]) }
        }
    }

    func savePushToken(_ token: String) {
        store.set(token, forKey: "fomo.push")
        guard let device = deviceKey else { return }
        call("device_token", ["p_key": device, "p_token": token]) { _ in }
    }

    // MARK: location

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        start()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let here = locations.last, here.horizontalAccuracy >= 0, here.horizontalAccuracy < 150 else { return }
        if lastWatch == nil || here.distance(from: lastWatch!) > 400 { watch(around: here) }
        if Date().timeIntervalSince(lastPing) >= (tracking ? 35 : 15) { ping(here) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) { }

    func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        guard region.identifier.hasPrefix("fomo.") else { return }
        misses = 0
        startTracking()
    }

    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        guard region.identifier.hasPrefix("fomo.") else { return }
        manager.requestLocation()                // one report from outside is what takes me off the map
    }

    private func startTracking() {
        guard always, !tracking else { return }
        tracking = true
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
    }

    private func stopTracking() {
        guard tracking else { return }
        tracking = false
        manager.stopUpdatingLocation()
    }

    // Choose which doorways to watch: the 19 venues nearest to where the phone is now.
    private func watch(around here: CLLocation) {
        guard always, let device = deviceKey else { return }
        lastWatch = here
        call("device_venues", ["p_key": device, "p_lat": here.coordinate.latitude, "p_lng": here.coordinate.longitude]) { data in
            guard let data = data, let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return }
            DispatchQueue.main.async {
                self.manager.monitoredRegions.filter { $0.identifier.hasPrefix("fomo.") }.forEach { self.manager.stopMonitoring(for: $0) }
                for row in rows.prefix(19) {
                    guard let id = row["id"] as? String, let lat = row["lat"] as? Double, let lng = row["lng"] as? Double else { continue }
                    let region = CLCircularRegion(center: CLLocationCoordinate2D(latitude: lat, longitude: lng), radius: 110, identifier: "fomo." + id)
                    region.notifyOnEntry = true
                    region.notifyOnExit = true
                    self.manager.startMonitoring(for: region)
                }
            }
        }
    }

    // Tell the server where the phone is and act on the answer.
    private func ping(_ here: CLLocation) {
        guard let device = deviceKey, !busy else { return }
        busy = true
        lastPing = Date()
        call("device_ping", ["p_key": device, "p_lat": here.coordinate.latitude, "p_lng": here.coordinate.longitude]) { data in
            DispatchQueue.main.async {
                self.busy = false
                guard let data = data, let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
                if (answer["known"] as? Bool) == false { self.forget(); return }       // this phone's key was removed: stop
                switch answer["state"] as? String {
                case "waiting":
                    self.misses = 0
                    self.startTracking()                 // keep reporting until the three minutes are up
                case "here":
                    self.misses = 0
                    self.stopTracking()                  // counted; go quiet until the phone leaves
                default:
                    self.misses += 1
                    if self.misses >= 2 { self.stopTracking() }
                }
            }
        }
    }

    // MARK: network

    private func call(_ function: String, _ body: [String: Any], done: @escaping (Data?) -> Void) {
        guard let base = base, let key = apiKey, let url = URL(string: base + "/rest/v1/rpc/" + function) else { done(nil); return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(key, forHTTPHeaderField: "apikey")
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        // Ask iOS for a little time in case the app was woken in the background just for this.
        var task = UIBackgroundTaskIdentifier.invalid
        task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task); task = .invalid }
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let ok = (response as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } ?? false
            done(ok ? data : nil)
            DispatchQueue.main.async { if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid } }
        }.resume()
    }
}
