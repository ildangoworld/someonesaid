import Photos
import SwiftUI
import UIKit
import UserNotifications
import WebKit
import WidgetKit

struct CommunityWebView: UIViewRepresentable {
    let origin: URL
    let page: URL
    let reload: UUID
    let foregroundAt: Date
    let morningRoute: UUID?
    let reportFailure: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(origin: origin) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController.add(context.coordinator, name: "haruShare")
        configuration.userContentController.add(context.coordinator, name: "haruShareCard")
        configuration.userContentController.add(context.coordinator, name: "haruSave")
        configuration.userContentController.add(context.coordinator, name: "haruBookmark")
        configuration.userContentController.add(context.coordinator, name: "haruMorningReminder")
        configuration.userContentController.add(context.coordinator, name: "haruMorningBackup")
        configuration.userContentController.add(context.coordinator, name: "haruMorningWidget")
        configuration.userContentController.add(context.coordinator, name: "haruTimePicker")
        configuration.ignoresViewportScaleLimits = false
        configuration.userContentController.addUserScript(WKUserScript(
            source: "window.haruLaunchStarted = \(Int(Date().timeIntervalSince1970 * 1000));",
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        configuration.userContentController.addUserScript(WKUserScript(
            source: """
            const viewport = document.querySelector('meta[name="viewport"]');
            if (viewport) viewport.content += ',maximum-scale=1,user-scalable=no';
            """,
            injectionTime: .atDocumentEnd, forMainFrameOnly: true
        ))
        let browser = HaruSafeAreaWebView(frame: .zero, configuration: configuration)
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.navigationDelegate = context.coordinator
        browser.scrollView.bounces = false
        browser.scrollView.bouncesZoom = false
        browser.scrollView.minimumZoomScale = 1
        browser.scrollView.maximumZoomScale = 1
        browser.scrollView.pinchGestureRecognizer?.isEnabled = false
        browser.isOpaque = false
        browser.backgroundColor = .clear
        return browser
    }

    func updateUIView(_ browser: WKWebView, context: Context) {
        let coordinator = context.coordinator
        coordinator.origin = origin
        coordinator.reportFailure = reportFailure
        coordinator.syncWidgetScraps(browser)
        coordinator.foregroundAt = foregroundAt
        coordinator.morningRoute = morningRoute
        guard coordinator.requestedPage != page || coordinator.reload != reload else {
            coordinator.syncForeground(browser)
            coordinator.syncMorningRoute(browser)
            return
        }
        coordinator.loaded = false
        coordinator.requestedPage = page
        coordinator.reload = reload
        browser.load(URLRequest(url: page, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10))
    }

    static func dismantleUIView(_ browser: WKWebView, coordinator: Coordinator) {
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruShare")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruShareCard")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruSave")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruBookmark")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruMorningReminder")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruMorningBackup")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruMorningWidget")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruTimePicker")
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler, UIDocumentPickerDelegate {
        var origin: URL
        var reportFailure: ((Bool) -> Void)?
        var requestedPage: URL?
        var reload: UUID?
        var foregroundAt: Date?
        var morningRoute: UUID?
        private var deliveredMorningRoute: UUID?
        var loaded = false
        private var deliveredForeground: Date?

        init(origin: URL) { self.origin = origin }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = action.request.url else {
                decisionHandler(.cancel)
                return
            }
            guard ServerAddress.contains(url, origin: origin) else {
                decisionHandler(.cancel)
                if action.navigationType == .linkActivated,
                   action.sourceFrame.isMainFrame,
                   ["https", "http"].contains(url.scheme?.lowercased() ?? "") {
                    UIApplication.shared.open(url)
                } else if action.targetFrame?.isMainFrame == true, webView.url == nil {
                    reportFailure?(true)
                }
                return
            }
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                webView.load(action.request)
            } else {
                decisionHandler(.allow)
            }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor response: WKNavigationResponse,
            decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
        ) {
            if response.isForMainFrame {
                guard let url = response.response.url, ServerAddress.contains(url, origin: origin) else {
                    decisionHandler(.cancel)
                    reportFailure?(true)
                    return
                }
                if let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
                    decisionHandler(.cancel)
                    reportFailure?(true)
                    return
                }
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            loaded = false
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            loaded = true
            deliveredForeground = nil
            syncForeground(webView)
            syncMorningRoute(webView)
            if let reader = webView as? HaruSafeAreaWebView {
                reader.syncSafeArea()
                reader.syncKeyboardInset(force: true)
            }
            syncWidgetScraps(webView)
            reportFailure?(false)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            failure(error)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failure(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            reportFailure?(true)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame,
                  let sender = message.frameInfo.request.url,
                  ServerAddress.contains(sender, origin: origin) else { return }
            if message.name == "haruTimePicker" {
                guard let selection = message.body as? [String: String],
                      let id = selection["id"], ["morning-wake", "morning-reminder-time"].contains(id),
                      let time = selection["time"], time.range(of: #"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"#, options: .regularExpression) != nil,
                      let browser = message.webView,
                      let presenter = browser.window?.rootViewController,
                      presenter.presentedViewController == nil else { return }
                let digits = time.split(separator: ":").compactMap { Int($0) }
                guard digits.count == 2 else { return }
                let picker = HaruTimePicker(hour: digits[0], minute: digits[1]) { [weak self, weak browser] value in
                    guard let self, let browser, let url = browser.url,
                          ServerAddress.contains(url, origin: self.origin) else { return }
                    browser.evaluateJavaScript(
                        "window.dispatchEvent(new CustomEvent('haru:time-picker',{detail:{id:'\(id)',time:'\(value)'}}))",
                        completionHandler: nil
                    )
                }
                presenter.present(picker, animated: true)
                return
            }
            if message.name == "haruMorningWidget" {
                guard let payload = message.body as? String,
                      let data = payload.data(using: .utf8),
                      MorningWidgetSnapshot.decode(data) != nil else { return }
                let defaults = DailyQuotes.defaults
                guard defaults.data(forKey: HaruWidgetIdentity.morningSnapshot) != data else { return }
                defaults.set(data, forKey: HaruWidgetIdentity.morningSnapshot)
                for kind in HaruWidgetIdentity.morningKinds {
                    WidgetCenter.shared.reloadTimelines(ofKind: kind)
                }
                return
            }
            if message.name == "haruMorningBackup" {
                if let source = message.body as? String, let browser = message.webView {
                    exportMorningBackup(source, from: browser)
                }
                return
            }
            if message.name == "haruMorningReminder" {
                guard let change = message.body as? [String: Any],
                      let id = change["id"] as? String, id == HaruAppDelegate.morningReminderID,
                      let browser = message.webView else { return }
                Self.morningReminder.update(change["date"], count: change["count"] as? Int, daily: change["daily"] as? Bool == true) { [weak self, weak browser] status in
                    guard let self, let browser, let documentURL = browser.url,
                          ServerAddress.contains(documentURL, origin: self.origin) else { return }
                    browser.evaluateJavaScript(
                        "window.dispatchEvent(new CustomEvent('haru:morning-reminder',{detail:{id:'\(id)',status:'\(status)'}}))",
                        completionHandler: nil
                    )
                }
                return
            }
            if message.name == "haruBookmark" {
                guard let change = message.body as? [String: Any],
                      let id = change["id"] as? String, Quote.isValidID(id),
                      let bookmarked = change["bookmarked"] as? Bool else { return }
                updateWidgetBookmark(id: id, bookmarked: bookmarked)
                return
            }
            let card = message.body as? [String: String]
            guard let payload = (message.body as? String) ?? card?["payload"], payload.utf8.count <= 5_000_000,
                  let data = Data(base64Encoded: payload), let image = UIImage(data: data),
                  let browser = message.webView,
                  let root = browser.window?.rootViewController else { return }
            var presenter = root
            while let presented = presenter.presentedViewController { presenter = presented }
            guard !(presenter is UIActivityViewController) else { return }
            if message.name == "haruSave" {
                Task { @MainActor in
                    let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
                    let text: String
                    if status == .authorized || status == .limited {
                        do {
                            try await PHPhotoLibrary.shared().performChanges {
                                let asset = PHAssetCreationRequest.forAsset()
                                asset.addResource(with: .photo, data: data, options: nil)
                            }
                            text = "사진에 저장했어요."
                        } catch {
                            text = "사진을 저장하지 못했어요."
                        }
                    } else {
                        text = "설정에서 사진 추가를 허용해 주세요."
                    }
                    guard presenter.presentedViewController == nil, presenter.view.window != nil else { return }
                    let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
                    alert.addAction(UIAlertAction(title: "확인", style: .default))
                    presenter.present(alert, animated: true)
                }
                return
            }
            var items: [Any] = [image]
            if message.name == "haruShareCard", let text = card?["text"], text.utf8.count <= 1024 {
                items.append(text)
            }
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = browser
            sheet.popoverPresentationController?.sourceRect = CGRect(
                x: browser.bounds.midX, y: browser.bounds.midY, width: 1, height: 1
            )
            presenter.present(sheet, animated: true)
        }

        private weak var backupBrowser: WKWebView?
        private var backupDirectory: URL?

        private func exportMorningBackup(_ source: String, from browser: WKWebView) {
            guard source.utf8.count <= 1_000_000, backupDirectory == nil,
                  var presenter = browser.window?.rootViewController else { return }
            while let presented = presenter.presentedViewController { presenter = presented }
            guard !(presenter is UIDocumentPickerViewController) else { return }
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                let file = directory.appendingPathComponent("someonesaid-morning-\(Date().formatted(.iso8601.year().month().day())).json")
                try Data(source.utf8).write(to: file, options: .atomic)
                backupDirectory = directory
                backupBrowser = browser
                let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
                picker.delegate = self
                presenter.present(picker, animated: true)
            } catch {
                try? FileManager.default.removeItem(at: directory)
                reportBackup("error", to: browser)
            }
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            if let browser = backupBrowser { reportBackup(urls.isEmpty ? "error" : "saved", to: browser) }
            clearBackupExport()
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            clearBackupExport()
        }

        private func clearBackupExport() {
            if let directory = backupDirectory { try? FileManager.default.removeItem(at: directory) }
            backupDirectory = nil
            backupBrowser = nil
        }

        private func reportBackup(_ status: String, to browser: WKWebView) {
            guard let url = browser.url, ServerAddress.contains(url, origin: origin) else { return }
            browser.evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('haru:morning-backup',{detail:{status:'\(status)'}}))",
                completionHandler: nil
            )
        }

        private static let morningReminder = MorningReminder()

        func syncForeground(_ browser: WKWebView) {
            guard loaded, let foregroundAt, foregroundAt != deliveredForeground,
                  let documentURL = browser.url, ServerAddress.contains(documentURL, origin: origin) else { return }
            deliveredForeground = foregroundAt
            let time = Int(foregroundAt.timeIntervalSince1970 * 1000)
            browser.evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('haru:foreground',{detail:{at:\(time)}}))",
                completionHandler: nil
            )
        }

        func syncMorningRoute(_ browser: WKWebView) {
            guard loaded, let morningRoute, morningRoute != deliveredMorningRoute,
                  let documentURL = browser.url, ServerAddress.contains(documentURL, origin: origin) else { return }
            deliveredMorningRoute = morningRoute
            browser.evaluateJavaScript("window.dispatchEvent(new Event('haru:open-morning'))", completionHandler: nil)
        }

        private func updateWidgetBookmark(id: String, bookmarked: Bool) {
            let defaults = DailyQuotes.defaults
            let history = defaults.stringArray(forKey: HaruWidgetIdentity.scrapHistory) ?? []
            if !bookmarked {
                let pending = defaults.stringArray(forKey: HaruWidgetIdentity.pendingScraps) ?? []
                defaults.set(pending.filter { $0 != id }, forKey: HaruWidgetIdentity.pendingScraps)
            }
            guard history.contains(id) != bookmarked else { return }
            let updated = bookmarked ? [id] + history : history.filter { $0 != id }
            defaults.set(updated, forKey: HaruWidgetIdentity.scrapHistory)
            WidgetCenter.shared.reloadTimelines(ofKind: HaruWidgetIdentity.kind)
        }

        func syncWidgetScraps(_ browser: WKWebView) {
            guard let documentURL = browser.url, ServerAddress.contains(documentURL, origin: origin) else { return }
            let scraps = DailyQuotes.defaults.stringArray(forKey: HaruWidgetIdentity.pendingScraps) ?? []
            for id in scraps where id.range(of: "^[A-Za-z0-9_-]{1,100}$", options: .regularExpression) != nil {
                let bookmarked = (DailyQuotes.defaults.stringArray(forKey: HaruWidgetIdentity.scrapHistory) ?? []).contains(id)
                let fallback = bookmarked ? "window.haruSaveFromWidget?.('\(id)')" : "false"
                browser.evaluateJavaScript("window.haruSetWidgetBookmark?.('\(id)', \(bookmarked)) ?? \(fallback)") { result, _ in
                    guard result as? Bool == true else { return }
                    let defaults = DailyQuotes.defaults
                    let history = defaults.stringArray(forKey: HaruWidgetIdentity.scrapHistory) ?? []
                    guard history.contains(id) == bookmarked else { return }
                    let current = defaults.stringArray(forKey: HaruWidgetIdentity.pendingScraps) ?? []
                    defaults.set(current.filter { $0 != id }, forKey: HaruWidgetIdentity.pendingScraps)
                }
            }
        }

        private func failure(_ error: Error) {
            guard (error as? URLError)?.code != .cancelled else { return }
            loaded = false
            reportFailure?(true)
        }
    }
}

