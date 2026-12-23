import Foundation

struct Profile: Codable, Hashable {
    var username: String?
    var units: String?
    var language: String?
}

struct PlanDay: Hashable, Identifiable {
    var kind: String
    var label: String
    var km: Double?
    var hours: Double?

    var id: String { "\(kind)|\(label)|\(km ?? 0)|\(hours ?? 0)" }

    var isRest: Bool {
        kind == "rest" || kind == "busy" || label.caseInsensitiveCompare("Rest") == .orderedSame
    }
}

extension PlanDay: Codable {
    init(from decoder: Decoder) throws {
        if var array = try? decoder.unkeyedContainer() {
            let kind = (try? array.decode(String.self)) ?? "rest"
            let label = (try? array.decode(String.self)) ?? ""
            let km = try? array.decode(Double.self)
            self.init(kind: kind, label: label, km: km, hours: nil)
            return
        }
        let box = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            kind: (try? box.decode(String.self, forKey: .kind)) ?? "rest",
            label: (try? box.decode(String.self, forKey: .label)) ?? "",
            km: try? box.decode(Double.self, forKey: .km),
            hours: try? box.decode(Double.self, forKey: .hours)
        )
    }

    func encode(to encoder: Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(kind, forKey: .kind)
        try box.encode(label, forKey: .label)
        try box.encodeIfPresent(km, forKey: .km)
        try box.encodeIfPresent(hours, forKey: .hours)
    }

    private enum CodingKeys: String, CodingKey {
        case kind, label, km, hours
    }
}

struct PlanWeek: Codable, Hashable, Identifiable {
    var wk: Int?
    var phase: String?
    var km: Double?
    var focus: String?
    var note: String?
    var days: [PlanDay]

    var id: Int { wk ?? days.count }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        wk = try box.decodeIfPresent(Int.self, forKey: .wk)
        phase = try box.decodeIfPresent(String.self, forKey: .phase)
        km = try box.decodeIfPresent(Double.self, forKey: .km)
        focus = try box.decodeIfPresent(String.self, forKey: .focus)
        note = try box.decodeIfPresent(String.self, forKey: .note)
        days = (try? box.decode([PlanDay].self, forKey: .days)) ?? []
    }

    func encode(to encoder: Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encodeIfPresent(wk, forKey: .wk)
        try box.encodeIfPresent(phase, forKey: .phase)
        try box.encodeIfPresent(km, forKey: .km)
        try box.encodeIfPresent(focus, forKey: .focus)
        try box.encodeIfPresent(note, forKey: .note)
        try box.encode(days, forKey: .days)
    }

    private enum CodingKeys: String, CodingKey {
        case wk, phase, km, focus, note, days
    }
}

struct PlanRow: Codable, Hashable, Identifiable {
    var id: UUID
    var sport: String?
    var eventName: String?
    var eventDate: String?
    var startDate: String?
    var weeklyKm: Double?
    var weeks: [PlanWeek]
    var active: Bool?
    var notes: String?
    var paces: [[String]]

    init(
        id: UUID,
        sport: String?,
        eventName: String?,
        eventDate: String?,
        startDate: String?,
        weeklyKm: Double?,
        weeks: [PlanWeek],
        active: Bool?,
        notes: String?,
        paces: [[String]] = []
    ) {
        self.id = id
        self.sport = sport
        self.eventName = eventName
        self.eventDate = eventDate
        self.startDate = startDate
        self.weeklyKm = weeklyKm
        self.weeks = weeks
        self.active = active
        self.notes = notes
        self.paces = paces
    }

    enum CodingKeys: String, CodingKey {
        case id, sport, weeks, active, notes, paces
        case eventName = "event_name"
        case eventDate = "event_date"
        case startDate = "start_date"
        case weeklyKm = "weekly_km"
    }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        id = try box.decode(UUID.self, forKey: .id)
        sport = try box.decodeIfPresent(String.self, forKey: .sport)
        eventName = try box.decodeIfPresent(String.self, forKey: .eventName)
        eventDate = try box.decodeIfPresent(String.self, forKey: .eventDate)
        startDate = try box.decodeIfPresent(String.self, forKey: .startDate)
        weeklyKm = try box.decodeIfPresent(Double.self, forKey: .weeklyKm)
        weeks = (try? box.decode([PlanWeek].self, forKey: .weeks)) ?? []
        active = try box.decodeIfPresent(Bool.self, forKey: .active)
        notes = try box.decodeIfPresent(String.self, forKey: .notes)
        paces = (try? box.decode([[String]].self, forKey: .paces)) ?? []
    }

    func encode(to encoder: Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(id, forKey: .id)
        try box.encodeIfPresent(sport, forKey: .sport)
        try box.encodeIfPresent(eventName, forKey: .eventName)
        try box.encodeIfPresent(eventDate, forKey: .eventDate)
        try box.encodeIfPresent(startDate, forKey: .startDate)
        try box.encodeIfPresent(weeklyKm, forKey: .weeklyKm)
        try box.encode(weeks, forKey: .weeks)
        try box.encodeIfPresent(active, forKey: .active)
        try box.encodeIfPresent(notes, forKey: .notes)
        try box.encode(paces, forKey: .paces)
    }
}

