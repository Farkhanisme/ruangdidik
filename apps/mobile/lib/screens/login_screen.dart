import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../theme/app_theme.dart';
import '../widgets/app_text_field.dart';
import '../widgets/app_ui.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api, required this.onLoggedIn});

  final ApiClient api;
  final ValueChanged<SessionUser> onLoggedIn;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _school = TextEditingController();
  final _username = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _school.dispose();
    _username.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final user = await widget.api.login(
        school: _school.text.trim().toUpperCase(),
        username: _username.text.trim(),
        password: _password.text,
      );
      widget.onLoggedIn(user);
    } on ApiException catch (error) {
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final p = AppPalette.of(context);
    return Scaffold(
      backgroundColor: p.canvas,
      body: SingleChildScrollView(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppMasthead(
                  borderRadius: BorderRadius.zero,
                  showShadow: false,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 26, 20, 42),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const AppLogo(size: 52),
                            const SizedBox(width: 11),
                            Text(
                              'Ruang Didik',
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 18,
                                fontWeight: FontWeight.w700,
                                letterSpacing: -0.18,
                                color: p.heroFg,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 20),
                        Text(
                          'Masuk ke Ruang Didik',
                          style: theme.textTheme.headlineSmall?.copyWith(
                            fontSize: 24,
                            height: 1.2,
                            color: p.heroFg,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Gunakan kode sekolah dan akun yang diberikan administrator.',
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 13,
                            height: 1.5,
                            color: p.heroMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                Transform.translate(
                  offset: const Offset(0, -26),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: AppSectionCard(
                      radius: 16,
                      padding: const EdgeInsets.all(18),
                      child: Form(
                        key: _formKey,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            AppTextField(
                              label: 'Kode sekolah',
                              controller: _school,
                              hintText: 'contoh: mts-01',
                              textCapitalization: TextCapitalization.characters,
                              autofillHints: const [
                                AutofillHints.organizationName,
                              ],
                              validator: (value) =>
                                  (value == null || value.trim().isEmpty)
                                  ? 'Kode sekolah wajib diisi'
                                  : null,
                            ),
                            const SizedBox(height: 14),
                            AppTextField(
                              label: 'Username',
                              controller: _username,
                              hintText: 'nama.pengguna',
                              autofillHints: const [AutofillHints.username],
                              validator: (value) =>
                                  (value == null || value.trim().isEmpty)
                                  ? 'Username wajib diisi'
                                  : null,
                            ),
                            const SizedBox(height: 14),
                            AppTextField(
                              label: 'Password',
                              controller: _password,
                              obscureText: true,
                              autofillHints: const [AutofillHints.password],
                              validator: (value) =>
                                  (value == null || value.isEmpty)
                                  ? 'Password wajib diisi'
                                  : null,
                              onFieldSubmitted: (_) {
                                if (!_busy) _submit();
                              },
                            ),
                            if (_error != null) ...[
                              const SizedBox(height: 14),
                              AppAlert(
                                tone: AppStatusTone.danger,
                                icon: Icons.error_outline_rounded,
                                message: _error!,
                              ),
                            ],
                            const SizedBox(height: 14),
                            Text(
                              'Akun siswa diberikan oleh administrator sekolah.',
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: p.muted,
                                fontSize: 12,
                                height: 1.45,
                              ),
                            ),
                            const SizedBox(height: 14),
                            SizedBox(
                              height: 48,
                              child: FilledButton(
                                onPressed: _busy ? null : _submit,
                                child: Text(_busy ? 'Memproses…' : 'Masuk'),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