@MainActor
private final class MorningReminder {
    private var operation: Task<Void, Never>?

    func update(_ rawDate: Any?, count: Int?, daily: Bool, report: @escaping (String) -> Void) {
        let date: Date?
        if rawDate is NSNull {
            date = nil
        } else {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            guard let value = rawDate as? String, value.utf8.count <= 40,
                  let parsed = formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value),
                  parsed > Date() else {
                report("error")
                return
            }
            date = parsed
        }

        let previous = operation
        previous?.cancel()
        operation = Task {
            await previous?.value
            guard !Task.isCancelled else { return }
            let center = UNUserNotificationCenter.current()
            let id = HaruAppDelegate.morningReminderID
            center.removePendingNotificationRequests(withIdentifiers: [id])
            center.removeDeliveredNotifications(withIdentifiers: [id])
            guard let date else {
                report("cancelled")
                return
            }

            do {
                let allowed = try await center.requestAuthorization(options: [.alert, .sound])
                guard !Task.isCancelled else { return }
                guard allowed else {
                    report("denied")
                    return
                }
                let interval = date.timeIntervalSinceNow
                guard interval > 0 else {
                    report("error")
                    return
                }
                let content = UNMutableNotificationContent()
                content.title = "오늘 할 일 알림"
                if let count, count > 0 {
                    content.body = "오늘 할 일이 \(count)개 있어요."
                } else {
                    content.body = "오늘 할 일을 확인할 시간이에요."
                }
                content.sound = .default
                let trigger: UNNotificationTrigger
                if daily {
                    let time = Calendar.current.dateComponents([.hour, .minute], from: date)
                    trigger = UNCalendarNotificationTrigger(dateMatching: time, repeats: true)
                } else {
                    trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, interval), repeats: false)
                }
                try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
                if !Task.isCancelled { report("scheduled") }
            } catch {
                if !Task.isCancelled { report("error") }
            }
        }
    }
}

