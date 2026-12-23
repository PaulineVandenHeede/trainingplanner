import Foundation

enum Loc {
    static func t(_ key: String, language: String?) -> String {
        let dutch = language == "nl"
        return (dutch ? nl[key] : en[key]) ?? en[key] ?? key
    }

    private static let en: [String: String] = [
        "home": "Home",
        "plan": "Plan",
        "activities": "Activities",
        "more": "More",
        "coach": "Coach",
        "progress": "Progress",
        "events": "Events",
        "gear": "Gear",
        "connections": "Connections",
        "health": "Apple Health",
        "settings": "Settings",
        "recap": "Recap",
        "createPlan": "Create a plan",
        "today": "Today",
        "logSession": "Log session",
        "noPlan": "No active plan yet.",
    ]

    private static let nl: [String: String] = [
        "home": "Home",
        "plan": "Plan",
        "activities": "Activiteiten",
        "more": "Meer",
        "coach": "Coach",
        "progress": "Voortgang",
        "events": "Evenementen",
        "gear": "Materiaal",
        "connections": "Koppelingen",
        "health": "Apple Health",
        "settings": "Instellingen",
        "recap": "Terugblik",
        "createPlan": "Maak een plan",
        "today": "Vandaag",
        "logSession": "Sessie loggen",
        "noPlan": "Nog geen actief plan.",
    ]
}
