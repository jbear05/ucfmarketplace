import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

/// Lets providers and services show a snackbar without a BuildContext.
/// Attached to MaterialApp.router in main.dart.
final GlobalKey<ScaffoldMessengerState> rootMessengerKey =
    GlobalKey<ScaffoldMessengerState>();

/// Shows [message] in a snackbar on whatever screen is open.
void showAppMessage(String message) {
  final messenger = rootMessengerKey.currentState;
  if (messenger == null) return;
  messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}

/// Turns any error into text a user can act on. Prefers the server's own
/// message for 4xx responses, names connection problems, and falls back to
/// [fallback] for everything else (5xx, parse errors).
String describeError(Object error, String fallback) {
  if (error is DioException) {
    switch (error.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
      case DioExceptionType.connectionError:
        return "Can't reach KnightMarket. Check your connection and try again.";
      default:
        break;
    }
    final status = error.response?.statusCode ?? 0;
    final data = error.response?.data;
    if (status >= 400 && status < 500 && data is Map && data['message'] is String) {
      return data['message'] as String;
    }
  }
  return fallback;
}

/// Logs [error] and shows a snackbar, except for 401s: those already sign
/// the user out with a "session expired" message, so a second snackbar
/// would only hide it.
void reportError(Object error, String fallback) {
  debugPrint('$fallback: $error');
  if (error is DioException && error.response?.statusCode == 401) return;
  showAppMessage(describeError(error, fallback));
}
