import Foundation

struct ActivityMatch: Hashable {
    var confidence: String
    var offsetDays: Int
    var planDate: String
}

struct PlanDayMatch: Hashable {
    var trainable: Bool
    var done: Bool
    var matched: [ActivityRow]
    var unmatched: [ActivityRow]
    var confidence: String?
    var offsetDays: Int
    var splitNote: String?
}

enum PlanMatcher {
    private static let sportScore = 40.0
    private static let hardKinds: Set<String> = ["quality", "long", "event", "race", "brick"]
    private static let quietBikeMaxKm = 30.0

    static func dayMatch(date: String, plan: PlanRow?, activities: [ActivityRow], busyDates: Set<String>) -> PlanDayMatch {
        let local = activities.filter { day(of: $0) == date }
        guard let plan, let located = PlanCalendar.day(on: date, plan: plan) else {
            return PlanDayMatch(trainable: false, done: false, matched: [], unmatched: local, confidence: nil, offsetDays: 0, splitNote: nil)
        }
        let wanted = sportCats(located.day.kind)
        guard !wanted.isEmpty else {
            return PlanDayMatch(trainable: false, done: false, matched: [], unmatched: local, confidence: nil, offsetDays: 0, splitNote: nil)
        }
        if busyDates.contains(date) {
            return PlanDayMatch(trainable: true, done: false, matched: [], unmatched: local, confidence: nil, offsetDays: 0, splitNote: nil)
        }
        let index = cachedIndex(plan: plan, activities: activities, busyDates: busyDates)
        guard let assigned = index.byPlanDate[date] else {
            return PlanDayMatch(trainable: true, done: false, matched: [], unmatched: local, confidence: nil, offsetDays: 0, splitNote: nil)
        }
        let matchedIds = Set(assigned.matched.map(\.id))
        let unmatched = local.filter { !matchedIds.contains($0.id) }
        return PlanDayMatch(
            trainable: true,
            done: assigned.done,
            matched: assigned.matched,
            unmatched: unmatched,
            confidence: assigned.confidence,
            offsetDays: assigned.offsetDays,
            splitNote: assigned.splitNote
        )
    }

    static func claim(for activity: ActivityRow, plan: PlanRow?, activities: [ActivityRow], busyDates: Set<String>) -> ActivityMatch? {
        guard let plan else { return nil }
        return cachedIndex(plan: plan, activities: activities, busyDates: busyDates).byActivity[activity.id]
    }

    static func isQuietExtra(_ activity: ActivityRow) -> Bool {
        isCommute(activity) || isLowEffort(activity)
    }

    static func unmatchedReason(for activity: ActivityRow, date: String, plan: PlanRow?, activities: [ActivityRow], busyDates: Set<String>) -> String {
        if isQuietExtra(activity) { return "" }
        guard let plan, let located = PlanCalendar.day(on: date, plan: plan) else {
            return "Rest day — this session was not planned"
        }
        let day = located.day
        if sportCats(day.kind).isEmpty {
            return "Rest day — this session was not planned"
        }
        let match = dayMatch(date: date, plan: plan, activities: activities, busyDates: busyDates)
        if match.done {
            return "The planned session is already matched"
        }
        if isCommute(activity) && day.kind != "walk" && day.kind != "ebike" {
            return "Commute — not counted as the planned session"
        }
        let wanted = sportCats(day.kind)
        let cat = category(of: activity)
        if !sportFits(cat, wanted: wanted, planKind: day.kind) {
            return "\(sportName(cat)) does not match the planned \(sportName(day.kind))"
        }
        if let planned = plannedDistance(day), planned.value > 0, let distance = activity.distance, distance > 0 {
            let relErr = abs(1 - (distance / planned.value))
            if relErr > 0.6 {
                let actual = planned.swim ? "\(Int(distance.rounded())) m" : String(format: "%.1f km", distance)
                let target = planned.swim ? "\(Int(planned.value.rounded())) m" : String(format: "%.1f km", planned.value)
                return "\(actual) is too far from the planned \(target)"
            }
        }
        return "Logged, but not the best match for the planned session"
    }

    private static func sportName(_ kind: String) -> String {
        switch kind {
        case "run", "quality", "long", "event", "race": return "run"
        case "walk", "walkrun": return "walk"
        case "swim", "walkswim": return "swim"
        case "bike", "ebike", "brick": return "ride"
        case "ski": return "ski"
        default: return kind
        }
    }

