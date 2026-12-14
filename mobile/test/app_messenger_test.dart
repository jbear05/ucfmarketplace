import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:knightmarket/services/app_messenger.dart';

DioException _http(int status, Object? data) {
  final req = RequestOptions(path: '/x');
  return DioException(
    requestOptions: req,
    type: DioExceptionType.badResponse,
    response: Response(requestOptions: req, statusCode: status, data: data),
  );
}

void main() {
  test('uses the server message for 4xx errors', () {
    expect(describeError(_http(403, {'message': 'Not your listing'}), 'fallback'),
        'Not your listing');
  });

  test('hides server details for 5xx errors', () {
    expect(describeError(_http(500, {'message': 'MongoError: E11000'}), 'Could not save'),
        'Could not save');
  });

  test('names connection problems', () {
    final e = DioException(
      requestOptions: RequestOptions(path: '/x'),
      type: DioExceptionType.connectionError,
    );
    expect(describeError(e, 'fallback'), contains("Can't reach KnightMarket"));
  });

  test('falls back for non-network errors', () {
    expect(describeError(StateError('boom'), 'Something went wrong'), 'Something went wrong');
  });
}
