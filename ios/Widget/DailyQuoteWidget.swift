import SwiftUI
import AppIntents
import WidgetKit

struct QuoteEntry: TimelineEntry {
    let date: Date
    let primary: Quote
    let scrapped: Bool

    init(date: Date, primary: Quote) {
        self.date = date
        self.primary = primary
        scrapped = (DailyQuotes.defaults.stringArray(forKey: HaruWidgetIdentity.scrapHistory) ?? []).contains(primary.id)
    }

    init(date: Date, server: URL?) {
        self.init(date: date, primary: DailyQuotes.local(on: date, server: server).first ?? .empty)
    }
}

struct QuoteProvider: TimelineProvider {
    func placeholder(in context: Context) -> QuoteEntry {
        QuoteEntry(date: Date(), primary: .example)
    }

    func getSnapshot(in context: Context, completion: @escaping (QuoteEntry) -> Void) {
        completion(QuoteEntry(date: Date(), server: server))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<QuoteEntry>) -> Void) {
        let configuredServer = server
        Task {
            let now = Date()
            let primary = await remoteQuote(on: now, server: configuredServer)
            let current = primary.map { QuoteEntry(date: now, primary: $0) }
                ?? QuoteEntry(date: now, server: configuredServer)
            let midnight = KoreanDay.nextMidnight(after: now)
            if configuredServer != nil {
                // Keep the last readable quote and its link while WidgetKit schedules refresh.
                let refresh = min(midnight, now.addingTimeInterval(primary == nil ? 900 : 3600))
                completion(Timeline(entries: [current], policy: .after(refresh)))
            } else {
                let next = QuoteEntry(date: midnight, server: nil)
                completion(Timeline(entries: [current, next], policy: .after(midnight)))
            }
        }
    }

    private func remoteQuote(on date: Date, server: URL?) async -> Quote? {
        guard let server, let quotes = try? await DailyQuotes.fetch(on: date, server: server) else {
            return nil
        }
        return quotes.first ?? .empty
    }

    private var server: URL? {
        DailyQuotes.configuredServer
    }
}

struct DailyWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: QuoteEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { HaruDesign.paper }
            .widgetURL(entry.primary.deepLink)
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .accessoryInline:
            Text(entry.primary.text)
        case .accessoryRectangular:
            Text(entry.primary.text)
                .font(.system(size: 14, weight: .semibold))
                .lineLimit(3)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, alignment: .leading)
        default:
            ZStack(alignment: .top) {
                VStack(spacing: 4) {
                    Text(entry.primary.text)
                        .font(.system(.headline, design: .serif))
                        .lineLimit(family == .systemSmall ? 4 : 3)
                        .minimumScaleFactor(0.8)
                    if !entry.primary.author.isEmpty {
                        Text(entry.primary.author)
                            .font(.caption)
                            .foregroundStyle(HaruDesign.muted)
                            .lineLimit(1)
                    }
                }
                .multilineTextAlignment(.center)
                .padding(.top, family == .systemSmall ? 36 : 15)
                .padding(.bottom, family == .systemSmall ? 10 : 15)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                HStack {
                    Image("WidgetMark")
                        .resizable()
                        .frame(width: 21, height: 21)
                        .clipShape(RoundedRectangle(cornerRadius: 5))
                        .accessibilityHidden(true)
                    Spacer()
                    if !entry.primary.id.isEmpty && entry.primary.deepLink != nil {
                        Button(intent: ScrapQuoteIntent(id: entry.primary.id)) {
                            Image(systemName: entry.scrapped ? "bookmark.fill" : "bookmark")
                                .frame(minWidth: 32, minHeight: 30)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(entry.scrapped ? "보관함에서 빼기" : "문장 스크랩")
                    }
                }
            }
            .offset(y: family == .systemSmall ? -5 : 0)
            .foregroundStyle(HaruDesign.ink)
            .accessibilityElement(children: .combine)
        }
    }
}

struct ScrapQuoteIntent: AppIntent {
    static let title: LocalizedStringResource = "문장 스크랩"

    @Parameter(title: "문장") var id: String

    init() {}
    init(id: String) { self.id = id }

    func perform() async throws -> some IntentResult {
        guard id.range(of: "^[A-Za-z0-9_-]{1,100}$", options: .regularExpression) != nil else { return .result() }
        let defaults = DailyQuotes.defaults
        let history = defaults.stringArray(forKey: HaruWidgetIdentity.scrapHistory) ?? []
        let updated = history.contains(id) ? history.filter { $0 != id } : [id] + history
        defaults.set(updated, forKey: HaruWidgetIdentity.scrapHistory)
        let pending = defaults.stringArray(forKey: HaruWidgetIdentity.pendingScraps) ?? []
        if !pending.contains(id) { defaults.set([id] + pending, forKey: HaruWidgetIdentity.pendingScraps) }
        WidgetCenter.shared.reloadTimelines(ofKind: HaruWidgetIdentity.kind)
        return .result()
    }
}

@main
struct DailyQuoteWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HaruWidgetIdentity.kind, provider: QuoteProvider()) { entry in
            DailyWidgetView(entry: entry)
        }
        .configurationDisplayName("누군가의 한 문장")
        .description("오늘의 문장 한 줄을 만나요.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}
