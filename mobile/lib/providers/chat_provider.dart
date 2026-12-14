import 'package:flutter/foundation.dart';
import 'package:dio/dio.dart';
import 'package:socket_io_client/socket_io_client.dart' as IO;
import '../config/api_config.dart';
import '../models/thread.dart';
import '../models/message.dart';
import '../services/api_service.dart';
import '../services/app_messenger.dart';

class ChatProvider extends ChangeNotifier {
  final _api = ApiService();
  IO.Socket? _socket;

  List<Thread>              _threads        = [];
  Map<String, List<Message>> _messages      = {};
  final Map<String, bool>   _hasRated       = {};
  int                        _unread        = 0;
  bool                       _isLoading     = false;
  String?                    _activeThreadId;

  List<Thread> get threads   => _threads;
  int          get unread    => _unread;
  bool         get isLoading => _isLoading;

  List<Message> messagesFor(String threadId) => _messages[threadId] ?? [];
  bool hasRated(String threadId) => _hasRated[threadId] ?? false;

  Future<void> fetchThreads() async {
    _isLoading = true;
    notifyListeners();
    try {
      final res = await _api.get('/threads');
      final data = res.data['data'];
      _threads = (data['threads'] as List).map((e) => Thread.fromJson(e)).toList();
      _unread  = data['totalUnread'] ?? 0;
    } catch (e) {
      reportError(e, 'Could not load your messages');
    }
    _isLoading = false;
    notifyListeners();
  }

  Future<void> fetchUnreadCount() async {
    try {
      final res = await _api.get('/threads/unread-count');
      _unread = res.data['data']['unreadCount'] ?? 0;
      notifyListeners();
    } catch (e) {
      // Background badge refresh: log only, no snackbar.
      debugPrint('Could not refresh unread count: $e');
    }
  }

  Future<void> openThread(String threadId) async {
    try {
      final res = await _api.get('/threads/$threadId/messages');
      _messages[threadId] = (res.data['data']['messages'] as List)
          .map((e) => Message.fromJson(e))
          .toList();
      _hasRated[threadId] = res.data['data']['hasRated'] ?? false;
      // Clear unread for this thread
      final idx = _threads.indexWhere((t) => t.id == threadId);
      if (idx != -1) {
        _unread = (_unread - _threads[idx].unreadCount).clamp(0, 9999);
        _threads[idx] = _threads[idx].copyWith(unreadCount: 0);
      }
      notifyListeners();
      _socket?.emit('joinThread', threadId);
    } catch (e) {
      reportError(e, 'Could not load this conversation');
    }
  }

  void setActiveThread(String? threadId) {
    _activeThreadId = threadId;
  }

  void closeThread(String threadId) {
    _activeThreadId = null;
    _socket?.emit('leaveThread', threadId);
  }

  Future<Message?> sendMessage(String threadId, String body) async {
    try {
      final res = await _api.post('/threads/$threadId/messages', data: {'body': body});
      final msg = Message.fromJson(res.data['data']['message']);
      _messages[threadId] = [...messagesFor(threadId), msg];
      notifyListeners();
      return msg;
    } catch (e) {
      reportError(e, 'Message not sent');
      return null;
    }
  }

