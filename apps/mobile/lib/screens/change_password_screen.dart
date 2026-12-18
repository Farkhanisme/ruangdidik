import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../theme/app_theme.dart';
import '../widgets/app_text_field.dart';
import '../widgets/app_toast.dart';
import '../widgets/app_ui.dart';

class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({
    super.key,
    required this.api,
    required this.onChanged,
    this.onLogout,
    this.onBack,
  });

  final ApiClient api;
  final VoidCallback onChanged;
  final VoidCallback? onLogout;
  final VoidCallback? onBack;

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.changePassword(
        currentPassword: _current.text,
        newPassword: _next.text,
      );
      if (!mounted) return;
      AppToast.show(context, 'Password diperbarui', tone: AppToastTone.success);
      widget.onChanged();
    } on ApiException catch (error) {
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return Scaffold(
      backgroundColor: p.canvas,
      body: Column(
        children: [
          AppMasthead(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppTopBar(title: 'Ganti password', leadingBack: widget.onBack),
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 2, 18, 20),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Keamanan akun',
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                                height: 1.3,
                                color: p.heroMuted,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'Perbarui password sementara Anda.',
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 16,
                                fontWeight: FontWeight.w600,
                                letterSpacing: -0.16,
                                height: 1.35,
                                color: p.heroFg,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 12),
                      const AppLogo(size: 46, rotation: 0.052),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AppAlert(
                    tone: AppStatusTone.warning,
                    icon: Icons.lock_outline_rounded,
                    message: 'Password Anda masih sementara. Ganti dulu sebelum melanjutkan.',
                  ),
                  const SizedBox(height: 14),
                  AppSectionCard(
                    padding: const EdgeInsets.all(16),
                    child: Form(
                      key: _formKey,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          AppTextField(
                            label: 'Password saat ini',
                            controller: _current,
                            obscureText: true,
                            autofillHints: const [AutofillHints.password],
                            validator: (value) =>
                                (value == null || value.isEmpty)
                                ? 'Password saat ini wajib diisi'
                                : null,
                          ),
                          const SizedBox(height: 14),
                          AppTextField(
                            label: 'Password baru',
                            controller: _next,
                            obscureText: true,
                            helperText: 'Minimal 12 karakter.',
                            autofillHints: const [AutofillHints.newPassword],
                            validator: (value) =>
                                (value == null || value.length < 12)
                                ? 'Minimal 12 karakter'
                                : null,
                          ),
                          const SizedBox(height: 14),
                          AppTextField(
                            label: 'Ulangi password baru',
                            controller: _confirm,
                            obscureText: true,
                            autofillHints: const [AutofillHints.newPassword],
                            validator: (value) => value != _next.text
                                ? 'Ulangi dengan tepat'
                                : null,
                          ),
                          if (_error != null) ...[
                            const SizedBox(height: 14),
                            AppAlert(
                              tone: AppStatusTone.danger,
                              icon: Icons.error_outline_rounded,
                              message: _error!,
                            ),
                          ],
                          const SizedBox(height: 16),
                          SizedBox(
                            height: 48,
                            child: FilledButton(
                              onPressed: _busy ? null : _submit,
                              child: Text(_busy ? 'Menyimpan…' : 'Simpan'),
                            ),
                          ),
                          if (widget.onLogout != null) ...[
                            const SizedBox(height: 8),
                            SizedBox(
                              height: 48,
                              child: OutlinedButton(
                                onPressed: widget.onLogout,
                                child: const Text('Keluar'),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
