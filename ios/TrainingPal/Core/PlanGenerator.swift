import Foundation
import JavaScriptCore

enum PlanGenerator {
    static func generate(input: [String: Any]) throws -> [String: Any] {
        let context = try makeContext(resource: "plan-gen")
        guard let data = try? JSONSerialization.data(withJSONObject: input),
              let json = String(data: data, encoding: .utf8) else {
            throw AppError.message("Could not prepare the plan request.")
        }
        context.setObject(json, forKeyedSubscript: "planInputJSON" as NSString)
        let result = context.evaluateScript("""
        (function () {
          try {
            var plan = window.generateTrainingPlan(JSON.parse(planInputJSON));
            return JSON.stringify({ ok: true, plan: plan });
          } catch (err) {
            return JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) });
          }
        })()
        """)
        guard let text = result?.toString(),
              let payload = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
            throw AppError.message(context.exception?.toString() ?? "Plan generator did not return a plan.")
        }
        if payload["ok"] as? Bool != true {
            throw AppError.message(payload["error"] as? String ?? "Could not create the plan.")
        }
        guard let plan = payload["plan"] as? [String: Any] else {
            throw AppError.message("Plan generator returned an empty plan.")
        }
        return plan
    }

    static func makeContext(resource: String) throws -> JSContext {
        guard let url = Bundle.main.url(forResource: resource, withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            throw AppError.message("Missing \(resource).js in the app bundle.")
        }
        guard let context = JSContext() else {
            throw AppError.message("Could not start the plan engine.")
        }
        context.exceptionHandler = { _, exception in
            context.exception = exception
        }
        context.evaluateScript("var window = this; var globalThis = this;")
        context.evaluateScript(source)
        if let exception = context.exception {
            throw AppError.message(exception.toString() ?? "Could not load \(resource).js")
        }
        return context
    }
}

enum WorkoutFileExport {
    static func garminFIT(kind: String, label: String, km: Double?, hours: Double?) throws -> Data {
        let context = try PlanGenerator.makeContext(resource: "workout-export")
        var day: [String: Any] = ["kind": kind, "label": label]
        if let km { day["km"] = km }
        if let hours { day["hours"] = hours }
        let data = try JSONSerialization.data(withJSONObject: day)
        context.setObject(String(data: data, encoding: .utf8) ?? "{}", forKeyedSubscript: "planDayJSON" as NSString)
        let result = context.evaluateScript("""
        (function () {
          var day = JSON.parse(planDayJSON);
          if (!window.canExportGarminWorkout(day)) return "";
          var workout = window.buildExportWorkout(day);
          var bytes = window.encodeGarminWorkoutFit(workout);
          return Array.prototype.slice.call(bytes).join(",");
        })()
        """)
        let text = result?.toString() ?? ""
        guard !text.isEmpty else {
            throw AppError.message("This session cannot be exported as a Garmin workout.")
        }
        let bytes = text.split(separator: ",").compactMap { UInt8($0) }
        guard !bytes.isEmpty else {
            throw AppError.message("Garmin workout file was empty.")
        }
        return Data(bytes)
    }
}
