import SwiftUI
import UIKit
import UserNotifications
import WidgetKit

@main
struct HaruApp: App {
    @UIApplicationDelegateAdaptor(HaruAppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup { HomeView(appDelegate: appDelegate) }
    }
}

@MainActor
final class HaruAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    nonisolated static let wakeReminderPrefix = "haru.morning.wake."
    nonisolated static let morningReminderID = "haru.morning.task"
    nonisolated static let openMorning = Notification.Name("HaruOpenMorning")
    var hasMorningRoute = false

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        Task {
            let ids = await center.pendingNotificationRequests()
                .map(\.identifier).filter { $0.hasPrefix("haru.morning.todo.") }
            center.removePendingNotificationRequests(withIdentifiers: ids)
        }
        return true
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        let id = response.notification.request.identifier
        guard id == Self.morningReminderID || id.hasPrefix(Self.wakeReminderPrefix),
              response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        await MainActor.run {
            hasMorningRoute = true
            NotificationCenter.default.post(name: Self.openMorning, object: nil)
        }
    }
}

struct HomeView: View {
    let appDelegate: HaruAppDelegate
    @AppStorage(DailyQuotes.serverKey, store: DailyQuotes.defaults) private var addressOverride: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var date = Date()
    @State private var daily = DailyQuotes.local(on: Date(), server: DailyQuotes.configuredServer)
    @State private var clockRevision = 0
    @State private var widgetDay: String?
    @State private var widgetAddress: String?
    @State private var widgetQuote: Quote?
    @State private var reload = UUID()
    @State private var selectedID: String?
    @State private var openMorning = false
    @State private var morningRoute: UUID?
    @State private var enteringForeground = true
    @State private var foregroundAt = Date()
    @State private var showSettings = false
    @State private var webFailed = false
    @State private var webLoaded = false
    @State private var didRetryConnection = false
    @State private var launchElapsed = false

    private var address: String { addressOverride ?? DailyQuotes.defaultServer?.absoluteString ?? "" }
    private var server: URL? { ServerAddress.parse(address) }

