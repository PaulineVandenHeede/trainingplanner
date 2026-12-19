import Foundation
import Supabase

@MainActor
@Observable
final class TrainingStore {
    var profile: Profile?
    var plan: PlanRow?
    var activities: [ActivityRow] = []
    var events: [EventRow] = []
    var gear: [GearRow] = []
    var wellness: [WellnessDay] = []
    var garmin = ConnectionStatus()
    var strava = ConnectionStatus()
    var isLoading = false
    var errorMessage: String?
    var notice: String?

    private let client: SupabaseClient

    init(client: SupabaseClient) {
        self.client = client
    }

    func reset() {
        profile = nil
        plan = nil
        activities = []
        events = []
        gear = []
        wellness = []
        garmin = ConnectionStatus()
        strava = ConnectionStatus()
        errorMessage = nil
        notice = nil
    }

    func load(userId: UUID) async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            async let profileLoad: Profile? = fetchProfile(userId)
            async let planLoad: PlanRow? = fetchPlan(userId)
            async let activityLoad: [ActivityRow] = fetchActivities(userId)
            async let eventLoad: [EventRow] = fetchEvents(userId)
            async let gearLoad: [GearRow] = fetchGear(userId)
            async let wellnessLoad: [WellnessDay] = fetchWellness(userId)
            profile = try await profileLoad
            plan = try await planLoad
            activities = try await activityLoad
            events = try await eventLoad
            gear = try await gearLoad
            wellness = try await wellnessLoad
            await refreshConnections()
            await cancelPendingDeletion()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func todaySession() -> PlanDay? {
        guard let plan else { return nil }
        return PlanCalendar.day(on: PlanCalendar.todayYMD(), plan: plan)?.day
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
            try await client.from("profiles")
                .upsert(Patch(user_id: userId, username: username, units: units, language: language))
                .execute()
            profile = Profile(username: username, units: units, language: language)
            notice = "Profile saved."
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func refreshConnections() async {
        garmin = await connectionStatus(function: "garmin-sync")
        strava = await connectionStatus(function: "strava-sync")
    }

    func syncGarmin() async {
        notice = nil
        errorMessage = nil
        do {
            let status: FunctionStatus = try await client.functions.invoke(
                "garmin-sync",
                options: FunctionInvokeOptions(body: ["action": "sync", "today": PlanCalendar.todayYMD()])
            )
            if let error = status.error { throw AppError.message(error) }
            notice = "Garmin sync finished."
            await refreshConnections()
        } catch {
            errorMessage = error.localizedDescription
        }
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

    func syncStrava() async {
        notice = nil
        errorMessage = nil
        do {
            let status: FunctionStatus = try await client.functions.invoke(
                "strava-sync",
                options: FunctionInvokeOptions(body: ["action": "sync"])
            )
            if let error = status.error { throw AppError.message(error) }
            notice = "Strava sync finished."
            await refreshConnections()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func requestAccountDeletion() async {
        notice = nil
        errorMessage = nil
        do {
            let status: FunctionStatus = try await client.functions.invoke(
                "account-deletion",
                options: FunctionInvokeOptions(body: ["action": "request"])
            )
            if let error = status.error { throw AppError.message(error) }
            notice = "Account deletion scheduled. Sign in within 30 days to cancel."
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

    private func fetchProfile(_ userId: UUID) async throws -> Profile? {
        let rows: [Profile] = try await client.from("profiles")
            .select("username,units,language")
            .eq("user_id", value: userId.uuidString)
            .limit(1)
            .execute()
            .value
        return rows.first
    }

    private func fetchPlan(_ userId: UUID) async throws -> PlanRow? {
        let rows: [PlanRow] = try await client.from("plans")
            .select()
            .eq("user_id", value: userId.uuidString)
            .eq("active", value: true)
            .order("created_at", ascending: false)
            .limit(1)
            .execute()
            .value
        return rows.first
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
            .select("id,name,date,end_date,sport,kind")
            .eq("user_id", value: userId.uuidString)
            .order("date")
            .execute()
            .value
    }

    private func fetchGear(_ userId: UUID) async throws -> [GearRow] {
        try await client.from("gear")
            .select("id,name,type,brand")
            .eq("user_id", value: userId.uuidString)
            .order("added_at")
            .execute()
            .value
    }

    private func fetchWellness(_ userId: UUID) async throws -> [WellnessDay] {
        try await client.from("wellness_days")
            .select("day,sleep_score,resting_hr,battery_morning")
            .eq("user_id", value: userId.uuidString)
            .order("day", ascending: false)
            .limit(14)
            .execute()
            .value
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
