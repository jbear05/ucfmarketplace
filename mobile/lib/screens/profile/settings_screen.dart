import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../config/app_theme.dart';
import '../../providers/auth_provider.dart';
import '../../providers/chat_provider.dart';
import '../../providers/listings_provider.dart';

/// Everything that's actually real today: profile fields, and the one
/// notification preference with a working delivery channel behind it
/// (price-drop email). No toggles for things that don't do anything yet —
/// see the Word doc for why the original 6-toggle version was cut down.
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late final TextEditingController _nameCtrl;
  late final TextEditingController _classYearCtrl;
  late bool _emailPriceDrop;
  bool _isSaving = false;

  @override
  void initState() {
    super.initState();
    final user = context.read<AuthProvider>().user!;
    _nameCtrl       = TextEditingController(text: user.name);
    _classYearCtrl  = TextEditingController(text: user.classYear ?? '');
    _emailPriceDrop = user.emailPriceDrop;
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _classYearCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _isSaving = true);
    final err = await context.read<AuthProvider>().updateProfile(
      name:           _nameCtrl.text.trim(),
      classYear:      _classYearCtrl.text.trim(),
      emailPriceDrop: _emailPriceDrop,
    );
    if (!mounted) return;
    setState(() => _isSaving = false);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(err ?? 'Settings saved')),
    );
  }

  Future<void> _confirmDeleteAccount() async {
    final deleted = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (_) => const _DeleteAccountDialog(),
    );
    if (deleted == true && mounted) {
      context.go('/');
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Your account has been deleted')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.bgDark,
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Text('Profile', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
          const SizedBox(height: 8),
          TextField(
            controller: _nameCtrl,
            decoration: const InputDecoration(labelText: 'Full Name'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _classYearCtrl,
            decoration: const InputDecoration(labelText: 'Class Year', hintText: 'e.g. 27'),
          ),
          const SizedBox(height: 28),
          Text('Display', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
          const SizedBox(height: 4),
          SwitchListTile(
            value: context.watch<ThemeController>().isDark,
            onChanged: (v) => context.read<ThemeController>().setDark(v),
            contentPadding: EdgeInsets.zero,
            title: Text('Dark mode', style: TextStyle(fontSize: 14, color: AppTheme.textPrimary)),
          ),
          const SizedBox(height: 28),
          Text('Notifications', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
          const SizedBox(height: 4),
          Text(
            'KnightMarket has no push notifications yet — this controls email only.',
            style: TextStyle(fontSize: 12, color: AppTheme.textLight),
          ),
          SwitchListTile(
            value: _emailPriceDrop,
            onChanged: (v) => setState(() => _emailPriceDrop = v),
            contentPadding: EdgeInsets.zero,
            title: Text('Email me about listing alerts', style: TextStyle(fontSize: 14, color: AppTheme.textPrimary)),
            subtitle: Text('Price drops on favorites, and new matches for saved searches',
                style: TextStyle(fontSize: 12, color: AppTheme.textSecondary)),
          ),
          const SizedBox(height: 28),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: ElevatedButton(
              onPressed: _isSaving ? null : _save,
              child: _isSaving
                  ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.black))
                  : const Text('Save'),
            ),
          ),
          const SizedBox(height: 36),
          Text('Account', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
          const SizedBox(height: 4),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(Icons.block_rounded, color: AppTheme.textSecondary),
            title: Text('Blocked users', style: TextStyle(fontSize: 14, color: AppTheme.textPrimary)),
            trailing: Icon(Icons.chevron_right_rounded, color: AppTheme.textLight),
            onTap: () => context.push('/settings/blocked'),
          ),
          if (!context.read<AuthProvider>().isAdmin)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.delete_forever_rounded, color: AppTheme.error),
              title: Text('Delete account', style: TextStyle(fontSize: 14, color: AppTheme.error)),
              subtitle: Text('Permanently removes your profile, listings and messages',
                  style: TextStyle(fontSize: 12, color: AppTheme.textSecondary)),
              onTap: _confirmDeleteAccount,
            ),
        ],
      ),
    );
  }
}

class _DeleteAccountDialog extends StatefulWidget {
  const _DeleteAccountDialog();

  @override
  State<_DeleteAccountDialog> createState() => _DeleteAccountDialogState();
}

class _DeleteAccountDialogState extends State<_DeleteAccountDialog> {
  final _passwordCtrl = TextEditingController();
  bool _deleting = false;
  String? _error;

  @override
  void dispose() {
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _delete() async {
    if (_passwordCtrl.text.isEmpty) {
      setState(() => _error = 'Enter your password');
      return;
    }
    setState(() { _deleting = true; _error = null; });
    final chat     = context.read<ChatProvider>();
    final listings = context.read<ListingsProvider>();
    final err = await context.read<AuthProvider>().deleteAccount(_passwordCtrl.text);
    if (!mounted) return;
    if (err == null) {
      // Same cleanup as Log Out, so nothing from the deleted account lingers
      chat.disconnectSocket();
      listings.clearAccountData();
      Navigator.pop(context, true);
    } else {
      setState(() { _deleting = false; _error = err; });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Delete your account?'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'This permanently deletes your profile, photos, listings, conversations, '
            'ratings and saved searches. It cannot be undone.',
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _passwordCtrl,
            obscureText: true,
            enabled: !_deleting,
            decoration: InputDecoration(labelText: 'Password', errorText: _error),
            onSubmitted: (_) => _delete(),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: _deleting ? null : () => Navigator.pop(context, false),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: _deleting ? null : _delete,
          style: TextButton.styleFrom(foregroundColor: AppTheme.error),
          child: _deleting
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('Delete forever'),
        ),
      ],
    );
  }
}
