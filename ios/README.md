# Training Pal for iPhone

Native SwiftUI client. It uses the same Supabase project as the website. Admin stays on the website.

## Open on a Mac

1. Install Xcode 16.4 or later.
2. Fetch this branch and open `ios/TrainingPal.xcodeproj`.
3. Wait for Swift Package Manager to resolve `supabase-swift`.
4. Pick an iPhone simulator and run. Sign in with the same account as the website.

HealthKit, Workout scheduling, and a real Strava return work best on a signed device. Set your development team in the target’s Signing settings before installing on an iPhone.

This Linux environment cannot compile the Xcode project. After opening it on a Mac, fix any compiler message before treating a screen as done.

## What the app does

- Sign in, sign up, password reset, sign out
- Home, week, plan, day edit, move a session, busy days
- Create a plan with the same `plan-gen.js` generator as the website
- Log, list, and delete activities
- Events and gear
- Coach chat, plan review, pending adaptations
- Progress chart and a shareable monthly recap
- Garmin key, sync, and disconnect
- Strava connect, sync, and disconnect
- Apple Health permission, recent workouts, and import into Activities
- Send today’s session to Apple Watch, and share a Garmin `.fit` file
- Profile units and language, account deletion, privacy link

`ios/TrainingPal/Resources/plan-gen.js` and `workout-export.js` are copies of `web/plan-gen.js` and `web/workout-export.js`. Recopy them after those website files change.

## Owner steps before Strava connect works in the app

1. Publish the website so `auth.js` can bounce an iPhone Strava return to `trainingpal://connections`.
2. Deploy the `strava-sync` edge function so the signed return target `ios` is kept.
3. Publish `web/privacy.html`.

Until those are live, sign in and the other screens still work. Strava connect started on the website can still be synced from the app.

## Not in this client

- Admin and view-as
- Home-screen widgets
- Push notifications

Those need an App Group, notification certificates, or stay on the website.
