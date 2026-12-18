import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';

enum AppToastTone { info, success, warning, danger }

class AppToast {
  static void show(
    BuildContext context,
    String message, {
    AppToastTone tone = AppToastTone.info,
  }) {
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        backgroundColor: Colors.transparent,
        elevation: 0,
        padding: EdgeInsets.zero,
        margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        shape: const RoundedRectangleBorder(),
        duration: Duration(
          seconds: tone == AppToastTone.warning || tone == AppToastTone.danger
              ? 5
              : 3,
        ),
        content: AppToastView(message: message, tone: tone),
      ),
    );
  }
}

class AppToastView extends StatelessWidget {
  const AppToastView({super.key, required this.message, required this.tone});

  final String message;
  final AppToastTone tone;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final theme = Theme.of(context);
    final (background, foreground, icon) = switch (tone) {
      AppToastTone.info => (p.infoBg, p.infoFg, Icons.info_outline_rounded),
      AppToastTone.success => (
        p.successBg,
        p.successFg,
        Icons.check_circle_rounded,
      ),
      AppToastTone.warning => (
        p.warningBg,
        p.warningFg,
        Icons.warning_amber_rounded,
      ),
      AppToastTone.danger => (
        p.dangerBg,
        p.dangerFg,
        Icons.error_outline_rounded,
      ),
    };

    return DecoratedBox(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: p.border),
        boxShadow: AppTheme.cardShadow(theme.brightness),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        child: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: background,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(icon, size: 18, color: foreground),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                message,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13.5,
                  fontWeight: FontWeight.w500,
                  height: 1.4,
                  color: p.text,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
