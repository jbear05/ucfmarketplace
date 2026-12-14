import 'package:flutter_test/flutter_test.dart';
import 'package:knightmarket/config/api_config.dart';

void main() {
  test('REST base URL is the server origin plus /api', () {
    expect(ApiConfig.apiBaseUrl, '${ApiConfig.origin}/api');
    expect(ApiConfig.origin.endsWith('/'), isFalse);
    expect(ApiConfig.origin.endsWith('/api'), isFalse);
  });

  test('debug builds accept the local dev default', () {
    expect(ApiConfig.ensureValid, returnsNormally);
  });
}
