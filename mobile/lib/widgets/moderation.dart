import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import '../config/app_theme.dart';
import '../services/api_service.dart';

/// Report + block helpers shared by the listing, seller profile and chat
/// screens. Required for App Store / Play user-generated content rules.

const List<String> kReportReasons = [
  'Scam or fraud',
  'Prohibited item',
  'Offensive or inappropriate',
  'Harassment',
  'Spam',
  'Not a UCF student',
  'Other',
];

String _errorText(Object e, String fallback) {
  if (e is DioException) {
    final msg = e.response?.data is Map ? e.response?.data['message'] : null;
    if (msg is String && msg.isNotEmpty) return msg;
  }
  return fallback;
}

void _snack(BuildContext context, String text) {
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
}

/// Opens a bottom sheet to report a listing (`targetType: 'listing'`) or a
/// user (`targetType: 'user'`).
Future<void> showReportSheet(
  BuildContext context, {
  required String targetType,
  required String targetId,
}) async {
  final message = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    backgroundColor: AppTheme.bgCard,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
    ),
    builder: (_) => _ReportSheet(targetType: targetType, targetId: targetId),
  );
  if (message != null && context.mounted) _snack(context, message);
}

class _ReportSheet extends StatefulWidget {
  final String targetType;
  final String targetId;
  const _ReportSheet({required this.targetType, required this.targetId});

  @override
  State<_ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends State<_ReportSheet> {
  final _detailsCtrl = TextEditingController();
  String? _reason;
  bool _sending = false;
  String? _error;

  @override
  void dispose() {
    _detailsCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_reason == null) {
      setState(() => _error = 'Choose a reason');
      return;
    }
    setState(() { _sending = true; _error = null; });
    try {
      final res = await ApiService().post('/reports', data: {
        'targetType': widget.targetType,
        'targetId':   widget.targetId,
        'reason':     _reason,
        'details':    _detailsCtrl.text.trim(),
      });
      if (mounted) Navigator.pop(context, res.data['message'] as String? ?? 'Report sent');
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = _errorText(e, 'Could not send the report. Try again.');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final what = widget.targetType == 'listing' ? 'listing' : 'user';
    return Padding(
      padding: EdgeInsets.only(
        left: 20, right: 20, top: 20,
        bottom: MediaQuery.of(context).viewInsets.bottom + 20,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Report this $what',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
            const SizedBox(height: 4),
            Text('Reports are private. Our team reviews every one.',
                style: TextStyle(fontSize: 13, color: AppTheme.textSecondary)),
            const SizedBox(height: 12),
            RadioGroup<String>(
              groupValue: _reason,
              onChanged: (v) => setState(() => _reason = v),
              child: Column(
                children: [
                  for (final r in kReportReasons)
                    RadioListTile<String>(
                      value: r,
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      activeColor: AppTheme.primary,
                      title: Text(r, style: TextStyle(fontSize: 14, color: AppTheme.textPrimary)),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _detailsCtrl,
              maxLength: 1000,
              maxLines: 3,
              decoration: const InputDecoration(
                labelText: 'Details (optional)',
                hintText: 'Anything that helps us understand what happened',
              ),
            ),
            if (_error != null) ...[
              Text(_error!, style: TextStyle(fontSize: 13, color: AppTheme.error)),
              const SizedBox(height: 8),
            ],
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(
                onPressed: _sending ? null : _submit,
                child: _sending
                    ? const SizedBox(width: 20, height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.black))
                    : const Text('Send report'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Asks for confirmation, then blocks the user. Returns true if blocked.
Future<bool> confirmBlockUser(BuildContext context, {required String userId, required String name}) async {
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text('Block $name?'),
      content: const Text(
        "Their listings won't show up when you browse or on the map, and neither of you "
        'can message the other. You can unblock them later in Settings.',
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
        TextButton(
          onPressed: () => Navigator.pop(ctx, true),
          style: TextButton.styleFrom(foregroundColor: AppTheme.error),
          child: const Text('Block'),
        ),
      ],
    ),
  );
  if (confirmed != true || !context.mounted) return false;

  try {
    await ApiService().post('/users/$userId/block');
    if (context.mounted) _snack(context, '$name is blocked');
    return true;
  } catch (e) {
    if (context.mounted) _snack(context, _errorText(e, 'Could not block this user'));
    return false;
  }
}

/// Unblocks the user. Returns true on success.
Future<bool> unblockUser(BuildContext context, {required String userId, required String name}) async {
  try {
    await ApiService().delete('/users/$userId/block');
    if (context.mounted) _snack(context, '$name is unblocked');
    return true;
  } catch (e) {
    if (context.mounted) _snack(context, _errorText(e, 'Could not unblock this user'));
    return false;
  }
}