    private struct Assigned {
        var done: Bool
        var matched: [ActivityRow]
        var confidence: String
        var offsetDays: Int
        var splitNote: String?
    }

    private static var cachedKey = ""
    private static var cached = Index()
    private static var activePaces: [[String]] = []

    private struct Index {
        var byPlanDate: [String: Assigned] = [:]
        var byActivity: [String: ActivityMatch] = [:]
    }

    private struct Candidate {
        var planDate: String
        var offsetDays: Int
        var adjusted: Double
        var completeness: Int
        var matched: [ActivityRow]
        var confidence: String
        var done: Bool
        var score: Double
    }

    private static func cachedIndex(plan: PlanRow, activities: [ActivityRow], busyDates: Set<String>) -> Index {
        var keyParts = [
            plan.id.uuidString,
            String(activities.count),
            activities.first?.startedAt ?? "",
            activities.last?.startedAt ?? "",
            String(activities.reduce(0.0) { $0 + ($1.distance ?? 0) }),
            busyDates.sorted().joined(separator: ","),
        ]
        keyParts.append(plan.paces.map { $0.joined(separator: ":") }.joined(separator: ","))
        var weekBits: [String] = []
        for week in plan.weeks {
            var dayBits: [String] = []
            for day in week.days {
                dayBits.append("\(day.kind):\(day.label):\(day.km ?? 0)")
            }
            weekBits.append(dayBits.joined(separator: ","))
        }
        keyParts.append(weekBits.joined(separator: "|"))
        let key = keyParts.joined(separator: "|")
        if key == cachedKey { return cached }
        activePaces = plan.paces
        cached = buildIndex(plan: plan, activities: activities, busyDates: busyDates)
        cachedKey = key
        return cached
    }

    private static func buildIndex(plan: PlanRow, activities: [ActivityRow], busyDates: Set<String> = []) -> Index {
        var byDate: [String: [ActivityRow]] = [:]
        for activity in activities {
            let key = day(of: activity)
            guard !key.isEmpty else { continue }
            byDate[key, default: []].append(activity)
        }

        var candidates: [Candidate] = []
        for weekIndex in plan.weeks.indices {
            let week = plan.weeks[weekIndex]
            for dayIndex in week.days.indices {
                let day = week.days[dayIndex]
                guard !sportCats(day.kind).isEmpty else { continue }
                guard let planDate = PlanCalendar.ymd(plan: plan, weekIndex: weekIndex, dayIndex: dayIndex) else { continue }
                if busyDates.contains(planDate) { continue }
                let dayActs = byDate[planDate] ?? []
                guard !dayActs.isEmpty, let hit = matchOnDay(day, activities: dayActs) else { continue }
                if day.kind == "brick" && !hit.done && !hit.partial { continue }
                let completeness = day.kind == "brick" ? (hit.done ? 2 : 1) : 2
                candidates.append(Candidate(
                    planDate: planDate,
                    offsetDays: 0,
                    adjusted: hit.score,
                    completeness: completeness,
                    matched: hit.matched,
                    confidence: hit.confidence,
                    done: day.kind == "brick" ? hit.done : true,
                    score: hit.score
                ))
            }
        }

        candidates.sort { lhs, rhs in
            if lhs.completeness != rhs.completeness { return lhs.completeness > rhs.completeness }
            if lhs.adjusted != rhs.adjusted { return lhs.adjusted > rhs.adjusted }
            if abs(lhs.offsetDays) != abs(rhs.offsetDays) { return abs(lhs.offsetDays) < abs(rhs.offsetDays) }
            return (lhs.matched.first?.startedAt ?? "") < (rhs.matched.first?.startedAt ?? "")
        }

        var usedActivities = Set<String>()
        var usedPlans = Set<String>()
        var index = Index()
        for candidate in candidates {
            if usedPlans.contains(candidate.planDate) { continue }
            if candidate.matched.contains(where: { usedActivities.contains($0.id) }) { continue }
            let assigned = Assigned(
                done: candidate.done,
                matched: candidate.matched,
                confidence: candidate.confidence,
                offsetDays: candidate.offsetDays,
                splitNote: splitNote(plan: plan, planDate: candidate.planDate, matched: candidate.matched)
            )
            index.byPlanDate[candidate.planDate] = assigned
            usedPlans.insert(candidate.planDate)
            for activity in candidate.matched {
                usedActivities.insert(activity.id)
                index.byActivity[activity.id] = ActivityMatch(
                    confidence: candidate.confidence,
                    offsetDays: candidate.offsetDays,
                    planDate: candidate.planDate
                )
            }
        }
        return index
    }

