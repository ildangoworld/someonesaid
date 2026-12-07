import SwiftUI
import WidgetKit

private struct MorningEntry: TimelineEntry {
    let date: Date
    let snapshot: MorningWidgetSnapshot

    var tasks: [MorningWidgetSnapshot.Task] {
        snapshot.tasks.filter { $0.doneOn == nil || $0.doneOn == MorningWidgetSnapshot.dayKey(date) }
    }

    var weather: MorningWidgetSnapshot.Weather? {
        snapshot.weather.flatMap { $0.day == MorningWidgetSnapshot.dayKey(date) ? $0 : nil }
    }
}

private struct MorningProvider: TimelineProvider {
    func placeholder(in context: Context) -> MorningEntry {
        let now = Date()
        let today = MorningWidgetSnapshot.dayKey(now)
        return MorningEntry(date: now, snapshot: .init(
            goal: "하루를 여유 있게 시작하기",
            tasks: [.init(label: "책 10쪽 읽기", doneOn: nil), .init(label: "아침 산책", doneOn: today)],
            wakes: (0..<7).compactMap { offset in
                Calendar.current.date(byAdding: .day, value: -offset, to: now).map {
                    .init(day: MorningWidgetSnapshot.dayKey($0), time: offset.isMultiple(of: 2) ? "07:00" : "06:40")
                }
            },
            weather: .init(day: today, label: "서울", condition: "맑음", low: 4, high: 12)
        ))
    }

    func getSnapshot(in context: Context, completion: @escaping (MorningEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : entry(at: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<MorningEntry>) -> Void) {
        let now = Date()
        let midnight = Calendar.current.dateInterval(of: .day, for: now)?.end ?? now.addingTimeInterval(3600)
        let current = entry(at: now)
        completion(Timeline(entries: [current, MorningEntry(date: midnight, snapshot: current.snapshot)],
                            policy: .after(midnight)))
    }

    private func entry(at date: Date) -> MorningEntry {
        let data = DailyQuotes.defaults.data(forKey: HaruWidgetIdentity.morningSnapshot)
        return MorningEntry(date: date, snapshot: data.flatMap { MorningWidgetSnapshot.decode($0) } ?? .empty)
    }
}

private struct MorningWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: MorningEntry

    private var large: Bool { family == .systemLarge }
    private var small: Bool { family == .systemSmall }
    private var taskLimit: Int { large ? 4 : 2 }

