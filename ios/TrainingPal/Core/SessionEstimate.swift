import Foundation

enum PlanLabel {
    static func translated(_ label: String, language: String?) -> String {
        let text = label
        guard language == "nl", !text.isEmpty else { return text }
        let training = try? NSRegularExpression(
            pattern: #"^(Rest|Off|Busy|Easy|Long|Shakeout|Quality|Run|Walk|Bike|Optional bike|E-bike|Swim|Key ride|Brick|Trip)\b"#,
            options: .caseInsensitive
        )
        let range = NSRange(text.startIndex..., in: text)
        guard training?.firstMatch(in: text, range: range) != nil else { return text }
        let replacements: [(String, String)] = [
            (#"^Rest \(protect event\)$"#, "Rust (evenement beschermen)"),
            (#"^Rest / 20' shakeout$"#, "Rust / 20' loslopen"),
            (#"^Rest or 20' shakeout$"#, "Rust of 20' loslopen"),
            (#"^Rest / easy walk$"#, "Rust / rustige wandeling"),
            (#"^Rest$"#, "Rust"),
            (#"^Off / backup long$"#, "Vrij / reserveduurloop"),
            (#"^Off$"#, "Vrij"),
            (#"^Busy$"#, "Bezet"),
            (#"^Easy spin \+ short opens$"#, "Rustig uitdraaien + korte versnellingen"),
            (#"^Key ride$"#, "Kernrit"),
            (#"^Swim technique \+ easy endurance$"#, "Zwemtechniek + rustige duur"),
            (#"^Swim: short technique \+ feel$"#, "Zwemmen: korte techniek + gevoel"),
            (#"^Trip: walking only$"#, "Reis: alleen wandelen"),
            (#"^Long walk\b"#, "Lange wandeling"),
            (#"^Long swim\b"#, "Lange zwemsessie"),
            (#"^Long ride\b"#, "Lange rit"),
            (#"^Long ski\b"#, "Lange skisessie"),
            (#"^Long\b"#, "Duurloop"),
            (#"^Shakeout\b"#, "Loslopen"),
            (#"^Quality\b"#, "Kwaliteit"),
            (#"^Run\b"#, "Loop"),
            (#"^Easy\b"#, "Rustig"),
            (#"^Walk–jog\b"#, "Wandelen–joggen"),
            (#"^Walk \+ swim\b"#, "Wandelen + zwemmen"),
            (#"^Walk ± short technique swim$"#, "Wandelen ± korte techniekzwem"),
            (#"^Walk ± short swim$"#, "Wandelen ± korte zwem"),
            (#"^Walk\b"#, "Wandelen"),
            (#"^Optional bike\b"#, "Optionele fiets"),
            (#"^Bike\b"#, "Fiets"),
            (#"^E-bike commute\b"#, "E-bike woon-werk"),
            (#"^Swim\b"#, "Zwemmen"),
            (#"\(moved from Sat\)"#, "(verplaatst van za)"),
            (#"\(optional\)"#, "(optioneel)"),
            (#"\(if time\)"#, "(als er tijd is)"),
            (#"\(light\)"#, "(licht)"),
            (#"\(or rest\)"#, "(of rust)"),
            (#"\((\d+) rounds\)"#, "($1 rondes)"),
            (#"\+ race fuel\b"#, "+ wedstrijdvoeding"),
            (#"\+ fuel\b"#, "+ voeding"),
            (#"\+ strength\b"#, "+ kracht"),
            (#"\+ strides\b"#, "+ versnellingen"),
            (#"\bstrides\b"#, "versnellingen"),
            (#"\btechnique\b"#, "techniek"),
            (#"\bendurance\b"#, "duur"),
            (#"\bfeel\b"#, "gevoel"),
            (#"\bspin\b"#, "uitdraaien"),
            (#"\bopens\b"#, "versnellingen"),
            (#"\(office\)"#, "(kantoor)"),
            (#"/ short MP\b"#, "/ kort wedstrijdtempo"),
            (#"\bshort MP\b"#, "kort wedstrijdtempo"),
            (#"\blast (\d+(?:\.\d+)?) @ MP\b"#, "laatste $1 @ wedstrijdtempo"),
            (#"@ MP\b"#, "@ wedstrijdtempo"),
            (#"\beasy\b"#, "rustig"),
            (#"\boptional\b"#, "optioneel"),
            (#"\brecovery\b"#, "herstel"),
            (#"\bor\b"#, "of"),
        ]
        var out = text
        for (pattern, replacement) in replacements {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { continue }
            let full = NSRange(out.startIndex..., in: out)
            out = regex.stringByReplacingMatches(in: out, range: full, withTemplate: replacement)
        }
        return out
    }
}

enum SessionEstimate {
    static func displayLabel(for day: PlanDay, paces: [[String]] = [], language: String? = nil) -> String {
        var text = day.label
        if let est = estimatedKm(kind: day.kind, label: day.label, km: day.km, paces: paces), est > 0 {
            let planned = day.km ?? 0
            if !(planned > 0 && est <= planned + 0.35) {
                let estTxt = String(format: est == floor(est) ? "%.0f" : "%.1f", est)
                if let regex = try? NSRegularExpression(pattern: #"^Run\s*~?\s*[\d.]+"#, options: .caseInsensitive) {
                    let range = NSRange(text.startIndex..., in: text)
                    if regex.firstMatch(in: text, range: range) != nil {
                        text = regex.stringByReplacingMatches(in: text, range: range, withTemplate: "Run ~\(estTxt)")
                    }
                }
                if let regex = try? NSRegularExpression(pattern: #"^Quality\s+[\d.]+"#, options: .caseInsensitive) {
                    let range = NSRange(text.startIndex..., in: text)
                    if regex.firstMatch(in: text, range: range) != nil {
                        text = regex.stringByReplacingMatches(in: text, range: range, withTemplate: "Quality ~\(estTxt)")
                    }
                }
            }
        }
        return PlanLabel.translated(text, language: language)
    }

    static func effectiveKm(for day: PlanDay, paces: [[String]] = []) -> Double? {
        let stored = day.km ?? 0
        let est = estimatedKm(kind: day.kind, label: day.label, km: day.km, paces: paces) ?? 0
        if est > 0 && (!(stored > 0) || est > stored + 0.35) { return est }
        if stored > 0 { return stored }
        return est > 0 ? est : nil
    }

    static func estimatedKm(kind: String, label: String, km: Double?, paces: [[String]] = []) -> Double? {
        let segments = qualitySegments(kind: kind, label: label, km: km, paces: paces)
        guard !segments.isEmpty else { return nil }
        let total = segments.reduce(0) { $0 + $1 }
        guard total > 0 else { return nil }
        return (total * 10).rounded() / 10
    }

    private static func qualitySegments(kind: String, label: String, km: Double?, paces: [[String]]) -> [Double] {
        let l = label.lowercased()
        let total = km ?? 0
        let easy = paceMid(paces, matching: #"easy|long|aerobic"#, fallback: 430)
        let steady = paceMid(paces, matching: #"steady|cruise|tempo"#, fallback: 390)
        let interval = paceMid(paces, matching: #"interval|i-?pace|vo\s*?2|vo₂"#, fallback: 350)

        func minutesToKm(_ minutes: Double, paceSec: Double) -> Double {
            guard paceSec > 0 else { return 0 }
            return minutes / (paceSec / 60)
        }
        func coolDown(used: Double, budget: Double) -> Double {
            let left = ((budget - used) * 100).rounded() / 100
            return max(1.5, left)
        }
        func finish(_ parts: [Double], budget: Double) -> [Double] {
            let used = parts.reduce(0, +)
            return parts + [coolDown(used: used, budget: budget)]
        }

        if kind == "quality" || l.range(of: #"(\d+)\s*[×x]\s*10"#, options: .regularExpression) != nil
            || l.contains("cruise") || l.range(of: #"interval|vo\s*?2|400m|800m|1000m"#, options: .regularExpression) != nil {
            if l.range(of: #"(\d+)\s*[×x]\s*10(?!\d)"#, options: .regularExpression) != nil || (kind == "quality" && l.contains("steady")) {
                let n = firstInt(l, pattern: #"(\d+)\s*[×x]\s*10(?!\d)"#) ?? 2
                var parts = [2.2]
                for i in 0..<n {
                    if i > 0 { parts.append(minutesToKm(3, paceSec: easy)) }
                    parts.append(minutesToKm(10, paceSec: steady))
                }
                return finish(parts, budget: total > 0 ? total : 8)
            }
            if l.contains("cruise") {
                let n = firstInt(l, pattern: #"(\d+)\s*[×x]\s*6"#) ?? 5
                var parts = [2.2]
                for i in 0..<n {
                    if i > 0 { parts.append(minutesToKm(1.5, paceSec: easy)) }
                    parts.append(minutesToKm(6, paceSec: steady))
                }
                return finish(parts, budget: total > 0 ? total : 10)
            }

            let timeRep = firstMatch(l, pattern: #"(\d+)\s*[×x]\s*(\d+)\s*'"#)
            let distRep = firstMatch(l, pattern: #"(\d+)\s*[×x]\s*(\d+)\s*m"#)
            if timeRep != nil || distRep != nil || l.range(of: #"interval|vo\s*?2|vo₂"#, options: .regularExpression) != nil {
                var parts = [2.2]
                if let timeRep, timeRep.count >= 2 {
                    let n = Int(timeRep[0]) ?? 5
                    let mins = Double(timeRep[1]) ?? 3
                    for i in 0..<n {
                        if i > 0 { parts.append(minutesToKm(max(1.5, mins * 0.5), paceSec: easy)) }
                        parts.append(minutesToKm(mins, paceSec: interval))
                    }
                } else if let distRep, distRep.count >= 2 {
                    let n = Int(distRep[0]) ?? 5
                    let meters = Double(distRep[1]) ?? 400
                    let jogMin = meters <= 400 ? 1.5 : meters <= 800 ? 2.0 : 2.5
                    for i in 0..<n {
                        if i > 0 { parts.append(minutesToKm(jogMin, paceSec: easy)) }
                        parts.append(meters / 1000)
                    }
                } else {
                    for i in 0..<5 {
                        if i > 0 { parts.append(minutesToKm(2, paceSec: easy)) }
                        parts.append(minutesToKm(3, paceSec: interval))
                    }
                }
                return finish(parts, budget: total > 0 ? total : 8)
            }

            if kind == "quality" {
                var parts = [2.2]
                for i in 0..<3 {
                    if i > 0 { parts.append(minutesToKm(2, paceSec: easy)) }
                    parts.append(2)
                }
                return finish(parts, budget: total > 0 ? total : 10)
            }
        }
        return []
    }

    private static func paceMid(_ paces: [[String]], matching pattern: String, fallback: Double) -> Double {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return fallback }
        for row in paces {
            guard let name = row.first else { continue }
            let range = NSRange(name.startIndex..., in: name)
            guard regex.firstMatch(in: name, range: range) != nil, row.count > 1 else { continue }
            if let mid = parsePaceMid(row[1]) { return mid }
        }
        return fallback
    }

    private static func parsePaceMid(_ text: String) -> Double? {
        guard let regex = try? NSRegularExpression(pattern: #"(\d+):(\d{2})"#) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        let matches = regex.matches(in: text, range: range)
        let secs = matches.compactMap { match -> Double? in
            guard match.numberOfRanges > 2,
                  let mRange = Range(match.range(at: 1), in: text),
                  let sRange = Range(match.range(at: 2), in: text),
                  let m = Double(text[mRange]),
                  let s = Double(text[sRange]) else { return nil }
            return m * 60 + s
        }.filter { $0 > 0 }
        guard !secs.isEmpty else { return nil }
        return ((secs.min() ?? 0) + (secs.max() ?? 0)) / 2
    }

    private static func firstInt(_ text: String, pattern: String) -> Int? {
        firstMatch(text, pattern: pattern).flatMap { Int($0.first ?? "") }
    }

    private static func firstMatch(_ text: String, pattern: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = regex.firstMatch(in: text, range: range), match.numberOfRanges > 1 else { return nil }
        return (1..<match.numberOfRanges).compactMap { idx in
            guard let swiftRange = Range(match.range(at: idx), in: text) else { return nil }
            return String(text[swiftRange])
        }
    }
}