  /// Posts the user's phone number as a regular message in this thread only.
  /// Returns an error message, or null on success.
  Future<String?> shareContact(String threadId, String phone) async {
    final digits = phone.replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.length < 10 || digits.length > 15) {
      return 'Enter a valid phone number';
    }
    final msg = await sendMessage(threadId, '📞 My number: ${phone.trim()}');
    return msg == null ? 'Failed to share your number' : null;
  }

  Future<Thread?> createThread(String listingId, {String message = 'Hi, I am interested in your listing!'}) async {
    try {
      final res = await _api.post('/threads', data: {'listingId': listingId, 'message': message});
      final thread = Thread.fromJson(res.data['data']['thread']);
      _threads.insert(0, thread);
      notifyListeners();
      return thread;
    } catch (e) {
      return null;
    }
  }

  /// Starts (or reuses) a support conversation with an admin and sends the
  /// given message. Returns the thread id on success, or an error message.
  Future<({String? threadId, String? error})> contactAdmin(String message) async {
    try {
      final res = await _api.post('/threads/contact-admin', data: {'message': message});
      final thread = Thread.fromJson(res.data['data']['thread']);
      final idx = _threads.indexWhere((t) => t.id == thread.id);
      if (idx != -1) {
        _threads[idx] = thread;
      } else {
        _threads.insert(0, thread);
      }
      notifyListeners();
      return (threadId: thread.id, error: null);
    } on DioException catch (e) {
      final String errorMsg = e.response?.data?['message'] ?? 'Failed to send message';
      return (threadId: null, error: errorMsg);
    }
  }

  Future<String?> proposeMeetup(String threadId, {
    required String address,
    double? lat,
    double? lng,
    DateTime? scheduledAt,
  }) async {
    try {
      final res = await _api.patch('/threads/$threadId/meetup', data: {
        'address': address,
        if (lat != null) 'lat': lat,
        if (lng != null) 'lng': lng,
        if (scheduledAt != null) 'scheduledAt': scheduledAt.toIso8601String(),
      });
      final thread = Thread.fromJson(res.data['data']['thread']);
      final idx = _threads.indexWhere((t) => t.id == threadId);
      if (idx != -1) _threads[idx] = thread;
      // Refresh messages so the system message shows up
      await openThread(threadId);
      notifyListeners();
      return null;
    } on Exception catch (e) {
      return describeError(e, 'Failed to propose meetup');
    }
  }

  Future<String?> respondMeetup(String threadId, String action) async {
    try {
      final res = await _api.patch('/threads/$threadId/meetup/respond', data: {'action': action});
      final thread = Thread.fromJson(res.data['data']['thread']);
      final idx = _threads.indexWhere((t) => t.id == threadId);
      if (idx != -1) _threads[idx] = thread;
      notifyListeners();
      return null;
    } catch (e) {
      return describeError(e, 'Failed to update meetup');
    }
  }

  Future<String?> completeMeetup(String threadId) async {
    try {
      final res = await _api.patch('/threads/$threadId/meetup/complete');
      final thread = Thread.fromJson(res.data['data']['thread']);
      final idx = _threads.indexWhere((t) => t.id == threadId);
      if (idx != -1) _threads[idx] = thread;
      notifyListeners();
      return null;
    } catch (e) {
      return describeError(e, 'Failed to complete meetup');
    }
  }

  Future<String?> rateThread(String threadId, {required int score, String? feedback}) async {
    try {
      await _api.post('/threads/$threadId/rate', data: {
        'score': score,
        if (feedback != null && feedback.trim().isNotEmpty) 'feedback': feedback.trim(),
      });
      _hasRated[threadId] = true;
      notifyListeners();
      return null;
    } on DioException catch (e) {
      return e.response?.data?['message'] ?? 'Failed to submit rating';
    }
  }

  Future<void> blockThread(String threadId) async {
    try {
      await _api.patch('/threads/$threadId/block');
      final idx = _threads.indexWhere((t) => t.id == threadId);
      if (idx != -1) {
        _threads[idx] = _threads[idx].copyWith(isBlocked: !_threads[idx].isBlocked);
        notifyListeners();
      }
    } catch (e) {
      reportError(e, 'Could not update block setting');
    }
  }

  Future<void> deleteThread(String threadId) async {
    try {
      await _api.patch('/threads/$threadId/delete');
      _threads.removeWhere((t) => t.id == threadId);
      _messages.remove(threadId);
      notifyListeners();
    } catch (e) {
      reportError(e, 'Could not delete this conversation');
    }
  }

  String? _connectedUserId;
  // Bumped by disconnectSocket(). An async connect that started before a
  // logout or account switch sees a different value and gives up.
  int _socketGen = 0;

  Future<void> initSocketListeners({String? userId}) async {
    // Already connected as this exact user — nothing to do.
    if (_socket != null && _connectedUserId == userId) return;
    // Connected as a DIFFERENT user (e.g. switched accounts without
    // restarting the app) — tear down the stale connection first, or it
    // keeps delivering events from the old account's rooms forever.
    if (_socket != null) disconnectSocket();

    final gen = ++_socketGen;
    _connectedUserId = userId;
    // The server authenticates the socket with the same JWT the REST calls
    // use (handshake `auth.token`). userId is kept only for older servers.
    String? token;
    try {
      token = await _api.getToken();
    } catch (e) {
      debugPrint('Chat socket: could not read token: $e');
    }
    // A logout, account switch or another connect happened meanwhile.
    if (gen != _socketGen || _socket != null) return;
    if (token == null) {
      _connectedUserId = null;
      return;
    }
    final socket = IO.io(ApiConfig.origin, <String, dynamic>{
      'transports': ['websocket'],
      // A fresh connection per login, so a new token is actually sent
      // instead of reusing the cached manager from the previous account.
      'forceNew': true,
      'auth': {'token': token, 'userId': userId},
    });
    _socket = socket;
    socket.on('connect_error', (err) {
      debugPrint('Chat socket connect_error: $err');
      final text = err is Map ? '${err['message']}' : '$err';
      if (gen != _socketGen || !text.contains('Not authenticated')) return;
      // The server refused the handshake, and socket.io won't retry that on
      // its own. Drop this socket and try again shortly, so a brief server
      // hiccup doesn't leave live chat dead until the app restarts.
      _handleSocketAuthRejected(gen, userId);
    });
    _socket!.on('threadError', (data) {
      debugPrint('Chat threadError: $data');
    });
    _socket!.on('newMessage', (data) {
      final threadId = data['threadId'] as String;
      final msg      = Message.fromJson(data['message']);
      _messages[threadId] = [...messagesFor(threadId), msg];
      final idx = _threads.indexWhere((t) => t.id == threadId);
      if (idx != -1) {
        _threads[idx] = _threads[idx].copyWith(
          lastMessage:   msg.body,
          lastMessageAt: msg.createdAt,
        );
      }
      // Only increment unread if user is not currently reading this thread
      if (_activeThreadId != threadId) {
        _unread++;
      }
      notifyListeners();
    });
    _socket!.on('meetupUpdate', (data) {
      final threadId = data['threadId'] as String;
      final idx = _threads.indexWhere((t) => t.id == threadId);
      if (idx != -1) {
        _threads[idx] = _threads[idx].copyWith(meetup: ThreadMeetup.fromJson(data['meetup']));
        notifyListeners();
      }
    });
  }

  void _handleSocketAuthRejected(int gen, String? userId) {
    _socket?.dispose();
    _socket = null;
    _connectedUserId = null;
    // If the token really is expired or revoked, this REST call gets a 401
    // and ApiService signs the user out (which also cancels the retry).
    fetchUnreadCount();
    Future.delayed(const Duration(seconds: 15), () {
      if (gen == _socketGen && _socket == null) {
        initSocketListeners(userId: userId);
      }
    });
  }

  void disconnectSocket() {
    _socketGen++;
    _socket?.dispose();
    _socket = null;
    _connectedUserId = null;
    // Clear cached chat state — it belongs to whichever account was
    // connected before, and must not leak into the next login.
    _threads = [];
    _messages = {};
    _hasRated.clear();
    _unread = 0;
    _activeThreadId = null;
    notifyListeners();
  }
}