struct ActivityRow: Codable, Hashable, Identifiable {
    var activityType: String?
    var startedAt: String
    var title: String?
    var distance: Double?
    var duration: String?
    var avgHr: Int?
    var avgPace: String?

    var id: String { "\(activityType ?? "")|\(startedAt)" }

    enum CodingKeys: String, CodingKey {
        case title, distance, duration
        case activityType = "activity_type"
        case startedAt = "started_at"
        case avgHr = "avg_hr"
        case avgPace = "avg_pace"
    }
}

struct EventRow: Codable, Hashable, Identifiable {
    var id: String
    var name: String?
    var date: String?
    var endDate: String?
    var sport: String?
    var kind: String?
    var km: Double?
    var location: String?
    var race: Bool?

    enum CodingKeys: String, CodingKey {
        case id, name, date, sport, kind, km, location, race
        case endDate = "end_date"
    }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        if let uuid = try? box.decode(UUID.self, forKey: .id) {
            id = uuid.uuidString
        } else {
            id = (try? box.decode(String.self, forKey: .id)) ?? UUID().uuidString
        }
        name = try box.decodeIfPresent(String.self, forKey: .name)
        date = try box.decodeIfPresent(String.self, forKey: .date)
        endDate = try box.decodeIfPresent(String.self, forKey: .endDate)
        sport = try box.decodeIfPresent(String.self, forKey: .sport)
        kind = try box.decodeIfPresent(String.self, forKey: .kind)
        km = try box.decodeIfPresent(Double.self, forKey: .km)
        location = try box.decodeIfPresent(String.self, forKey: .location)
        race = try box.decodeIfPresent(Bool.self, forKey: .race)
    }

    func encode(to encoder: Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(id, forKey: .id)
        try box.encodeIfPresent(name, forKey: .name)
        try box.encodeIfPresent(date, forKey: .date)
        try box.encodeIfPresent(endDate, forKey: .endDate)
        try box.encodeIfPresent(sport, forKey: .sport)
        try box.encodeIfPresent(kind, forKey: .kind)
        try box.encodeIfPresent(km, forKey: .km)
        try box.encodeIfPresent(location, forKey: .location)
        try box.encodeIfPresent(race, forKey: .race)
    }
}

struct GearRow: Codable, Hashable, Identifiable {
    var id: String
    var name: String?
    var type: String?
    var brand: String?
    var note: String?
    var retired: Bool?
    var maxKm: Double?

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        if let uuid = try? box.decode(UUID.self, forKey: .id) {
            id = uuid.uuidString
        } else {
            id = (try? box.decode(String.self, forKey: .id)) ?? UUID().uuidString
        }
        name = try box.decodeIfPresent(String.self, forKey: .name)
        type = try box.decodeIfPresent(String.self, forKey: .type)
        brand = try box.decodeIfPresent(String.self, forKey: .brand)
        note = try box.decodeIfPresent(String.self, forKey: .note)
        retired = try box.decodeIfPresent(Bool.self, forKey: .retired)
        maxKm = try box.decodeIfPresent(Double.self, forKey: .maxKm)
    }

    func encode(to encoder: Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(id, forKey: .id)
        try box.encodeIfPresent(name, forKey: .name)
        try box.encodeIfPresent(type, forKey: .type)
        try box.encodeIfPresent(brand, forKey: .brand)
        try box.encodeIfPresent(note, forKey: .note)
        try box.encodeIfPresent(retired, forKey: .retired)
        try box.encodeIfPresent(maxKm, forKey: .maxKm)
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, type, brand, note, retired
        case maxKm = "max_km"
    }
}

