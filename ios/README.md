# Training Pal for iPhone

Native SwiftUI client. It uses the same Supabase project as the website. The website stays the full product until the remaining screens land here.

## Open on a Mac

1. Install Xcode 16.4 or later.
2. Open `ios/TrainingPal.xcodeproj`.
3. Wait for Swift Package Manager to resolve `supabase-swift`.
4. Pick an iPhone simulator and run.

The first launch resolves packages from GitHub. HealthKit needs a real device or a simulator that supports Health, plus the HealthKit capability on the signing team.

## What works in this slice

- Sign in, sign up, password reset, sign out
- Home, plan, activities, events, gear
- Garmin key save and sync, Strava sync if already connected on the website
- Apple Health permission and recent workouts
- Profile units and language, account deletion request

Plan creation, coach, progress, recap, Strava connect, and Watch scheduling are still on the website or still to build. See the project plan for the rest of the parity list.

Admin stays on the website.