    private var page: URL? {
        guard let server else { return nil }
        if openMorning {
            var components = URLComponents(url: server, resolvingAgainstBaseURL: false)
            components?.fragment = "morning"
            return components?.url
        }
        guard let selectedID else { return server }
        return server.appending(path: "q").appending(path: selectedID)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let server, let page {
                    CommunityWebView(
                        origin: server, page: page, reload: reload,
                        foregroundAt: foregroundAt, morningRoute: morningRoute
                    ) { failed in
                        if failed && !didRetryConnection {
                            didRetryConnection = true
                            reloadWeb()
                        } else {
                            webFailed = failed
                            if !failed { didRetryConnection = false }
                            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) { webLoaded = !failed }
                        }
                    }
                    .ignoresSafeArea(.container, edges: [.top, .bottom])
                    .ignoresSafeArea(.keyboard, edges: .bottom)
                    .id(server)
                    .accessibilityHidden(!launchElapsed || !webLoaded)
                    .allowsHitTesting(launchElapsed && webLoaded)
                    .overlay {
                        if webFailed && launchElapsed {
                            connectionView
                        } else if !launchElapsed || !webLoaded {
                            GeometryReader { geometry in
                                Image("SeaSplash")
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: geometry.size.width, height: geometry.size.height)
                                    .clipped()
                                    .overlay {
                                        VStack(spacing: 12) {
                                            Image("SplashMark")
                                                .resizable()
                                                .frame(width: 76, height: 76)
                                                .clipShape(RoundedRectangle(cornerRadius: 18))
                                            Text("누군가의 문장 - 명언, 투두 위젯")
                                                .font(.subheadline.weight(.semibold))
                                                .multilineTextAlignment(.center)
                                                .foregroundStyle(.white)
                                                .shadow(color: .black.opacity(0.75), radius: 3)
                                        }
                                        .padding(.horizontal, 24)
                                    }
                            }
                            .ignoresSafeArea()
                            .accessibilityLabel("누군가의 문장 - 명언, 투두 위젯 시작 중")
                            .transition(.opacity)
                        }
                    }
                } else {
                    offlineView()
                }
            }
            .background(HaruDesign.paper)
            .toolbar(.hidden, for: .navigationBar)
            .sheet(isPresented: $showSettings) {
                ServerSettings(currentAddress: address) { newAddress in
                    addressOverride = newAddress
                    selectedID = nil
                    openMorning = false
                    retryConnection()
                }
            }

        }
        .task {
            guard !launchElapsed else { return }
            try? await Task.sleep(for: .milliseconds(1700))
            if !Task.isCancelled {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) { launchElapsed = true }
            }
        }
        .tint(HaruDesign.accent)
        .onOpenURL { url in
            if url == HaruWidgetIdentity.morningURL {
                appDelegate.hasMorningRoute = true
                consumeMorningRoute()
                return
            }
            guard let id = Quote.id(from: url) else { return }
            showSettings = false
            selectedID = id
            openMorning = false
            retryConnection()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { enteringForeground = true }
            if phase == .active {
                if enteringForeground {
                    foregroundAt = Date()
                    enteringForeground = false
                    if webFailed { retryConnection() }
                }
                clockRevision += 1
            }
        }
        .onAppear(perform: consumeMorningRoute)
        .onReceive(NotificationCenter.default.publisher(for: HaruAppDelegate.openMorning)) { _ in
            consumeMorningRoute()
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in
            clockRevision += 1
        }
        .task(id: RefreshKey(address: address, clockRevision: clockRevision)) {
            await followKoreanDay()
        }
    }

    private func consumeMorningRoute() {
        guard appDelegate.hasMorningRoute else { return }
        appDelegate.hasMorningRoute = false
        showSettings = false
        if webLoaded && !webFailed {
            morningRoute = UUID()
        } else {
            selectedID = nil
            openMorning = true
            retryConnection()
        }
    }

    private func reloadWeb() {
        webFailed = false
        webLoaded = false
        reload = UUID()
    }

    private func retryConnection() {
        didRetryConnection = false
        reloadWeb()
    }

    private var connectionView: some View {
        VStack(spacing: 12) {
            Text("앱에 연결할 수 없어요")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Text("인터넷 연결을 확인한 뒤 다시 시도해 주세요.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Button("새로고침", action: retryConnection)
                .buttonStyle(.bordered)
        }
        .multilineTextAlignment(.center)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground).ignoresSafeArea())
    }

    private func offlineView() -> some View {
        TodayView(
            date: date,
            quotes: daily,
            selected: selectedID.flatMap { id in
                daily.first { $0.id == id } ?? DailyQuotes.knownQuote(id: id, server: server)
            },
            missingQuote: selectedID != nil,
            notice: "커뮤니티에 참여하려면 서버 주소를 설정해 주세요.",
            actionLabel: "서버 주소 설정"
        ) {
            showSettings = true
        }
    }

    @MainActor
    private func followKoreanDay() async {
        while !Task.isCancelled {
            let now = Date()
            date = now
            let currentServer = server
            daily = DailyQuotes.local(on: now, server: currentServer)
            if let currentServer, let downloaded = try? await DailyQuotes.fetch(on: now, server: currentServer) {
                guard !Task.isCancelled, currentServer == server else { return }
                if KoreanDay.key(now) == KoreanDay.key(Date()) {
                    daily = downloaded
                }
            }
            guard !Task.isCancelled else { return }
            refreshWidgetIfNeeded(for: now)
            let delay = max(0, KoreanDay.nextMidnight(after: now).timeIntervalSinceNow)
            do {
                try await Task.sleep(for: .seconds(delay))
            } catch {
                return
            }
        }
    }

    private func refreshWidgetIfNeeded(for date: Date) {
        let day = KoreanDay.key(date)
        guard day != widgetDay || address != widgetAddress || daily.first != widgetQuote else { return }
        widgetDay = day
        widgetAddress = address
        widgetQuote = daily.first
        WidgetCenter.shared.reloadTimelines(ofKind: HaruWidgetIdentity.kind)
    }

    private struct RefreshKey: Equatable {
        let address: String
        let clockRevision: Int
    }
}