@MainActor
private final class HaruTimePicker: UIViewController, UIAdaptivePresentationControllerDelegate {
    private let picker = UIDatePicker()
    private var onSelection: ((String) -> Void)?

    init(hour: Int, minute: Int, onSelection: @escaping (String) -> Void) {
        self.onSelection = onSelection
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .pageSheet
        picker.datePickerMode = .time
        picker.preferredDatePickerStyle = .wheels
        picker.date = Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: Date()) ?? Date()
        if let sheet = sheetPresentationController {
            sheet.detents = [.custom { _ in 280 }]
            sheet.prefersGrabberVisible = true
        }
        presentationController?.delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let doneButton = UIButton(type: .custom)
        doneButton.setTitle("완료", for: .normal)
        doneButton.setTitleColor(.label, for: .normal)
        doneButton.setTitleColor(.secondaryLabel, for: .highlighted)
        doneButton.titleLabel?.font = .preferredFont(forTextStyle: .subheadline)
        doneButton.titleLabel?.adjustsFontForContentSizeCategory = true
        doneButton.addTarget(self, action: #selector(done), for: .touchUpInside)

        picker.translatesAutoresizingMaskIntoConstraints = false
        doneButton.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(picker)
        view.addSubview(doneButton)

        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            picker.topAnchor.constraint(equalTo: doneButton.bottomAnchor),
            picker.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor, constant: 16),
            picker.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor, constant: -16),
            picker.bottomAnchor.constraint(equalTo: safeArea.bottomAnchor, constant: -12),
            doneButton.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor, constant: -20),
            doneButton.topAnchor.constraint(equalTo: safeArea.topAnchor, constant: 8),
            doneButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 52),
            doneButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
    }

    @objc private func done() {
        saveSelection()
        dismiss(animated: true)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        saveSelection()
    }

    private func saveSelection() {
        let time = Calendar.current.dateComponents([.hour,.minute], from: picker.date)
        guard let hour = time.hour, let minute = time.minute else { return }
        onSelection?(String(format: "%02d:%02d", hour, minute))
        onSelection = nil
    }
}