    var body: some View {
        VStack(alignment: .leading, spacing: large ? 9 : 7) {
            Label("좋은 아침", systemImage: "sun.horizon")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(HaruDesign.accent)
                .lineLimit(1)
            if large { briefing }
            if family == .systemMedium {
                HStack(alignment: .top, spacing: 12) {
                    goal.frame(maxWidth: .infinity, alignment: .leading)
                    tasks.frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                goal
                tasks
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(HaruDesign.ink)
        .widgetURL(HaruWidgetIdentity.morningURL)
        .containerBackground(for: .widget) {
            LinearGradient(colors: [HaruDesign.accent.opacity(0.18), HaruDesign.surface, HaruDesign.paper],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }

    private var goal: some View {
        Label {
            Text(entry.snapshot.goal.isEmpty ? "목표를 적어 보세요" : entry.snapshot.goal)
                .font(small ? .caption.weight(.semibold) : .subheadline.weight(.semibold))
                .lineLimit(small ? 1 : 2)
        } icon: {
            Image(systemName: "target").foregroundStyle(HaruDesign.accent)
        }
        .accessibilityLabel("나의 목표")
        .accessibilityValue(entry.snapshot.goal.isEmpty ? "설정 전" : entry.snapshot.goal)
        .privacySensitive()
    }

    private var tasks: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("오늘 할 일").font(.caption2.weight(.semibold)).foregroundStyle(HaruDesign.muted)
            if entry.tasks.isEmpty {
                Text("할 일이 없어요").font(.caption).foregroundStyle(HaruDesign.muted)
            }
            ForEach(Array(entry.tasks.prefix(taskLimit).enumerated()), id: \.offset) { _, task in
                Label {
                    Text(task.label)
                        .strikethrough(task.doneOn != nil)
                        .lineLimit(1)
                } icon: {
                    Image(systemName: task.doneOn != nil ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(HaruDesign.accent)
                }
                .font(.caption)
                .accessibilityLabel(task.label)
                .accessibilityValue(task.doneOn != nil ? "완료" : "미완료")
            }
            if entry.tasks.count > taskLimit {
                Text("할 일 더 보기").font(.caption2).foregroundStyle(HaruDesign.muted)
            }
        }
        .privacySensitive()
    }

    private var briefing: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                Text(entry.date, format: .dateTime.month().day().weekday(.abbreviated))
                    .font(.subheadline.weight(.semibold))
                Spacer(minLength: 0)
                if let weather = entry.weather {
                    Text("\(weather.label) · \(weather.condition)  \(weather.low)° / \(weather.high)°")
                        .font(.caption2)
                        .foregroundStyle(HaruDesign.muted)
                        .lineLimit(1)
                }
            }
            wakeChart
        }
        .padding(10)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
        .overlay {
            RoundedRectangle(cornerRadius: 14).strokeBorder(HaruDesign.surface.opacity(0.55))
        }
    }

    private var wakeChart: some View {
        let calendar = Calendar.current
        let days = (0..<7).compactMap { calendar.date(byAdding: .day, value: $0 - 6, to: entry.date) }
        let times = days.map { date in
            entry.snapshot.wakes.first { $0.day == MorningWidgetSnapshot.dayKey(date) }?.time
        }
        let values = times.map { time -> Int? in
            guard let time else { return nil }
            let parts = time.split(separator: ":").compactMap { Int($0) }
            guard parts.count == 2 else { return nil }
            return parts[0] * 60 + parts[1]
        }
        let low = (values.compactMap { $0 }.min() ?? 0) - 15
        let high = max(low + 60, (values.compactMap { $0 }.max() ?? 0) + 15)
        return HStack(spacing: 2) {
            ForEach(days.indices, id: \.self) { index in
                VStack(spacing: 2) {
                    GeometryReader { geometry in
                        if let value = values[index] {
                            Circle()
                                .fill(HaruDesign.accent)
                                .frame(width: 5, height: 5)
                                .position(x: geometry.size.width / 2,
                                          y: 3 + (geometry.size.height - 6) * CGFloat(high - value) / CGFloat(high - low))
                        } else {
                            Capsule()
                                .fill(HaruDesign.muted.opacity(0.45))
                                .frame(width: 5, height: 1)
                                .position(x: geometry.size.width / 2, y: geometry.size.height / 2)
                        }
                    }
                    .frame(height: 23)
                    Text(days[index], format: .dateTime.day())
                        .foregroundStyle(HaruDesign.muted)
                    Text(times[index] ?? "—").monospacedDigit()
                }
                .font(.system(size: 9))
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .combine)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("최근 7일 기상 기록")
        .privacySensitive()
    }
}

struct GoodMorningWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HaruWidgetIdentity.morningKind, provider: MorningProvider()) { entry in
            MorningWidgetView(entry: entry)
        }
        .configurationDisplayName("좋은 아침")
        .description("나의 목표와 오늘 할 일, 최근 기상 기록을 확인해요.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct MorningLockWidget: Widget {
    enum Content {
        case goal, tasks, wake

        var kind: String {
            switch self {
            case .goal: HaruWidgetIdentity.morningGoalKind
            case .tasks: HaruWidgetIdentity.morningTasksKind
            case .wake: HaruWidgetIdentity.morningWakeKind
            }
        }

        var title: String {
            switch self {
            case .goal: "나의 목표"
            case .tasks: "오늘 할 일"
            case .wake: "오늘 기상 시간"
            }
        }

        var families: [WidgetFamily] {
            switch self {
            case .goal: [.accessoryInline, .accessoryRectangular]
            case .tasks, .wake: [.accessoryInline, .accessoryRectangular, .accessoryCircular]
            }
        }
    }

    let content: Content

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: content.kind, provider: MorningProvider()) { entry in
            MorningLockView(entry: entry, content: content)
        }
        .configurationDisplayName(content.title)
        .description("잠금 화면에서 좋은 아침 기록을 확인해요.")
        .supportedFamilies(content.families)
    }
}

private struct MorningLockView: View {
    @Environment(\.widgetFamily) private var family
    let entry: MorningEntry
    let content: MorningLockWidget.Content

    private var remaining: Int {
        entry.snapshot.remaining ?? entry.tasks.filter { $0.doneOn == nil }.count
    }
    private var wake: String? {
        entry.snapshot.wakes.first { $0.day == MorningWidgetSnapshot.dayKey(entry.date) }?.time
    }

    private var summary: String {
        switch content {
        case .goal: entry.snapshot.goal.isEmpty ? "나의 목표" : entry.snapshot.goal
        case .tasks: "남은 할 일 \(remaining)개"
        case .wake: wake.map { "기상 \($0)" } ?? "기상 기록 없음"
        }
    }

    private var symbol: String {
        switch content {
        case .goal: "target"
        case .tasks: "checklist"
        case .wake: "sun.horizon"
        }
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryInline:
                Label(summary, systemImage: symbol)
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: 2) {
                        Image(systemName: symbol).font(.caption)
                        Text(content == .tasks ? String(remaining) : (wake ?? "—"))
                            .font(.system(size: 12, weight: .semibold, design: .monospaced))
                            .lineLimit(1)
                            .minimumScaleFactor(0.65)
                    }
                }
                .accessibilityLabel(summary)
            default:
                VStack(alignment: .leading, spacing: 2) {
                    Label(content.title, systemImage: symbol)
                        .font(.caption.weight(.semibold)).widgetAccentable()
                    if content == .tasks, remaining > 0 {
                        ForEach(Array(entry.tasks.filter { $0.doneOn == nil }.prefix(2).enumerated()), id: \.offset) { _, task in
                            Text(task.label).font(.caption).lineLimit(1)
                        }
                    } else {
                        Text(summary).font(.caption).lineLimit(2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .privacySensitive()
        .containerBackground(for: .widget) { Color.clear }
        .widgetURL(HaruWidgetIdentity.morningURL)
    }
}

@main
struct HaruWidgets: WidgetBundle {
    var body: some Widget {
        DailyQuoteWidget()
        GoodMorningWidget()
        MorningLockWidget(content: .goal)
        MorningLockWidget(content: .tasks)
        MorningLockWidget(content: .wake)
    }
}