struct WellnessDay: Codable, Hashable, Identifiable {
    var day: String
    var sleepScore: Int?
    var sleepSec: Int?
    var restingHr: Int?
    var batteryMorning: Int?
    var batteryLatest: Int?
    var stressAvg: Int?
    var hrvNight: Double?
    var hrvLow: Double?
    var hrvHigh: Double?

    var id: String { day }

    enum CodingKeys: String, CodingKey {
        case day
        case sleepScore = "sleep_score"
        case sleepSec = "sleep_sec"
        case restingHr = "resting_hr"
        case batteryMorning = "battery_morning"
        case batteryLatest = "battery_latest"
        case stressAvg = "stress_avg"
        case hrvNight = "hrv_night"
        case hrvLow = "hrv_low"
        case hrvHigh = "hrv_high"
    }
}

struct BusyDay: Codable, Hashable, Identifiable {
    var date: String
    var reason: String?
    var session: String?

    var id: String { date }
}

struct CoachMessage: Codable, Hashable, Identifiable {
    var id: UUID
    var role: String
    var content: String
    var createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, role, content
        case createdAt = "created_at"
    }
}

struct ChangeRow: Codable, Hashable, Identifiable {
    var id: String
    var type: String?
    var summary: String?
    var status: String?
    var details: JSONValue?

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        if let uuid = try? box.decode(UUID.self, forKey: .id) {
            id = uuid.uuidString
        } else {
            id = (try? box.decode(String.self, forKey: .id)) ?? UUID().uuidString
        }
        type = try box.decodeIfPresent(String.self, forKey: .type)
        summary = try box.decodeIfPresent(String.self, forKey: .summary)
        status = try box.decodeIfPresent(String.self, forKey: .status)
        details = try box.decodeIfPresent(JSONValue.self, forKey: .details)
    }

    func encode(to encoder: Encoder) throws {
        var box = encoder.container(keyedBy: CodingKeys.self)
        try box.encode(id, forKey: .id)
        try box.encodeIfPresent(type, forKey: .type)
        try box.encodeIfPresent(summary, forKey: .summary)
        try box.encodeIfPresent(status, forKey: .status)
        try box.encodeIfPresent(details, forKey: .details)
    }

    private enum CodingKeys: String, CodingKey {
        case id, type, summary, status, details
    }
}

struct ConnectionStatus: Hashable {
    var connected = false
    var lastSyncAt: String?
    var lastError: String?
}

struct FunctionStatus: Decodable {
    var connected: Bool?
    var lastSyncAt: String?
    var lastError: String?
    var error: String?
    var ok: Bool?
    var added: Int?
    var inserted: Int?
    var url: String?
    var status: String?
    var jobId: String?
    var summary: String?
    var kind: String?
    var report: String?
    var reply: String?

    enum CodingKeys: String, CodingKey {
        case connected, error, ok, added, inserted, url, status, summary, kind, report, reply
        case lastSyncAt = "lastSyncAt"
        case lastError = "lastError"
        case jobId = "jobId"
    }
}

enum PlanCalendar {
    static let dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone.current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    static let stampFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone.current
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter
    }()

    static func todayYMD(now: Date = Date()) -> String {
        dayFormatter.string(from: now)
    }

    static func day(on ymd: String, plan: PlanRow) -> (week: PlanWeek, day: PlanDay, date: String, weekIndex: Int, dayIndex: Int)? {
        guard let start = plan.startDate, let startDate = dayFormatter.date(from: String(start.prefix(10))),
              let target = dayFormatter.date(from: String(ymd.prefix(10))) else { return nil }
        let days = Calendar(identifier: .gregorian).dateComponents([.day], from: startDate, to: target).day ?? -1
        guard days >= 0 else { return nil }
        let weekIndex = days / 7
        let dayIndex = days % 7
        guard plan.weeks.indices.contains(weekIndex) else { return nil }
        let week = plan.weeks[weekIndex]
        guard week.days.indices.contains(dayIndex) else { return nil }
        return (week, week.days[dayIndex], ymd, weekIndex, dayIndex)
    }

    static func ymd(plan: PlanRow, weekIndex: Int, dayIndex: Int) -> String? {
        guard let start = plan.startDate, let startDate = dayFormatter.date(from: String(start.prefix(10))) else { return nil }
        guard let date = Calendar(identifier: .gregorian).date(byAdding: .day, value: weekIndex * 7 + dayIndex, to: startDate) else { return nil }
        return dayFormatter.string(from: date)
    }

    static let weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
}