private final class HaruSafeAreaWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }

    private var lastInsets: UIEdgeInsets?
    private var keyboardFrame: CGRect?
    private var lastComposerHeight: CGFloat = 0

    override func didMoveToWindow() {
        super.didMoveToWindow()
        let center = NotificationCenter.default
        center.removeObserver(self, name: UIResponder.keyboardWillShowNotification, object: nil)
        center.removeObserver(self, name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.removeObserver(self, name: UIResponder.keyboardWillHideNotification, object: nil)
        guard window != nil else { return }
        center.addObserver(self, selector: #selector(keyboardFrameChanged), name: UIResponder.keyboardWillShowNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardFrameChanged), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardWillHide), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    @objc private func keyboardFrameChanged(_ notification: Notification) {
        keyboardFrame = (notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
        syncKeyboardInset()
    }

    @objc private func keyboardWillHide(_ notification: Notification) {
        keyboardFrame = nil
        syncKeyboardInset()
    }

    func syncKeyboardInset(force: Bool = false) {
        var available: CGFloat = 0
        if let window, let keyboardFrame {
            let frameInWindow = window.convert(keyboardFrame, from: window.screen.coordinateSpace)
            let frame = convert(frameInWindow, from: window)
            if frame.maxY >= bounds.maxY - 1 && frame.minY > 0 && frame.minY < bounds.maxY {
                available = min(bounds.height, frame.minY)
            }
        }
        guard force || lastComposerHeight != available else { return }
        lastComposerHeight = available
        let action = available > 0
            ? "style.setProperty('--native-composer-height', '\(available)px');"
            : "style.removeProperty('--native-composer-height');"
        evaluateJavaScript("(() => { const root = document.documentElement; const style = root.style; \(action) root.toggleAttribute('data-native-keyboard-open', \(available > 0)); })()", completionHandler: nil)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        syncKeyboardInset()
        guard window?.safeAreaInsets != lastInsets else { return }
        syncSafeArea()
    }

    func syncSafeArea() {
        guard let insets = window?.safeAreaInsets else { return }
        lastInsets = insets
        evaluateJavaScript("""
            document.documentElement.style.setProperty('--native-safe-top', '\(insets.top)px');
            document.documentElement.style.setProperty('--native-safe-bottom', '\(insets.bottom)px');
            """, completionHandler: nil)
    }
}
