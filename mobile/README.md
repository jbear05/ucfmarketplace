# KnightMarket Mobile App

Flutter mobile app for KnightMarket — buy and sell with fellow students near campus.

## Features

- **Explore** — Browse listings with search & filters (category, condition, price)
- **Map** — OpenStreetMap pins for browsing listings by area
- **Meetup Arranging** — Pick a public spot + time on the map to exchange an item and confirm payment in person, right from the chat thread
- **Saved** — Favorited listings synced with your account
- **Real-time Chat** — Socket.IO messaging with unread badge on tab
- **List an Item** — Create listings with photo upload (up to 3 photos)
- **Authentication** — Login, register, forgot password, .edu email verification (Verified Student badge)
- **Profile** — Manage your listings and account

## Running locally

```bash
# 1. Start the backend server
cd ../server && npm run dev   # runs on http://localhost:5000

# 2. Run the app
cd mobile
flutter run
```

The server address is set at build time with `--dart-define=API_URL=...` (see
`lib/config/api_config.dart`). Both the REST client and the chat socket use it. Without the flag,
debug builds use `http://10.0.2.2:5000` on the Android emulator and `http://localhost:5000`
elsewhere. For a physical device, pass your machine's local IP:

```bash
flutter run --dart-define=API_URL=http://192.168.1.20:5000
```

Plain `http://` only works in debug builds. Release builds are HTTPS-only.

## Production

Release builds must pass an `https://` API_URL, or the app stops at launch with an error:

```bash
flutter build appbundle --release --dart-define=API_URL=https://your-api-host   # Google Play
flutter build ipa --release --dart-define=API_URL=https://your-api-host         # App Store
```

## Project Structure

```
lib/
├── main.dart
├── config/
│   ├── api_config.dart      # API_URL (server address) for REST + socket
│   ├── app_router.dart      # go_router routes
│   └── app_theme.dart       # Black & gold brand theme
├── models/                  # User, Listing, Thread, Message
├── services/
│   └── api_service.dart     # Dio + JWT interceptor + secure token storage
├── providers/                # State (AuthProvider, ListingsProvider, ChatProvider)
└── screens/
    ├── main_shell.dart (widgets/) # Bottom tab bar
    ├── auth/                 # Login, Register, Forgot Password
    ├── explore/               # Listing browse + search
    ├── map/                   # Browse map + meetup location picker
    ├── listings/              # Detail, Create, Edit, My Listings
    ├── favorites/             # Saved listings
    ├── chat/                  # Messages + meetup arranging
    └── profile/               # User profile
```

## Backend Sync

The mobile app talks to the same Node/Express + MongoDB API in `../server`:
- Same MongoDB database
- Same JWT authentication
- Same Socket.IO for real-time chat and meetup updates
- Same Cloudinary images
