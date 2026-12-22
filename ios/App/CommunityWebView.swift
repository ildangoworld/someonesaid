import CloudKit
import Photos
import StoreKit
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
        configuration.userContentController.add(context.coordinator, name: "haruWakeReminder")
        configuration.userContentController.add(context.coordinator, name: "haruMorningBackup")
        if let production = DailyQuotes.defaultServer, ServerAddress.contains(origin, origin: production) {
            configuration.userContentController.add(context.coordinator, name: "haruMorningCloud")
        }
        configuration.userContentController.add(context.coordinator, name: "haruMorningWidget")
        configuration.userContentController.add(context.coordinator, name: "haruTimePicker")
        configuration.userContentController.add(context.coordinator, name: "haruThemePack")
        configuration.ignoresViewportScaleLimits = false
        configuration.userContentController.addUserScript(WKUserScript(
            source: "window.haruLaunchStarted = \(Int(Date().timeIntervalSince1970 * 1000));",
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        configuration.userContentController.addUserScript(WKUserScript(
            source: """
            document.documentElement.setAttribute('data-native-launch', '');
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
        coordinator.invalidatePageReadiness()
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
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruWakeReminder")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruMorningBackup")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruMorningWidget")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruTimePicker")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruThemePack")
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "haruMorningCloud")
        coordinator.cancelMorningCloud()
        coordinator.themePackUpdates?.cancel()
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
        private var pageReadiness = UUID()

        func invalidatePageReadiness() {
            loaded = false
            pageReadiness = UUID()
            cancelMorningCloud()
        }
        private var deliveredForeground: Date?
        var themePackUpdates: Task<Void, Never>?
        private let themePack = ThemePackStore()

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
            invalidatePageReadiness()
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

            // The HTML can finish loading before the daily quote and reading font.
            let readiness = pageReadiness
            webView.callAsyncJavaScript(
                """
                const splash = document.getElementById('reader-splash');
                if (!splash || splash.classList.contains('splash-fading')) return true;
                return await new Promise(resolve => {
                    const finish = ready => {
                        clearTimeout(timer);
                        observer.disconnect();
                        resolve(ready);
                    };
                    const observer = new MutationObserver(() => {
                        if (splash.classList.contains('splash-fading')) finish(true);
                    });
                    const timer = setTimeout(() => finish(false), 10000);
                    observer.observe(splash, {attributes: true, attributeFilter: ['class']});
                });
                """,
                arguments: [:], in: nil, in: .page
            ) { [weak self] result in
                guard let self, self.loaded, self.pageReadiness == readiness else { return }
                switch result {
                case .success(let ready): self.reportFailure?(ready as? Bool != true)
                case .failure: self.reportFailure?(true)
                }
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            failure(error)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failure(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            invalidatePageReadiness()
            reportFailure?(true)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame,
                  let sender = message.frameInfo.request.url,
                  ServerAddress.contains(sender, origin: origin) else { return }
            if message.name == "haruThemePack" {
                guard let browser = message.webView, let action = message.body as? String,
                      ["refresh", "purchase", "restore"].contains(action) else { return }
                let report: (Bool, String?, String) -> Void = { [weak self, weak browser] owned, price, status in
                    guard let self, let browser, let url = browser.url,
                          ServerAddress.contains(url, origin: self.origin) else { return }
                    browser.callAsyncJavaScript(
                        "window.dispatchEvent(new CustomEvent('haru:theme-pack',{detail:{owned,price,status}}));",
                        arguments: ["owned": owned, "price": price.map { $0 as Any } ?? NSNull(), "status": status],
                        in: nil, in: .page, completionHandler: nil
                    )
                }
                if themePackUpdates == nil {
                    themePackUpdates = Task { [weak self] in
                        for await update in StoreKit.Transaction.updates {
                            guard let self, !Task.isCancelled else { return }
                            if case .verified(let transaction) = update, transaction.productID == ThemePackStore.productID {
                                await transaction.finish()
                                await self.themePack.handle("refresh", report: report)
                            }
                        }
                    }
                }
                Task { await themePack.handle(action, report: report) }
                return
            }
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
            if message.name == "haruMorningCloud" {
                guard let browser = message.webView, let action = message.body as? String,
                      let production = DailyQuotes.defaultServer,
                      ServerAddress.contains(sender, origin: production) else { return }
                if action == "sync" { syncMorningCloud(in: browser) }
                else if action == "cancel" { cancelMorningCloud() }
                return
            }
            if message.name == "haruMorningBackup" {
                if let source = message.body as? String, let browser = message.webView {
                    exportMorningBackup(source, from: browser)
                }
                return
            }
            if message.name == "haruWakeReminder" {
                guard let change = message.body as? [String: Any],
                      let enabled = change["enabled"] as? Bool,
                      let time = change["time"] as? String,
                      time.range(of: #"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"#, options: .regularExpression) != nil,
                      let goal = change["goal"] as? String, goal.utf16.count <= 120,
                      let browser = message.webView else { return }
                Self.wakeReminder.update(enabled: enabled, time: time, goal: goal,
                                         origin: origin, requestPermission: change["requestPermission"] as? Bool == true) { [weak self, weak browser] status in
                    guard let self, let browser, let url = browser.url,
                          ServerAddress.contains(url, origin: self.origin) else { return }
                    browser.evaluateJavaScript(
                        "window.dispatchEvent(new CustomEvent('haru:wake-reminder',{detail:{status:'\(status)'}}))",
                        completionHandler: nil
                    )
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

        private var morningCloudTask: Task<Void, Never>?
        private var morningCloudGeneration = UUID()

        func cancelMorningCloud() {
            morningCloudGeneration = UUID()
            morningCloudTask?.cancel()
            morningCloudTask = nil
        }

        private func syncMorningCloud(in browser: WKWebView) {
            guard morningCloudTask == nil else { return }
            let generation = morningCloudGeneration
            let readiness = pageReadiness
            morningCloudTask = Task { [weak self, weak browser] in
                guard let self, let browser else { return }
                defer {
                    if self.morningCloudGeneration == generation { self.morningCloudTask = nil }
                }
                func checkPage() throws {
                    guard !Task.isCancelled, self.pageReadiness == readiness,
                          let url = browser.url, ServerAddress.contains(url, origin: self.origin) else {
                        throw CancellationError()
                    }
                }
                func report(_ status: String) async {
                    guard (try? checkPage()) != nil else { return }
                    _ = try? await browser.callAsyncJavaScript(
                        "window.dispatchEvent(new CustomEvent('haru:morning-cloud',{detail:status}));",
                        arguments: ["status": status], in: nil, contentWorld: .page
                    )
                }
                do {
                    let container = CKContainer.default()
                    guard try await container.accountStatus() == .available else {
                        await report("unavailable")
                        return
                    }
                    let account = try await container.userRecordID().recordName
                    let accountKey = "haru.morning.cloud-account.v1"
                    if let previous = UserDefaults.standard.string(forKey: accountKey), previous != account {
                        await report("accountChanged")
                        return
                    }

                    let database = container.privateCloudDatabase
                    let id = CKRecord.ID(recordName: "morning-sync-v1")
                    let record: CKRecord
                    do {
                        record = try await database.record(for: id)
                    } catch let error as CKError where error.code == .unknownItem {
                        record = CKRecord(recordType: "MorningSync", recordID: id)
                    }
                    let source: String
                    if let url = (record["snapshot"] as? CKAsset)?.fileURL {
                        let data = try Data(contentsOf: url)
                        guard data.count <= 8_000_000 else { await report("error"); return }
                        guard let decoded = String(data: data, encoding: .utf8) else { await report("error"); return }
                        source = decoded
                    } else {
                        source = ""
                    }
                    try checkPage()
                    guard try await container.userRecordID().recordName == account else {
                        await report("accountChanged")
                        return
                    }
                    try checkPage()
                    UserDefaults.standard.set(account, forKey: accountKey)
                    let result = try await browser.callAsyncJavaScript(
                        "return window.haruMergeMorningCloud?.(source) ?? null;",
                        arguments: ["source": source], in: nil, contentWorld: .page
                    )
                    try checkPage()
                    if let merged = result as? String, merged != source {
                        let data = Data(merged.utf8)
                        guard data.count <= 8_000_000 else { await report("error"); return }
                        guard try await container.userRecordID().recordName == account else {
                            await report("accountChanged")
                            return
                        }
                        try checkPage()
                        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                        defer { try? FileManager.default.removeItem(at: file) }
                        try data.write(to: file, options: .completeFileProtection)
                        record["snapshot"] = CKAsset(fileURL: file)
                        let response = try await database.modifyRecords(
                            saving: [record], deleting: [], savePolicy: .ifServerRecordUnchanged
                        )
                        guard let saved = response.saveResults[id] else { await report("error"); return }
                        _ = try saved.get()
                    }
                    await report("ready")
                } catch is CancellationError {
                    return
                } catch let error as CKError where error.code == .serverRecordChanged {
                    await report("retry")
                } catch {
                    await report("error")
                }
            }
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
        private static let wakeReminder = WakeReminder()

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
            invalidatePageReadiness()
            reportFailure?(true)
        }
    }
}

@MainActor
private final class ThemePackStore {
    static let productID = "scenic_background_pack"
    private var product: Product?
    private var working = false

    private func ownsPack() async -> Bool {
        for await result in StoreKit.Transaction.currentEntitlements {
            if case .verified(let transaction) = result, transaction.productID == Self.productID,
               transaction.productType == .nonConsumable, transaction.revocationDate == nil {
                return true
            }
        }
        return false
    }

    func handle(_ action: String, report: (Bool, String?, String) -> Void) async {
        if action == "refresh" {
            if product == nil {
                report(await ownsPack(), nil, working ? "working" : "pricing")
                let products = try? await Product.products(for: [Self.productID])
                product = products?.first { $0.type == .nonConsumable }
            }
            report(await ownsPack(), product?.displayPrice, working ? "working" : "")
            return
        }
        guard !working else { return }
        working = true
        defer { working = false }
        var status = ""
        do {
            if action == "restore" {
                try await AppStore.sync()
                status = await ownsPack() ? "restored" : "missing"
            } else if let product {
                if await ownsPack() {
                    status = "restored"
                } else {
                    switch try await product.purchase() {
                    case .success(.verified(let transaction)):
                        if transaction.productID == Self.productID {
                            await transaction.finish()
                            status = "purchased"
                        }
                    case .success(.unverified): status = "error"
                    case .pending: status = "pending"
                    case .userCancelled: break
                    @unknown default: status = "error"
                    }
                }
            } else {
                status = "error"
            }
        } catch {
            status = "error"
        }
        let owned = await ownsPack()
        report(owned, product?.displayPrice, status)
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
private final class WakeReminder {
    private let quoteHorizon = 30
    private var operation: Task<Void, Never>?

    func update(enabled: Bool, time: String, goal: String, origin: URL, requestPermission: Bool,
                report: @escaping (String) -> Void) {
        let previous = operation
        previous?.cancel()
        operation = Task {
            await previous?.value
            guard !Task.isCancelled else { return }
            let center = UNUserNotificationCenter.current()
            let prefix = HaruAppDelegate.wakeReminderPrefix
            let goalID = prefix + "goal"
            let quoteIDs = Array(0..<quoteHorizon).map { index in "\(prefix)\(index)" }
            let ids = quoteIDs + [goalID]
            guard enabled else {
                center.removePendingNotificationRequests(withIdentifiers: ids)
                center.removeDeliveredNotifications(withIdentifiers: ids)
                report("cancelled")
                return
            }

            do {
                let authorization = await center.notificationSettings().authorizationStatus
                let allowed: Bool
                if authorization == .notDetermined && requestPermission {
                    allowed = try await center.requestAuthorization(options: [.alert, .sound])
                } else {
                    allowed = [.authorized, .provisional, .ephemeral].contains(authorization)
                }
                try Task.checkCancellation()
                guard allowed else {
                    center.removePendingNotificationRequests(withIdentifiers: ids)
                    report("denied")
                    return
                }
                let digits = time.split(separator: ":").compactMap { Int($0) }
                let clock = DateComponents(hour: digits[0], minute: digits[1])
                if !goal.isEmpty {
                    center.removePendingNotificationRequests(withIdentifiers: quoteIDs)
                    let trigger = UNCalendarNotificationTrigger(dateMatching: clock, repeats: true)
                    try await center.add(UNNotificationRequest(
                        identifier: goalID, content: Self.content(title: "나의 목표", body: goal), trigger: trigger
                    ))
                } else {
                    center.removePendingNotificationRequests(withIdentifiers: [goalID])
                    let calendar = Calendar.current
                    let now = Date()
                    let start = calendar.startOfDay(for: now)
                    let dates = (0...quoteHorizon).compactMap { offset -> Date? in
                        guard let day = calendar.date(byAdding: .day, value: offset, to: start),
                              let date = calendar.date(bySettingHour: digits[0], minute: digits[1], second: 0, of: day),
                              date > now else { return nil }
                        return date
                    }
                    for (id, date) in zip(quoteIDs, dates) {
                        try Task.checkCancellation()
                        let quote = DailyQuotes.local(on: date, server: origin).first ?? .example
                        try await center.add(Self.quoteRequest(id: id, date: date, quote: quote, calendar: calendar))
                    }
                    // Preview the upcoming week. The remaining days use the bundled daily rotation.
                    try await withThrowingTaskGroup(of: (Int, Quote?).self) { group in
                        for (index, date) in dates.prefix(7).enumerated() {
                            group.addTask {
                                (index, (try? await DailyQuotes.fetch(on: date, server: origin))?.first)
                            }
                        }
                        for try await (index, quote) in group {
                            try Task.checkCancellation()
                            let date = dates[index]
                            if let quote, date > Date() {
                                try await center.add(Self.quoteRequest(id: quoteIDs[index], date: date, quote: quote, calendar: calendar))
                            }
                        }
                    }
                }
                if !Task.isCancelled { report("scheduled") }
            } catch {
                if !Task.isCancelled { report("error") }
            }
        }
    }

    private static func content(title: String, body: String) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        return content
    }

    private static func quoteRequest(id: String, date: Date, quote: Quote, calendar: Calendar) -> UNNotificationRequest {
        let trigger = UNCalendarNotificationTrigger(
            dateMatching: calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date),
            repeats: false
        )
        return UNNotificationRequest(identifier: id, content: content(title: "오늘의 문장", body: quote.text), trigger: trigger)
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
