import Foundation
import Supabase

@MainActor
@Observable
final class TrainingStore {
    var profile: Profile?
    var plan: PlanRow?
    var planWeeks: [JSONValue] = []
    var activities: [ActivityRow] = []
    var events: [EventRow] = []
    var gear: [GearRow] = []
    var wellness: [WellnessDay] = []
    var busyDays: [BusyDay] = []
    var coachMessages: [CoachMessage] = []
    var changes: [ChangeRow] = []
    var garmin = ConnectionStatus()
    var strava = ConnectionStatus()
    var isLoading = false
    var hasLoaded = false
    var connectStepActive = false
    var coachBusy = false
    var errorMessage: String?
    var notice: String?
    var progressReport: String?

    private let client: SupabaseClient
    private var userId: UUID?

    init(client: SupabaseClient) {
        self.client = client
    }

    var language: String? { profile?.language }

    func reset() {
        profile = nil
        plan = nil
        planWeeks = []
        activities = []
        events = []
        gear = []
        wellness = []
        busyDays = []
        coachMessages = []
        changes = []
        garmin = ConnectionStatus()
        strava = ConnectionStatus()
        errorMessage = nil
        notice = nil
        progressReport = nil
        userId = nil
        hasLoaded = false
        connectStepActive = false
    }

    var shouldShowConnectStep: Bool { hasLoaded && connectStepActive }

    func markConnectStepDone() {
        connectStepActive = false
        if let userId {
            UserDefaults.standard.set(true, forKey: Self.connectDoneKey(userId))
        }
    }

    private func refreshConnectStep() {
        guard let userId else {
            connectStepActive = false
            return
        }
        if UserDefaults.standard.bool(forKey: Self.connectDoneKey(userId)) {
            connectStepActive = false
            return
        }
        if connectStepActive { return }
        if profile?.username?.isEmpty == false || plan != nil || !activities.isEmpty {
            connectStepActive = false
            return
        }
        connectStepActive = true
    }

    private static func connectDoneKey(_ userId: UUID) -> String {
        "setup-connect-done:\(userId.uuidString)"
    }

