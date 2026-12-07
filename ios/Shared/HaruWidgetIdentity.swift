import Foundation

enum HaruWidgetIdentity {
    static let scrapHistory = "haru.widget.scrap-history"
    static let pendingScraps = "haru.widget.pending-scraps"
    static let morningKind = "HaruGoodMorning"
    static let morningGoalKind = "HaruMorningGoal"
    static let morningTasksKind = "HaruMorningTasks"
    static let morningWakeKind = "HaruMorningWake"
    static let morningKinds = [morningKind, morningGoalKind, morningTasksKind, morningWakeKind]
    static let morningSnapshot = "haru.widget.morning-snapshot"
    static let morningURL = URL(string: "haruonephrase://morning")!
    static let kind = "HaruDailyQuote"
}

struct MorningWidgetSnapshot: Decodable {
    struct Task: Decodable {
        let label: String
        let doneOn: String?
    }

    struct Wake: Decodable {
        let day: String
        let time: String
    }

    struct Weather: Decodable {
        let day: String
        let label: String
        let condition: String
        let low: Int
        let high: Int
    }

    let goal: String
    let tasks: [Task]
    let wakes: [Wake]
    let weather: Weather?
    var remaining: Int? = nil

    static let empty = Self(goal: "", tasks: [], wakes: [], weather: nil)

    static func decode(_ data: Data) -> Self? {
        guard data.count <= 12_000,
              let value = try? JSONDecoder().decode(Self.self, from: data),
              value.goal.utf16.count <= 120,
              value.tasks.count <= 6,
              value.tasks.allSatisfy({ $0.label.utf16.count <= 120 }),
              value.wakes.count <= 7,
              (value.remaining ?? 0) >= 0 else { return nil }
        return value
    }

    static func dayKey(_ date: Date) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents(in: .current, from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}