    private struct DayHit {
        var score: Double
        var confidence: String
        var matched: [ActivityRow]
        var done: Bool
        var partial: Bool
    }

    private static func matchOnDay(_ plan: PlanDay, activities: [ActivityRow]) -> DayHit? {
        if plan.kind == "brick" {
            let cats = ["bike", "run"]
            var parts: [(ActivityRow, Scored)] = []
            for cat in cats {
                let best = activities
                    .filter { category(of: $0) == cat }
                    .compactMap { activity -> (ActivityRow, Scored)? in
                        guard let scored = score(activity, plan: PlanDay(kind: cat, label: plan.label, km: nil, hours: nil)) else { return nil }
                        return (activity, scored)
                    }
                    .sorted { $0.1.score > $1.1.score }
                    .first
                if let best { parts.append(best) }
            }
            guard !parts.isEmpty else { return nil }
            let done = parts.count >= 2
            let confidence = done ? (parts.allSatisfy { $0.1.confidence == "high" } ? "high" : "medium") : "low"
            let brickScore = parts.reduce(0) { $0 + $1.1.score } / Double(parts.count)
            return DayHit(score: brickScore, confidence: confidence, matched: parts.map(\.0), done: done, partial: !done)
        }

        let scored = activities.compactMap { activity -> (ActivityRow, Scored)? in
            guard let scored = score(activity, plan: plan) else { return nil }
            return (activity, scored)
        }
        .sorted { lhs, rhs in
            if lhs.1.score != rhs.1.score { return lhs.1.score > rhs.1.score }
            return lhs.0.startedAt < rhs.0.startedAt
        }
        guard let best = scored.first else { return nil }

        let family = sportFamily(category(of: best.0))
        let siblings = scored.filter { sportFamily(category(of: $0.0)) == family }
        if siblings.count > 1, let combined = combinedHit(plan: plan, parts: siblings, best: best) {
            return combined
        }
        return DayHit(score: best.1.score, confidence: best.1.confidence, matched: [best.0], done: true, partial: false)
    }

    private static func combinedHit(plan: PlanDay, parts: [(ActivityRow, Scored)], best: (ActivityRow, Scored)) -> DayHit? {
        let members = parts.map(\.0).sorted { $0.startedAt < $1.startedAt }
        let total = members.reduce(0.0) { $0 + ($1.distance ?? 0) }
        guard total > 0 else { return nil }
        var synthetic = members[0]
        synthetic.distance = total
        guard let combined = score(synthetic, plan: plan) else { return nil }
        let planned = plannedDistance(plan)?.value ?? 0
        let bestDist = best.0.distance ?? 0
        let combinedCloser = planned > 0 && abs(total - planned) + 0.05 < abs(bestDist - planned)
        guard combinedCloser || combined.score >= best.1.score else { return nil }
        return DayHit(score: combined.score, confidence: combined.confidence, matched: members, done: true, partial: false)
    }

    private static func sportFamily(_ cat: String) -> String {
        cat == "ebike" ? "bike" : cat
    }

    private static func splitNote(plan: PlanRow, planDate: String, matched: [ActivityRow]) -> String? {
        guard matched.count > 1 else { return nil }
        let kind = PlanCalendar.day(on: planDate, plan: plan)?.day.kind ?? ""
        let total = matched.reduce(0.0) { sum, activity in
            let value = activity.distance ?? 0
            return sum + (category(of: activity) == "swim" ? value / 1000 : value)
        }
        let volume = String(format: "%.1f km", total)
        if hardKinds.contains(kind) {
            return "Matched as \(matched.count) sessions · \(volume) combined. This planned session is a key one, so one continuous effort usually keeps the training effect better than splitting it."
        }
        return "Matched as \(matched.count) sessions · \(volume) combined. Splitting is fine here if the combined work still matches the plan."
    }

    private struct Scored {
        var score: Double
        var confidence: String
    }

