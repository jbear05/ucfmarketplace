import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../config/app_theme.dart';
import '../../providers/listings_provider.dart';
import '../../services/api_service.dart';
import '../../widgets/moderation.dart';

/// Lists the users the signed-in user has blocked, with an Unblock button.
class BlockedUsersScreen extends StatefulWidget {
  const BlockedUsersScreen({super.key});

  @override
  State<BlockedUsersScreen> createState() => _BlockedUsersScreenState();
}

class _BlockedUsersScreenState extends State<BlockedUsersScreen> {
  List<Map<String, dynamic>> _users = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _error = null; });
    try {
      final res = await ApiService().get('/users/me/blocked');
      if (!mounted) return;
      setState(() => _users = List<Map<String, dynamic>>.from(res.data['data']['users']));
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = 'Could not load blocked users');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _unblock(Map<String, dynamic> u) async {
    final ok = await unblockUser(context, userId: u['_id'], name: u['name'] ?? 'User');
    if (ok && mounted) {
      setState(() => _users.remove(u));
      context.read<ListingsProvider>().fetchListings(reset: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    context.watch<ThemeController>();
    return Scaffold(
      backgroundColor: AppTheme.bgDark,
      appBar: AppBar(title: const Text('Blocked users')),
      body: _loading
          ? Center(child: CircularProgressIndicator(color: AppTheme.primary))
          : _error != null
              ? Center(child: Text(_error!, style: TextStyle(color: AppTheme.textSecondary)))
              : _users.isEmpty
                  ? Center(
                      child: Text("You haven't blocked anyone",
                          style: TextStyle(color: AppTheme.textSecondary)),
                    )
                  : ListView.separated(
                      itemCount: _users.length,
                      separatorBuilder: (_, __) => Divider(height: 1, color: AppTheme.border),
                      itemBuilder: (_, i) {
                        final u = _users[i];
                        final name = (u['name'] ?? '') as String;
                        final avatar = u['avatarUrl'] as String?;
                        return ListTile(
                          leading: CircleAvatar(
                            backgroundColor: AppTheme.bgElevated,
                            backgroundImage: avatar != null ? NetworkImage(avatar) : null,
                            child: avatar == null
                                ? Text(name.isNotEmpty ? name[0].toUpperCase() : '?')
                                : null,
                          ),
                          title: Text(name, style: TextStyle(color: AppTheme.textPrimary)),
                          trailing: TextButton(
                            onPressed: () => _unblock(u),
                            child: const Text('Unblock'),
                          ),
                        );
                      },
                    ),
    );
  }
}
