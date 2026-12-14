import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../config/app_theme.dart';
import '../../providers/auth_provider.dart';
import '../../services/app_messenger.dart';

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key});

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _formKey = GlobalKey<FormState>();
  final _nameController = TextEditingController();
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  bool _obscurePassword = true;
  bool _registered = false;
  bool _resendLoading = false;
  bool _agreedToRules = false;
  bool _showRulesError = false;
  late final TapGestureRecognizer _rulesLinkRecognizer;

  static final _ucfEmailRe = RegExp(r'^[^\s@]+@(knights\.)?ucf\.edu$', caseSensitive: false);

  @override
  void initState() {
    super.initState();
    _rulesLinkRecognizer = TapGestureRecognizer()
      ..onTap = () => context.push('/community-rules');
  }

  @override
  void dispose() {
    _nameController.dispose();
    _emailController.dispose();
    _passwordController.dispose();
    _rulesLinkRecognizer.dispose();
    super.dispose();
  }

  Future<void> _register() async {
    final formValid = _formKey.currentState!.validate();
    setState(() => _showRulesError = !_agreedToRules);
    if (!formValid || !_agreedToRules) return;

    final auth = context.read<AuthProvider>();
    final error = await auth.register(
      name: _nameController.text,
      email: _emailController.text,
      password: _passwordController.text,
      agreedToRules: _agreedToRules,
    );

    if (error == null && mounted) {
      setState(() => _registered = true);
    } else if (mounted && error != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(error), backgroundColor: AppTheme.error),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    context.watch<ThemeController>();
    final isLoading = context.watch<AuthProvider>().isLoading;

    if (_registered) {
      return Scaffold(
        backgroundColor: AppTheme.bgDark,
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Container(
                  width: 80,
                  height: 80,
                  decoration: BoxDecoration(
                    color: AppTheme.success.withOpacity(0.15),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(Icons.mark_email_read_rounded,
                      size: 44, color: AppTheme.success),
                ),
                const SizedBox(height: 24),
                Text('Check your email',
                    style: TextStyle(
                        fontSize: 24,
                        fontWeight: FontWeight.w700,
                        color: AppTheme.textPrimary)),
                const SizedBox(height: 12),
                Text(
                  'We sent a verification link to ${_emailController.text}. '
                  'Tap it — it will open in your browser to activate your account. '
                  'Then come back here and log in.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                      fontSize: 14, color: AppTheme.textSecondary, height: 1.5),
                ),
                const SizedBox(height: 32),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () => context.go('/login'),
                    child: const Text('Go to Login'),
                  ),
                ),
                const SizedBox(height: 16),
                TextButton(
                  onPressed: _resendLoading ? null : () async {
                    setState(() => _resendLoading = true);
                    try {
                      await context.read<AuthProvider>().resendVerification(_emailController.text);
                      if (mounted) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(content: Text('Verification email resent!')),
                        );
                      }
                    } catch (e) {
                      reportError(e, 'Could not resend the email. Try again later.');
                    } finally {
                      if (mounted) setState(() => _resendLoading = false);
                    }
                  },
                  child: Text(
                    _resendLoading ? 'Sending...' : "Didn't receive it? Resend email",
                    style: TextStyle(color: AppTheme.textSecondary, fontSize: 13),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: AppTheme.bgDark,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_rounded),
          onPressed: () => context.canPop() ? context.pop() : context.go('/'),
        ),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        color: AppTheme.primary,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: const Icon(Icons.home_rounded,
                          color: Colors.white, size: 22),
                    ),
                    const SizedBox(width: 10),
                    Text('KnightMarket',
                        style: TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.w800,
                            color: AppTheme.primary)),
                  ],
                ),
                const SizedBox(height: 32),
                Text('Create account',
                    style: TextStyle(
                        fontSize: 26,
                        fontWeight: FontWeight.w800,
                        color: AppTheme.textPrimary,
                        letterSpacing: -0.5)),
                const SizedBox(height: 6),
                Text('Join the student housing community',
                    style: TextStyle(
                        fontSize: 15, color: AppTheme.textSecondary)),
                const SizedBox(height: 32),

                TextFormField(
                  controller: _nameController,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(
                    labelText: 'Full Name',
                    prefixIcon: Icon(Icons.person_outline_rounded, size: 20),
                  ),
                  validator: (v) {
                    if (v == null || v.trim().isEmpty) return 'Name is required';
                    if (v.trim().length < 2) return 'Name too short';
                    return null;
                  },
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _emailController,
                  keyboardType: TextInputType.emailAddress,
                  autocorrect: false,
                  decoration: const InputDecoration(
                    labelText: 'Knights Email',
                    prefixIcon: Icon(Icons.email_outlined, size: 20),
                    helperText: 'Only ucf.edu and knights.ucf.edu are accepted',
                  ),
                  validator: (v) {
                    if (v == null || v.isEmpty) return 'Email is required';
                    if (!_ucfEmailRe.hasMatch(v.trim())) {
                      return 'Use a ucf.edu or knights.ucf.edu address';
                    }
                    return null;
                  },
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _passwordController,
                  obscureText: _obscurePassword,
                  decoration: InputDecoration(
                    labelText: 'Password',
                    prefixIcon: const Icon(Icons.lock_outline_rounded, size: 20),
                    helperText: 'At least 8 characters, with a number',
                    suffixIcon: IconButton(
                      icon: Icon(
                        _obscurePassword
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                        size: 20,
                        color: AppTheme.textSecondary,
                      ),
                      onPressed: () =>
                          setState(() => _obscurePassword = !_obscurePassword),
                    ),
                  ),
                  validator: (v) {
                    if (v == null || v.isEmpty) return 'Password is required';
                    if (v.length < 8) return 'Password must be at least 8 characters';
                    if (!v.contains(RegExp(r'\d'))) return 'Password must contain at least one number';
                    return null;
                  },
                ),
                const SizedBox(height: 20),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(
                      width: 24,
                      height: 24,
                      child: Checkbox(
                        value: _agreedToRules,
                        onChanged: (v) => setState(() {
                          _agreedToRules = v ?? false;
                          if (_agreedToRules) _showRulesError = false;
                        }),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: GestureDetector(
                        onTap: () => setState(() {
                          _agreedToRules = !_agreedToRules;
                          if (_agreedToRules) _showRulesError = false;
                        }),
                        child: Padding(
                          padding: const EdgeInsets.only(top: 12),
                          child: RichText(
                            text: TextSpan(
                              style: TextStyle(fontSize: 13, color: AppTheme.textSecondary, height: 1.4),
                              children: [
                                const TextSpan(text: 'I agree to the '),
                                TextSpan(
                                  text: 'Community Rules',
                                  style: TextStyle(
                                    color: AppTheme.primary,
                                    fontWeight: FontWeight.w600,
                                    decoration: TextDecoration.underline,
                                  ),
                                  recognizer: _rulesLinkRecognizer,
                                ),
                                const TextSpan(text: ' — real photos, honest condition, campus meetups.'),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                if (_showRulesError) ...[
                  const SizedBox(height: 4),
                  Padding(
                    padding: EdgeInsets.only(left: 34),
                    child: Text('You must agree to the Community Rules',
                        style: TextStyle(fontSize: 12, color: AppTheme.error)),
                  ),
                ],
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  height: 52,
                  child: ElevatedButton(
                    onPressed: isLoading ? null : _register,
                    child: isLoading
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                                color: Colors.white, strokeWidth: 2),
                          )
                        : const Text('Create Account',
                            style: TextStyle(fontSize: 16)),
                  ),
                ),
                const SizedBox(height: 24),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text('Already have an account? ',
                        style: TextStyle(color: AppTheme.textSecondary)),
                    GestureDetector(
                      onTap: () => context.pushReplacement('/login'),
                      child: Text('Log in',
                          style: TextStyle(
                              color: AppTheme.primary,
                              fontWeight: FontWeight.w600)),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
