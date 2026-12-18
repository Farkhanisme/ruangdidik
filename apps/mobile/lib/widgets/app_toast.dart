import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';

enum AppToastTone { info, success, warning, danger }

class AppToast {
  static OverlayEntry? _entry;

  static void show(
    BuildContext context,
    String message, {
    AppToastTone tone = AppToastTone.info,
  }) {
    dismiss();
    final overlay = Overlay.of(context, rootOverlay: true);
    final duration = Duration(
      seconds: tone == AppToastTone.warning || tone == AppToastTone.danger
          ? 5
          : 3,
    );
    late final OverlayEntry entry;
    entry = OverlayEntry(
      builder: (overlayContext) => _ToastOverlay(
        message: message,
        tone: tone,
        duration: duration,
        onDismissed: () {
          if (_entry == entry) _entry = null;
          if (entry.mounted) entry.remove();
        },
      ),
    );
    _entry = entry;
    overlay.insert(entry);
  }

  static void dismiss() {
    final entry = _entry;
    _entry = null;
    if (entry != null && entry.mounted) entry.remove();
  }
}

class _ToastOverlay extends StatefulWidget {
  const _ToastOverlay({
    required this.message,
    required this.tone,
    required this.duration,
    required this.onDismissed,
  });

  final String message;
  final AppToastTone tone;
  final Duration duration;
  final VoidCallback onDismissed;

  @override
  State<_ToastOverlay> createState() => _ToastOverlayState();
}

class _ToastOverlayState extends State<_ToastOverlay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  late final Animation<Offset> _slide;
  Timer? _timer;
  bool _dismissed = false;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 180),
    );
    _slide = Tween<Offset>(begin: const Offset(0, -0.35), end: Offset.zero)
        .animate(
          CurvedAnimation(
            parent: _controller,
            curve: Curves.easeOutCubic,
            reverseCurve: Curves.easeInCubic,
          ),
        );
    _controller.addStatusListener((status) {
      if (status == AnimationStatus.dismissed && !_dismissed) {
        _dismissed = true;
        widget.onDismissed();
      }
    });
    _controller.forward();
    _timer = Timer(widget.duration, () {
      if (mounted) _controller.reverse();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Positioned(
      top: 0,
      left: 0,
      right: 0,
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: IgnorePointer(
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 480),
                child: SlideTransition(
                  position: _slide,
                  child: FadeTransition(
                    opacity: _controller,
                    child: Semantics(
                      container: true,
                      liveRegion: true,
                      child: AppToastView(
                        message: widget.message,
                        tone: widget.tone,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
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
