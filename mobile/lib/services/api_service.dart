import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../config/api_config.dart';

class ApiService {
  static final ApiService _instance = ApiService._internal();
  factory ApiService() => _instance;
  ApiService._internal();

  /// Called once when a signed-in request comes back 401 (token expired,
  /// revoked by a password reset, or the account was blocked). main.dart
  /// wires this to sign the user out and send them to the login screen.
  VoidCallback? onUnauthorized;

  final _storage = const FlutterSecureStorage(
    webOptions: WebOptions(dbName: 'knightmarket', publicKey: 'knightmarket_key'),
  );
  late final Dio _dio = Dio(BaseOptions(
    baseUrl: ApiConfig.apiBaseUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 15),
  ))..interceptors.add(InterceptorsWrapper(
    onRequest: (options, handler) async {
      final token = await _storage.read(key: 'token');
      if (token != null) {
        options.headers['Authorization'] = 'Bearer $token';
      }
      handler.next(options);
    },
    onError: (error, handler) async {
      try {
        final sent = error.requestOptions.headers['Authorization'];
        if (error.response?.statusCode == 401 && sent != null) {
          // Only sign out if the rejected token is still the stored one. A
          // slow request made with an old token must not wipe a new login.
          final current = await _storage.read(key: 'token');
          if (current != null && sent == 'Bearer $current') {
            await clearToken();
            onUnauthorized?.call();
          }
        }
      } catch (e) {
        debugPrint('401 handling failed: $e');
      } finally {
        handler.next(error);
      }
    },
  ));

  Future<Response> get(String path, {Map<String, dynamic>? params}) =>
      _dio.get(path, queryParameters: params);

  Future<Response> post(String path, {dynamic data}) =>
      _dio.post(path, data: data);

  Future<Response> put(String path, {dynamic data}) =>
      _dio.put(path, data: data);

  Future<Response> patch(String path, {dynamic data}) =>
      _dio.patch(path, data: data);

  Future<Response> delete(String path, {dynamic data}) => _dio.delete(path, data: data);

  Future<Response> postMultipart(String path, FormData formData) =>
      _dio.post(path, data: formData);

  Future<Response> putMultipart(String path, FormData formData) =>
      _dio.put(path, data: formData);

  Future<void> saveToken(String token) =>
      _storage.write(key: 'token', value: token);

  Future<void> clearToken() => _storage.deleteAll();

  Future<String?> getToken() => _storage.read(key: 'token');
}