    func load(userId: UUID) async {
        self.userId = userId
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            try await ensureAuthenticatedSession()
            async let profileLoad: Profile? = fetchProfile(userId)
            async let planLoad = fetchPlan(userId)
            async let activityLoad: [ActivityRow] = fetchActivities(userId)
            profile = try await profileLoad
            let loaded = try await planLoad
            plan = loaded.row
            planWeeks = loaded.weeks
            activities = try await activityLoad
            hasLoaded = true
            refreshConnectStep()

            async let eventLoad: [EventRow] = fetchEvents(userId)
            async let gearLoad: [GearRow] = fetchGear(userId)
            async let wellnessLoad: [WellnessDay] = fetchWellness(userId)
            async let busyLoad: [BusyDay] = fetchBusy(userId)
            async let coachLoad: [CoachMessage] = fetchCoachMessages(userId)
            async let changeLoad: [ChangeRow] = fetchChanges(userId)
            events = try await eventLoad
            gear = try await gearLoad
            wellness = try await wellnessLoad
            busyDays = try await busyLoad
            coachMessages = try await coachLoad
            changes = try await changeLoad
            await refreshConnections()
            await cancelPendingDeletion()
            refreshConnectStep()
        } catch {
            errorMessage = friendlyProfileError(error)
            hasLoaded = true
            refreshConnectStep()
        }
    }

    func recoverSession() async {
        try? await ensureAuthenticatedSession()
        if errorMessage != nil, let userId {
            await load(userId: userId)
        }
    }

    func todaySession() -> PlanDay? {
        guard let plan else { return nil }
        return PlanCalendar.day(on: PlanCalendar.todayYMD(), plan: plan)?.day
    }

    func busy(on date: String) -> BusyDay? {
        busyDays.first { $0.date == date }
    }

    var busyDates: Set<String> { Set(busyDays.map(\.date)) }

    func dayMatch(on date: String) -> PlanDayMatch {
        PlanMatcher.dayMatch(date: date, plan: plan, activities: activities, busyDates: busyDates)
    }

    func activityClaim(_ activity: ActivityRow) -> ActivityMatch? {
        PlanMatcher.claim(for: activity, plan: plan, activities: activities, busyDates: busyDates)
    }

    func saveProfile(username: String, units: String, language: String, userId: UUID) async {
        errorMessage = nil
        struct Patch: Encodable {
            let user_id: UUID
            let username: String
            let units: String
            let language: String
        }
        do {
            try await withAuthRetry {
                try await self.client.from("profiles")
                    .upsert(Patch(user_id: userId, username: username, units: units, language: language))
                    .execute()
            }
            profile = Profile(username: username, units: units, language: language)
            notice = "Profile saved."
        } catch {
            errorMessage = friendlyProfileError(error)
        }
    }

    func refreshConnections() async {
        async let garminStatus = connectionStatus(function: "garmin-sync")
        async let stravaStatus = connectionStatus(function: "strava-sync")
        garmin = await garminStatus
        strava = await stravaStatus
    }

    func syncGarmin() async {
        await invokeSync(function: "garmin-sync", body: ["action": "sync", "today": PlanCalendar.todayYMD()], success: "Garmin sync finished.")
    }

    func connectGarmin(apiKey: String) async {
        notice = nil
        errorMessage = nil
        do {
            let status: FunctionStatus = try await client.functions.invoke(
                "garmin-sync",
                options: FunctionInvokeOptions(body: ["action": "save_key", "apiKey": apiKey])
            )
            if let error = status.error { throw AppError.message(error) }
            notice = "Garmin connected."
            await refreshConnections()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func disconnectGarmin() async {
        await invokeSync(function: "garmin-sync", body: ["action": "disconnect"], success: "Garmin disconnected.")
        await refreshConnections()
    }

    func syncStrava() async {
        await invokeSync(function: "strava-sync", body: ["action": "sync"], success: "Strava sync finished.")
    }

    func disconnectStrava() async {
        await invokeSync(function: "strava-sync", body: ["action": "disconnect"], success: "Strava disconnected.")
        await refreshConnections()
    }

    func stravaConnectURL(passcode: String, shareWithCoach: Bool) async throws -> URL {
        struct Body: Encodable {
            let action = "connect_url"
            let passcode: String
            let redirectUri: String
            let shareWithCoach: Bool
            let returnTo: String
        }
        let status: FunctionStatus = try await client.functions.invoke(
            "strava-sync",
            options: FunctionInvokeOptions(body: Body(
                passcode: passcode,
                redirectUri: AppConfig.stravaRedirect,
                shareWithCoach: shareWithCoach,
                returnTo: "ios"
            ))
        )
        if let error = status.error { throw AppError.message(error) }
        guard let raw = status.url, let url = URL(string: raw) else {
            throw AppError.message("Could not start Strava connect.")
        }
        return url
    }

    func finishStravaConnect(code: String, state: String) async {
        notice = nil
        errorMessage = nil
        struct Body: Encodable {
            let action = "exchange"
            let code: String
            let state: String
            let redirectUri: String
        }
        do {
            let status: FunctionStatus = try await client.functions.invoke(
                "strava-sync",
                options: FunctionInvokeOptions(body: Body(code: code, state: state, redirectUri: AppConfig.stravaRedirect))
            )
            if let error = status.error { throw AppError.message(error) }
            notice = "Strava connected."
            await refreshConnections()
            await syncStrava()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func requestAccountDeletion() async {
        await invokeSync(function: "account-deletion", body: ["action": "request"], success: "Account deletion scheduled. Sign in within 30 days to cancel.")
    }

    func createPlan(input: [String: Any]) async {
        guard let userId else { return }
        notice = nil
        errorMessage = nil
        do {
            let generated = try PlanGenerator.generate(input: input)
            try await persistGeneratedPlan(generated, input: input, userId: userId)
            notice = "Plan created."
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func removePlan() async {
        guard let userId, let plan else { return }
        notice = nil
        errorMessage = nil
        do {
            try await client.from("plans").delete().eq("id", value: plan.id.uuidString).execute()
            self.plan = nil
            planWeeks = []
            notice = "Plan removed."
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func updateDay(weekIndex: Int, dayIndex: Int, kind: String, label: String, km: Double?) async {
        guard var weeks = planWeeksJSONObjects(),
              weeks.indices.contains(weekIndex),
              var days = weeks[weekIndex]["days"] as? [Any],
              days.indices.contains(dayIndex) else { return }
        var day = (days[dayIndex] as? [String: Any]) ?? [:]
        day["kind"] = kind
        day["label"] = label
        if let km { day["km"] = km } else { day.removeValue(forKey: "km") }
        days[dayIndex] = day
        weeks[weekIndex]["days"] = days
        await saveWeeks(weeks)
    }

    func moveSession(fromWeek: Int, fromDay: Int, toDay: Int) async {
        guard fromDay != toDay,
              var weeks = planWeeksJSONObjects(),
              weeks.indices.contains(fromWeek),
              var days = weeks[fromWeek]["days"] as? [Any],
              days.indices.contains(fromDay),
              days.indices.contains(toDay) else { return }
        days.swapAt(fromDay, toDay)
        weeks[fromWeek]["days"] = days
        await saveWeeks(weeks)
    }

    func markBusy(date: String, reason: String) async {
        guard let userId else { return }
        notice = nil
        errorMessage = nil
        struct Row: Encodable {
            let user_id: UUID
            let date: String
            let reason: String
            let session: String
        }
        do {
            let session = plan.flatMap { PlanCalendar.day(on: date, plan: $0)?.day.label } ?? ""
            try await client.from("busy_days")
                .upsert(Row(user_id: userId, date: date, reason: String(reason.prefix(140)), session: String(session.prefix(140))))
                .execute()
            try await insertChange(type: "busy", summary: "Busy on \(date)\(reason.isEmpty ? "" : " (\(reason))")", userId: userId)
            notice = "Marked busy."
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func clearBusy(date: String) async {
        guard let userId else { return }
        do {
            try await client.from("busy_days").delete().eq("user_id", value: userId.uuidString).eq("date", value: date).execute()
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func logActivity(family: String, date: String, distance: Double?, duration: String, hr: Int?) async {
        guard let userId else { return }
        notice = nil
        errorMessage = nil
        let slug = Self.slug(for: family)
        do {
            let seconds = try Self.parseDuration(duration)
            if family == "strength" && seconds == nil {
                throw AppError.message("Enter a session time.")
            }
            if family == "swim" {
                guard let distance, distance >= 25, distance <= 20000 else {
                    throw AppError.message("Swim distance should be metres, between 25 and 20,000.")
                }
            } else if family != "strength" {
                guard let distance, distance > 0, distance < 400 else {
                    throw AppError.message("Distance should be a positive number.")
                }
            }
            if let hr, !(40...220).contains(hr) {
                throw AppError.message("Average heart rate should be between 40 and 220.")
            }
            let started = uniqueStartedAt(date)
            let title = plan.flatMap { PlanCalendar.day(on: date, plan: $0)?.day.label } ?? Self.title(for: family)
            struct Row: Encodable {
                let user_id: UUID
                let activity_type: String
                let started_at: String
                let title: String
                let distance: Double?
                let duration: String?
                let avg_hr: Int?
                let avg_pace: String?
                let raw: [String: String]
            }
            let pace = Self.pace(family: family, distance: distance, seconds: seconds)
            let row = Row(
                user_id: userId,
                activity_type: slug,
                started_at: started,
                title: title,
                distance: distance,
                duration: seconds.map(Self.formatHMS),
                avg_hr: hr,
                avg_pace: pace,
                raw: ["Source": "manual", "typeSlug": slug, "typeFamily": family]
            )
            try await client.from("activities").insert(row).execute()
            notice = "Session logged."
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func deleteActivity(_ activity: ActivityRow) async {
        guard let userId, let type = activity.activityType else { return }
        do {
            try await client.from("activities")
                .delete()
                .eq("user_id", value: userId.uuidString)
                .eq("activity_type", value: type)
                .eq("started_at", value: activity.startedAt)
                .execute()
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func saveEvent(id: String?, name: String, date: String, endDate: String, sport: String, kind: String, km: Double, location: String) async {
        guard let userId else { return }
        notice = nil
        errorMessage = nil
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            errorMessage = "Enter an event name."
            return
        }
        let multi = endDate > date
        struct Row: Encodable {
            let user_id: UUID
            let id: String
            let date: String
            let end_date: String?
            let name: String
            let km: Double
            let effort: String
            let note: String
            let location: String
            let race: Bool
            let is_public: Bool
            let sport: String
            let kind: String
        }
        let rowId = id ?? "\(date)-\(trimmed.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression))-\(Self.newId())"
        let row = Row(
            user_id: userId,
            id: rowId,
            date: date,
            end_date: multi ? endDate : nil,
            name: trimmed,
            km: km > 0 ? km : 0.1,
            effort: "easy",
            note: "",
            location: String(location.prefix(80)),
            race: false,
            is_public: false,
            sport: sport,
            kind: kind
        )
        do {
            if id == nil {
                try await client.from("events").insert(row).execute()
            } else {
                try await client.from("events").update(row).eq("user_id", value: userId.uuidString).eq("id", value: rowId).execute()
            }
            notice = "Event saved."
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func deleteEvent(_ event: EventRow) async {
        guard let userId else { return }
        do {
            try await client.from("events").delete().eq("user_id", value: userId.uuidString).eq("id", value: event.id).execute()
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func addGear(type: String, name: String, note: String, maxKm: Double?) async {
        guard let userId else { return }
        notice = nil
        errorMessage = nil
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            errorMessage = "Enter a name."
            return
        }
        struct Row: Encodable {
            let id: String
            let user_id: UUID
            let type: String
            let name: String
            let note: String
            let retired: Bool
            let shoe_kind: String?
            let max_km: Double?
            let notify_wear: Bool
        }
        do {
            try await client.from("gear").insert(Row(
                id: Self.newId(),
                user_id: userId,
                type: type,
                name: String(trimmed.prefix(80)),
                note: String(note.prefix(140)),
                retired: false,
                shoe_kind: type == "shoes" ? "daily" : nil,
                max_km: type == "shoes" ? (maxKm ?? 700) : nil,
                notify_wear: type == "shoes"
            )).execute()
            notice = "Gear added."
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func setGearRetired(_ item: GearRow, retired: Bool) async {
        guard let userId else { return }
        struct Patch: Encodable { let retired: Bool }
        do {
            try await client.from("gear").update(Patch(retired: retired)).eq("user_id", value: userId.uuidString).eq("id", value: item.id).execute()
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func sendCoachChat(_ text: String) async {
        guard let userId else { return }
        let content = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
        guard !content.isEmpty else { return }
        guard plan != nil else {
            errorMessage = "Create a plan first."
            return
        }
        coachBusy = true
        errorMessage = nil
        defer { coachBusy = false }
        struct Insert: Encodable {
            let user_id: UUID
            let role: String
            let content: String
        }
        do {
            try await client.from("coach_messages").insert(Insert(user_id: userId, role: "user", content: content)).execute()
            coachMessages = try await fetchCoachMessages(userId)
            let result = try await invokeCoach(["action": "chat"])
            try await finishCoach(result, userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func requestCoachReview() async {
        guard let userId else { return }
        coachBusy = true
        errorMessage = nil
        defer { coachBusy = false }
        do {
            let result = try await invokeCoach(["action": "start"])
            try await finishCoach(result, userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func requestProgressReport() async {
        guard let userId else { return }
        coachBusy = true
        errorMessage = nil
        defer { coachBusy = false }
        do {
            let result = try await invokeCoach(["action": "progress"])
            if let report = result.report, !report.isEmpty {
                progressReport = report
            }
            try await finishCoach(result, userId: userId)
            if progressReport == nil {
                progressReport = result.summary
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func applyAdaptation(_ change: ChangeRow) async {
        guard let userId, let details = change.details?.object else { return }
        let weekNum = Int(details["week"]?.double ?? -1)
        guard let days = details["days"]?.array, days.count == 7 else {
            errorMessage = "Adaptation is incomplete."
            return
        }
        guard var weeks = planWeeksJSONObjects(),
              let index = weeks.firstIndex(where: { Int(($0["wk"] as? NSNumber)?.intValue ?? -1) == weekNum || ($0["wk"] as? Int) == weekNum }) else {
            errorMessage = "Week not found in plan."
            return
        }
        weeks[index]["days"] = days.map(\.any)
        if let km = details["km"]?.double { weeks[index]["km"] = km }
        if let note = details["note"]?.string, !note.isEmpty {
            let existing = weeks[index]["note"] as? String ?? ""
            weeks[index]["note"] = [existing, note].filter { !$0.isEmpty }.joined(separator: " ")
        }
        await saveWeeks(weeks)
        do {
            struct Patch: Encodable { let status: String }
            try await client.from("changes").update(Patch(status: "applied")).eq("user_id", value: userId.uuidString).eq("id", value: change.id).execute()
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func dismissChange(_ change: ChangeRow) async {
        guard let userId else { return }
        struct Patch: Encodable { let status: String }
        do {
            try await client.from("changes").update(Patch(status: "dismissed")).eq("user_id", value: userId.uuidString).eq("id", value: change.id).execute()
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func importHealthWorkouts(_ workouts: [HealthWorkout]) async {
        guard let userId else { return }
        var added = 0
        for workout in workouts {
            let family = Self.family(forHealth: workout.name)
            let started = PlanCalendar.stampFormatter.string(from: workout.start)
            if activities.contains(where: { $0.startedAt.hasPrefix(String(started.prefix(16))) }) { continue }
            struct Row: Encodable {
                let user_id: UUID
                let activity_type: String
                let started_at: String
                let title: String
                let distance: Double?
                let duration: String
                let raw: [String: String]
            }
            let distance: Double?
            if family == "swim" {
                distance = workout.kilometers.map { $0 * 1000 }
            } else {
                distance = workout.kilometers
            }
            do {
                try await client.from("activities").insert(Row(
                    user_id: userId,
                    activity_type: Self.slug(for: family),
                    started_at: started,
                    title: workout.name,
                    distance: distance,
                    duration: Self.formatHMS(workout.minutes * 60),
                    raw: ["Source": "apple-health", "healthId": workout.id]
                )).execute()
                added += 1
            } catch {
                continue
            }
        }
        notice = added == 0 ? "No new Health workouts to add." : "Added \(added) Health workouts."
        await load(userId: userId)
    }

    private func persistGeneratedPlan(_ generated: [String: Any], input: [String: Any], userId: UUID) async throws {
        let keep = [
            "sport", "distance_preset", "event_name", "event_date", "start_date",
            "swim_m", "bike_km", "run_km", "weekly_km", "run_days", "include_strength",
            "run_weekdays", "strength_weekdays", "swim_weekdays", "bike_weekdays",
            "notes", "experience", "phases", "weeks", "paces", "roadmap",
        ]
        var row: [String: Any] = ["user_id": userId.uuidString, "active": true]
        for key in keep {
            if let value = generated[key] { row[key] = value }
        }
        try await client.from("plans").update(["active": false]).eq("user_id", value: userId.uuidString).eq("active", value: true).execute()
        let payload = try JSONSerialization.data(withJSONObject: row)
        try await client.from("plans").insert(JSONValue.from(try JSONSerialization.jsonObject(with: payload))).execute()

        let eventDate = generated["event_date"] as? String ?? ""
        let eventEnd = generated["event_end_date"] as? String ?? eventDate
        let sport = generated["sport"] as? String ?? "run"
        let runKm = generated["run_km"] as? Double ?? (generated["run_km"] as? NSNumber)?.doubleValue ?? 0
        let bikeKm = generated["bike_km"] as? Double ?? (generated["bike_km"] as? NSNumber)?.doubleValue
        let swimM = generated["swim_m"] as? Double ?? (generated["swim_m"] as? NSNumber)?.doubleValue
        let raceKm = runKm > 0 ? runKm : (bikeKm ?? ((swimM ?? 0) / 1000))
        struct Race: Encodable {
            let user_id: UUID
            let id: String
            let date: String
            let end_date: String?
            let name: String
            let km: Double
            let race: Bool
            let sport: String
            let kind: String
            let effort: String
            let note: String
            let is_public: Bool
            let location: String
            let swim_m: Double?
            let bike_km: Double?
        }
        let race = Race(
            user_id: userId,
            id: "race-\(eventDate)",
            date: eventDate,
            end_date: eventEnd > eventDate ? eventEnd : nil,
            name: generated["event_name"] as? String ?? "Goal",
            km: raceKm,
            race: true,
            sport: sport,
            kind: (generated["event_kind"] as? String) ?? (input["eventKind"] as? String) ?? "race",
            effort: "race",
            note: "",
            is_public: (input["isPublic"] as? Bool) ?? false,
            location: String((input["eventLocation"] as? String ?? "").prefix(80)),
            swim_m: swimM,
            bike_km: bikeKm
        )
        _ = try? await client.from("events").insert(race).execute()
    }

    private func saveWeeks(_ weeks: [[String: Any]]) async {
        guard let plan, let userId else { return }
        notice = nil
        errorMessage = nil
        do {
            let data = try JSONSerialization.data(withJSONObject: weeks)
            let value = JSONValue.from(try JSONSerialization.jsonObject(with: data))
            struct Patch: Encodable { let weeks: JSONValue }
            try await client.from("plans").update(Patch(weeks: value)).eq("id", value: plan.id.uuidString).execute()
            notice = "Plan updated."
            await load(userId: userId)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func planWeeksJSONObjects() -> [[String: Any]]? {
        planWeeks.compactMap { $0.object?.mapValues(\.any) }
    }

    private func finishCoach(_ result: FunctionStatus, userId: UUID) async throws {
        if let error = result.error { throw AppError.message(error) }
        if result.status == "applied" || result.status == nil {
            await load(userId: userId)
            notice = result.summary ?? result.reply ?? "Coach updated."
            return
        }
        guard let jobId = result.jobId else {
            await load(userId: userId)
            return
        }
        for _ in 0..<40 {
            try await Task.sleep(nanoseconds: 3_000_000_000)
            let status = try await invokeCoach(["action": "status", "jobId": jobId])
            if status.status == "applied" {
                if let report = status.report, !report.isEmpty { progressReport = report }
                await load(userId: userId)
                notice = status.summary ?? status.reply ?? "Coach updated."
                return
            }
            if status.status == "error" {
                throw AppError.message(status.error ?? "Coach review failed.")
            }
        }
        throw AppError.message("Coach is still working. Open Coach again in a minute.")
    }

    private func invokeCoach(_ body: [String: String]) async throws -> FunctionStatus {
        let result: FunctionStatus = try await client.functions.invoke(
            "coach",
            options: FunctionInvokeOptions(body: body)
        )
        if let error = result.error { throw AppError.message(error) }
        return result
    }

    private func invokeSync(function: String, body: [String: String], success: String) async {
        notice = nil
        errorMessage = nil
        do {
            let status: FunctionStatus = try await client.functions.invoke(
                function,
                options: FunctionInvokeOptions(body: body)
            )
            if let error = status.error { throw AppError.message(error) }
            notice = success
            if let userId { await load(userId: userId) }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func cancelPendingDeletion() async {
        _ = try? await client.functions.invoke(
            "account-deletion",
            options: FunctionInvokeOptions(body: ["action": "cancel_if_pending"])
        ) as FunctionStatus
    }

    private func connectionStatus(function: String) async -> ConnectionStatus {
        do {
            let status: FunctionStatus = try await client.functions.invoke(
                function,
                options: FunctionInvokeOptions(body: ["action": "status"])
            )
            return ConnectionStatus(
                connected: status.connected == true,
                lastSyncAt: status.lastSyncAt,
                lastError: status.lastError ?? status.error
            )
        } catch {
            return ConnectionStatus(connected: false, lastSyncAt: nil, lastError: error.localizedDescription)
        }
    }

    private func insertChange(type: String, summary: String, userId: UUID) async throws {
        struct Row: Encodable {
            let user_id: UUID
            let id: String
            let type: String
            let summary: String
            let status: String
        }
        try await client.from("changes").insert(Row(user_id: userId, id: Self.newId(), type: type, summary: summary, status: "pending")).execute()
    }

    private func fetchProfile(_ userId: UUID) async throws -> Profile? {
        try await withAuthRetry {
            let rows: [Profile] = try await self.client.from("profiles")
                .select("username,units,language")
                .eq("user_id", value: userId.uuidString)
                .limit(1)
                .execute()
                .value
            return rows.first
        }
    }

    private func ensureAuthenticatedSession() async throws {
        _ = try await client.auth.session
    }

    private func withAuthRetry<T>(_ work: () async throws -> T) async throws -> T {
        try await ensureAuthenticatedSession()
        do {
            return try await work()
        } catch {
            guard isAuthFailure(error) else { throw error }
            _ = try await client.auth.refreshSession()
            return try await work()
        }
    }

    private func isAuthFailure(_ error: Error) -> Bool {
        isAuthFailureMessage(error.localizedDescription)
    }

    private func isAuthFailureMessage(_ text: String?) -> Bool {
        guard let text else { return false }
        let lower = text.lowercased()
        return lower.contains("permission denied")
            || lower.contains("jwt")
            || lower.contains("not authenticated")
            || lower.contains("invalid claim")
    }

    private func friendlyProfileError(_ error: Error) -> String {
        if isAuthFailure(error) {
            return "Could not open your profile. Sign in again and retry."
        }
        return error.localizedDescription
    }

    private func fetchPlan(_ userId: UUID) async throws -> (row: PlanRow?, weeks: [JSONValue]) {
        struct RawPlan: Decodable {
            var id: UUID
            var sport: String?
            var eventName: String?
            var eventDate: String?
            var startDate: String?
            var weeklyKm: Double?
            var weeks: [JSONValue]?
            var active: Bool?
            var notes: String?
            var paces: JSONValue?
            enum CodingKeys: String, CodingKey {
                case id, sport, weeks, active, notes, paces
                case eventName = "event_name"
                case eventDate = "event_date"
                case startDate = "start_date"
                case weeklyKm = "weekly_km"
            }
        }
        let rows: [RawPlan] = try await client.from("plans")
            .select()
            .eq("user_id", value: userId.uuidString)
            .eq("active", value: true)
            .order("created_at", ascending: false)
            .limit(1)
            .execute()
            .value
        guard let raw = rows.first else { return (nil, []) }
        let weeks = raw.weeks ?? []
        let data = try JSONEncoder().encode(weeks)
        let decodedWeeks = (try? JSONDecoder().decode([PlanWeek].self, from: data)) ?? []
        let plan = PlanRow(
            id: raw.id,
            sport: raw.sport,
            eventName: raw.eventName,
            eventDate: raw.eventDate,
            startDate: raw.startDate,
            weeklyKm: raw.weeklyKm,
            weeks: decodedWeeks,
            active: raw.active,
            notes: raw.notes,
            paces: Self.paceRows(from: raw.paces)
        )
        return (plan, weeks)
    }

    private func fetchActivities(_ userId: UUID) async throws -> [ActivityRow] {
        try await client.from("activities")
            .select("activity_type,started_at,title,distance,duration,avg_hr,avg_pace")
            .eq("user_id", value: userId.uuidString)
            .order("started_at", ascending: false)
            .limit(200)
            .execute()
            .value
    }

    private func fetchEvents(_ userId: UUID) async throws -> [EventRow] {
        try await client.from("events")
            .select("id,name,date,end_date,sport,kind,km,location,race")
            .eq("user_id", value: userId.uuidString)
            .order("date")
            .execute()
            .value
    }

    private func fetchGear(_ userId: UUID) async throws -> [GearRow] {
        try await client.from("gear")
            .select("id,name,type,note,retired,max_km")
            .eq("user_id", value: userId.uuidString)
            .order("added_at")
            .execute()
            .value
    }

    private func fetchWellness(_ userId: UUID) async throws -> [WellnessDay] {
        try await client.from("wellness_days")
            .select("day,sleep_score,sleep_sec,resting_hr,battery_morning,battery_latest,stress_avg,hrv_night,hrv_low,hrv_high")
            .eq("user_id", value: userId.uuidString)
            .order("day", ascending: false)
            .limit(14)
            .execute()
            .value
    }

    private func fetchBusy(_ userId: UUID) async throws -> [BusyDay] {
        try await client.from("busy_days")
            .select("date,reason,session")
            .eq("user_id", value: userId.uuidString)
            .execute()
            .value
    }

    private func fetchCoachMessages(_ userId: UUID) async throws -> [CoachMessage] {
        try await client.from("coach_messages")
            .select("id,role,content,created_at")
            .eq("user_id", value: userId.uuidString)
            .order("created_at", ascending: true)
            .limit(100)
            .execute()
            .value
    }

    private func fetchChanges(_ userId: UUID) async throws -> [ChangeRow] {
        try await client.from("changes")
            .select("id,type,summary,status,details")
            .eq("user_id", value: userId.uuidString)
            .order("created_at", ascending: false)
            .limit(40)
            .execute()
            .value
    }

    private func uniqueStartedAt(_ date: String) -> String {
        let base: String
        if date == PlanCalendar.todayYMD() {
            base = PlanCalendar.stampFormatter.string(from: Date())
        } else {
            base = "\(date) 12:00:00"
        }
        var candidate = base
        var bump = 0
        let taken = Set(activities.map(\.startedAt))
        while taken.contains(candidate) {
            bump += 1
            if let parsed = PlanCalendar.stampFormatter.date(from: candidate),
               let next = Calendar.current.date(byAdding: .second, value: 1, to: parsed) {
                candidate = PlanCalendar.stampFormatter.string(from: next)
            } else {
                candidate = "\(date) 12:00:\(String(format: "%02d", min(bump, 59)))"
            }
        }
        return candidate
    }

    static func newId() -> String {
        String(Int(Date().timeIntervalSince1970), radix: 36) + String(UUID().uuidString.prefix(4)).lowercased()
    }

    static func slug(for family: String) -> String {
        switch family {
        case "bike": return "ride"
        case "swim": return "pool_swim"
        case "walk": return "walk"
        case "ski": return "alpine_ski"
        case "strength": return "strength"
        default: return "run"
        }
    }

    static func title(for family: String) -> String {
        switch family {
        case "bike": return "Ride"
        case "swim": return "Pool swim"
        case "walk": return "Walk"
        case "strength": return "Strength"
        default: return "Run"
        }
    }

    static func family(forHealth name: String) -> String {
        switch name {
        case "Ride": return "bike"
        case "Swim": return "swim"
        case "Walk": return "walk"
        case "Strength": return "strength"
        default: return "run"
        }
    }

    static func paceRows(from value: JSONValue?) -> [[String]] {
        guard let rows = value?.array else { return [] }
        return rows.compactMap { row in
            guard let cells = row.array else { return nil }
            let texts = cells.compactMap(\.string)
            return texts.isEmpty ? nil : texts
        }
    }

    static func parseDuration(_ raw: String) throws -> Int? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        if let minutes = Int(text), text.count <= 3 {
            guard minutes > 0, minutes < 24 * 60 else { throw AppError.message("Time should be minutes, mm:ss or hh:mm:ss.") }
            return minutes * 60
        }
        let parts = text.split(separator: ":").compactMap { Int($0) }
        if parts.count == 2 {
            guard parts[1] < 60 else { throw AppError.message("Seconds must be under 60.") }
            return parts[0] * 60 + parts[1]
        }
        if parts.count == 3 {
            guard parts[1] < 60, parts[2] < 60 else { throw AppError.message("Minutes and seconds must be under 60.") }
            return parts[0] * 3600 + parts[1] * 60 + parts[2]
        }
        throw AppError.message("Time should be minutes, mm:ss or hh:mm:ss.")
    }

    static func formatHMS(_ sec: Int) -> String {
        let h = sec / 3600
        let m = (sec % 3600) / 60
        let s = sec % 60
        if h > 0 { return String(format: "%d:%02d:%02d", h, m, s) }
        return String(format: "%d:%02d", m, s)
    }

    static func pace(family: String, distance: Double?, seconds: Int?) -> String? {
        guard let distance, let seconds, distance > 0, seconds > 0 else { return nil }
        if family == "run" || family == "walk" {
            let perKm = Double(seconds) / distance
            return String(format: "%d:%02d /km", Int(perKm) / 60, Int(perKm) % 60)
        }
        if family == "swim" {
            let per100 = Double(seconds) / (distance / 100)
            return String(format: "%d:%02d /100m", Int(per100) / 60, Int(per100) % 60)
        }
        if family == "bike" {
            return String(format: "%.1f", distance / (Double(seconds) / 3600))
        }
        return nil
    }
}

enum AppError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
}