    private static func score(_ activity: ActivityRow, plan: PlanDay) -> Scored? {
        let wanted = sportCats(plan.kind)
        let cat = category(of: activity)
        guard sportFits(cat, wanted: wanted, planKind: plan.kind) else { return nil }
        let commute = isCommute(activity)
        let low = isLowEffort(activity)
        if commute && plan.kind != "walk" && plan.kind != "ebike" { return nil }
        if low && hardKinds.contains(plan.kind) { return nil }
        if low && plan.kind == "bike" && durationSeconds(activity) > 0 && durationSeconds(activity) < 50 * 60 { return nil }

        let planned = plannedDistance(plan)
        let dist = distancePoints(planned: planned, activity: activity)
        let time = timeBonus(plan: plan, activity: activity)
        var value = min(100, sportScore + dist + time)
        if commute { value = min(value, 50) }
        else if low { value = min(value, 58) }
        if hardKinds.contains(plan.kind) && !((planned?.value ?? 0) > 0 && dist >= 12) {
            let missing = !((activity.distance ?? 0) > 0.2)
            let seconds = durationSeconds(activity)
            if !(missing && seconds >= 25 * 60 && time >= 4 && cat == "run") { return nil }
            value = min(value, 64)
        }
        let confidence = value >= 78 ? "high" : value >= 55 ? "medium" : "low"
        return Scored(score: value, confidence: confidence)
    }

    private static func plannedDistance(_ plan: PlanDay) -> (value: Double, swim: Bool)? {
        let cat = plan.kind == "swim" || plan.kind == "walkswim" ? "swim" : "km"
        var amount = plan.km ?? 0
        if cat != "swim", let effective = SessionEstimate.effectiveKm(for: plan, paces: activePaces), effective > 0 {
            amount = effective
        }
        if !(amount > 0) {
            let label = plan.label
            if cat == "swim", let meters = firstNumber(label, pattern: #"(\d+(?:\.\d+)?)\s*m\b"#) {
                return (meters, true)
            }
            if let range = rangeMid(label) {
                amount = range
            } else if let km = firstNumber(label, pattern: #"(\d+(?:\.\d+)?)\s*km\b"#) {
                amount = km
            }
        }
        guard amount > 0 else { return nil }
        if cat == "swim" {
            return (amount >= 50 ? amount : (amount * 1000).rounded(), true)
        }
        return (amount, false)
    }

    private static func distancePoints(planned: (value: Double, swim: Bool)?, activity: ActivityRow) -> Double {
        guard let planned, planned.value > 0, let distance = activity.distance, distance > 0 else { return 0 }
        let relErr = abs(1 - (distance / planned.value))
        if relErr <= 0.12 { return 50 }
        if relErr <= 0.25 { return 38 }
        if relErr <= 0.4 { return 25 }
        if relErr <= 0.6 { return 12 }
        return 4
    }

    private static func timeBonus(plan: PlanDay, activity: ActivityRow) -> Double {
        guard let hour = hour(of: activity) else { return 0 }
        switch plan.kind {
        case "long", "event", "race", "brick":
            if (5...11).contains(hour) { return 12 }
            if (12...15).contains(hour) { return 4 }
            return 0
        case "quality":
            if (6...9).contains(hour) || (16...20).contains(hour) { return 10 }
            return 0
        default:
            return 0
        }
    }

