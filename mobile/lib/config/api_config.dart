import 'package:flutter/foundation.dart';

/// Where the app finds the KnightMarket server.
///
/// Set it at build time with one flag, used by both the REST client and the
/// chat socket:
///
///   flutter run --dart-define=API_URL=http://192.168.1.20:5000
///   flutter build appbundle --dart-define=API_URL=https://api.example.com
///
/// The value is the server's origin. A trailing `/api` or `/` is accepted and
/// stripped, so `https://api.example.com/api` works too.
///
/// Debug builds without the flag fall back to the local dev server
/// (10.0.2.2 on the Android emulator, localhost elsewhere). Release and
/// profile builds must pass an https:// URL, or the app refuses to start.
class ApiConfig {
  ApiConfig._();

  static const String _defined = String.fromEnvironment('API_URL');

  /// Server origin with no trailing slash, e.g. `https://api.example.com`.
  static final String origin = _normalize(_defined.isNotEmpty ? _defined : _debugDefault());

  /// Base URL for REST calls, e.g. `https://api.example.com/api`.
  static String get apiBaseUrl => '$origin/api';

  static String _debugDefault() {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return 'http://10.0.2.2:5000';
    }
    return 'http://localhost:5000';
  }

  static String _normalize(String url) {
    var u = url.trim();
    while (u.endsWith('/')) {
      u = u.substring(0, u.length - 1);
    }
    if (u.endsWith('/api')) u = u.substring(0, u.length - 4);
    return u;
  }

  /// Throws if a non-debug build has no API_URL or uses plain http.
  /// Called once from main() so a misconfigured release fails loudly at
  /// launch instead of sending passwords over cleartext.
  static void ensureValid() {
    if (kDebugMode) return;
    if (_defined.isEmpty) {
      throw StateError(
        'API_URL is not set. Build with --dart-define=API_URL=https://your-server',
      );
    }
    if (Uri.tryParse(origin)?.scheme.toLowerCase() != 'https') {
      throw StateError('API_URL must use https:// in release builds (got $origin)');
    }
  }
}