    private static func isCommute(_ activity: ActivityRow) -> Bool {
        let cat = category(of: activity)
        if let km = distanceKm(activity), km > quietBikeMaxKm, cat == "bike" || cat == "ebike" { return false }
        let title = (activity.title ?? "").lowercased()
        return title.range(of: #"\b(commute|woon-?werk|naar het werk|from work|to work)\b"#, options: .regularExpression) != nil
    }

    private static func isLowEffort(_ activity: ActivityRow) -> Bool {
        let cat = category(of: activity)
        let seconds = durationSeconds(activity)
        let km = distanceKm(activity)
        if cat == "bike" || cat == "ebike" {
            if let km, km > quietBikeMaxKm { return false }
            if km == nil && seconds >= 75 * 60 { return false }
            if looksHard(activity) { return false }
        }
        if cat == "run" || cat == "swim" {
            if looksHard(activity) { return false }
            if seconds >= 50 * 60 { return false }
        }
        if let hr = activity.avgHr, hr >= 90 {
            let fraction = min(0.98, max(0.55, Double(hr) / Double(hr + 40)))
            if cat == "run" || cat == "swim" { return fraction <= 0.65 }
            if cat == "bike" || cat == "ebike" { return fraction <= 0.70 && (km == nil || km! <= quietBikeMaxKm) }
            return fraction <= 0.70
        }
        guard seconds > 0 else { return false }
        if cat == "walk" { return seconds <= 55 * 60 }
        if cat == "ebike" || cat == "bike" {
            if let km, km > quietBikeMaxKm { return false }
            return seconds <= 45 * 60
        }
        return false
    }

    private static func looksHard(_ activity: ActivityRow) -> Bool {
        let title = (activity.title ?? "").lowercased()
        return title.range(of: #"\b(interval|tempo|threshold|quality|workout|strides|vo2|reps?)\b"#, options: .regularExpression) != nil
    }

    private static func distanceKm(_ activity: ActivityRow) -> Double? {
        guard let distance = activity.distance, distance > 0.2 else { return nil }
        if category(of: activity) == "swim" { return distance / 1000 }
        return distance
    }

    static func category(of activity: ActivityRow) -> String {
        let type = (activity.activityType ?? "").lowercased()
        if type.contains("run") || ["trail_run", "treadmill_run", "track_run"].contains(type) { return "run" }
        if type.contains("swim") { return "swim" }
        if type.range(of: #"e[\s_-]*bike|electric[\s_-]*bike|ebiking"#, options: .regularExpression) != nil || type == "ebike" { return "ebike" }
        if type.contains("cycl") || type.contains("bik") || type.contains("ride") || type.contains("gravel") { return "bike" }
        if type.contains("ski") || type.contains("snowboard") { return "ski" }
        if type.contains("walk") || type.contains("hik") { return "walk" }
        if type.contains("strength") { return "strength" }
        return "other"
    }

    static func sportCats(_ kind: String) -> [String] {
        switch kind {
        case "run", "quality": return ["run"]
        case "long": return ["run", "walk"]
        case "event", "race": return ["run", "walk", "bike", "ebike", "swim", "ski"]
        case "walk": return ["walk"]
        case "walkrun": return ["run", "walk"]
        case "ski": return ["ski"]
        case "swim", "walkswim": return ["swim"]
        case "bike", "ebike": return ["bike", "ebike"]
        case "brick": return ["bike", "run"]
        default: return []
        }
    }

    private static func sportFits(_ cat: String, wanted: [String], planKind: String) -> Bool {
        if wanted.contains(cat) { return true }
        if (planKind == "bike" || planKind == "ebike") && (cat == "bike" || cat == "ebike") { return true }
        return false
    }

    static func day(of activity: ActivityRow) -> String {
        String(activity.startedAt.prefix(10))
    }

    private static func hour(of activity: ActivityRow) -> Int? {
        let raw = activity.startedAt.replacingOccurrences(of: "T", with: " ")
        guard raw.count >= 13 else { return nil }
        let start = raw.index(raw.startIndex, offsetBy: 11)
        let end = raw.index(start, offsetBy: 2)
        return Int(raw[start..<end])
    }

    private static func durationSeconds(_ activity: ActivityRow) -> Int {
        let text = (activity.duration ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text != "--" else { return 0 }
        let parts = text.split(separator: ":").compactMap { Int($0) }
        guard !parts.isEmpty, parts.count <= 3 else { return 0 }
        if parts.count == 1 { return parts[0] * 60 }
        if parts.count == 2 { return parts[0] * 60 + parts[1] }
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    }

    private static func firstNumber(_ text: String, pattern: String) -> Double? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = regex.firstMatch(in: text, range: range), match.numberOfRanges > 1,
              let swiftRange = Range(match.range(at: 1), in: text) else { return nil }
        return Double(text[swiftRange])
    }

    private static func rangeMid(_ text: String) -> Double? {
        guard let regex = try? NSRegularExpression(pattern: #"(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)"#) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = regex.firstMatch(in: text, range: range),
              let a = Range(match.range(at: 1), in: text),
              let b = Range(match.range(at: 2), in: text),
              let low = Double(text[a]), let high = Double(text[b]) else { return nil }
        return (low + high) / 2
    }
}
