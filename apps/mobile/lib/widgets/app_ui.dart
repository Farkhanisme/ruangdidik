import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';

enum AppStatusTone {
  success,
  warning,
  danger,
  info,
  neutral,
  outline,
  hero,
  inherit,
}

/// Status selalu berupa ikon + label + warna, tidak bergantung warna saja.
class AppStatusBadge extends StatelessWidget {
  const AppStatusBadge({
    super.key,
    required this.icon,
    required this.label,
    this.tone = AppStatusTone.neutral,
    this.foregroundColor,
    this.labelStyle,
  });

  final IconData icon;
  final String label;
  final AppStatusTone tone;
  final Color? foregroundColor;
  final TextStyle? labelStyle;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final inheritedFg = foregroundColor ?? p.textSecondary;
    final (bg, fg, border) = switch (tone) {
      AppStatusTone.success => (p.successBg, p.successFg, Colors.transparent),
      AppStatusTone.warning => (p.warningBg, p.warningFg, Colors.transparent),
      AppStatusTone.danger => (p.dangerBg, p.dangerFg, Colors.transparent),
      AppStatusTone.info => (p.infoBg, p.infoFg, Colors.transparent),
      AppStatusTone.neutral => (p.surface2, p.textSecondary, p.border),
      AppStatusTone.outline => (Colors.transparent, p.textSecondary, p.border),
      AppStatusTone.hero => (
        Colors.white.withValues(alpha: 0.12),
        p.heroFg,
        Colors.white.withValues(alpha: 0.18),
      ),
      AppStatusTone.inherit => (
        inheritedFg.withValues(alpha: 0.09),
        inheritedFg,
        inheritedFg.withValues(alpha: 0.26),
      ),
    };
    return Container(
      constraints: const BoxConstraints(minHeight: 26),
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: fg),
          const SizedBox(width: 6),
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontFamily: AppTheme.fontFamily,
              fontSize: 12,
              height: 1.2,
              fontWeight: FontWeight.w600,
              color: fg,
              fontFeatures: const [FontFeature.tabularFigures()],
            ).merge(labelStyle),
          ),
        ],
      ),
    );
  }
}

class AppAlert extends StatelessWidget {
  const AppAlert({
    super.key,
    required this.message,
    this.icon = Icons.info_outline_rounded,
    this.tone = AppStatusTone.info,
  });

  final String message;
  final IconData icon;
  final AppStatusTone tone;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final (bg, fg) = switch (tone) {
      AppStatusTone.warning => (p.warningBg, p.warningFg),
      AppStatusTone.danger => (p.dangerBg, p.dangerFg),
      _ => (p.infoBg, p.infoFg),
    };
    return Semantics(
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: Icon(icon, size: 18, color: fg),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                message,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13,
                  height: 1.45,
                  color: fg,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class AppSectionCard extends StatelessWidget {
  const AppSectionCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.radius = 14,
    this.color,
    this.borderColor,
    this.gradient,
    this.shadow = true,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;
  final Color? color;
  final Color? borderColor;
  final Gradient? gradient;
  final bool shadow;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final p = AppPalette.of(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: gradient == null ? (color ?? p.surface) : null,
        gradient: gradient,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: borderColor ?? p.border),
        boxShadow: shadow ? AppTheme.cardShadow(theme.brightness) : null,
      ),
      child: Padding(padding: padding, child: child),
    );
  }
}

class AppLogo extends StatelessWidget {
  const AppLogo({
    super.key,
    this.size = 44,
    this.rotation = 0,
    this.shadow = true,
  });

  final double size;
  final double rotation;
  final bool shadow;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(size * 0.27);
    Widget logo = Container(
      decoration: BoxDecoration(
        borderRadius: radius,
        boxShadow: shadow
            ? const [
                BoxShadow(
                  color: Color(0x47000000),
                  offset: Offset(0, 6),
                  blurRadius: 16,
                ),
              ]
            : null,
      ),
      foregroundDecoration: BoxDecoration(
        borderRadius: radius,
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.2),
          width: 1.5,
        ),
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: Image.asset(
          'assets/images/logo-ruang-didik.png',
          width: size,
          height: size,
          fit: BoxFit.cover,
          filterQuality: FilterQuality.medium,
          excludeFromSemantics: true,
        ),
      ),
    );
    if (rotation != 0) logo = Transform.rotate(angle: rotation, child: logo);
    return logo;
  }
}

/// Masthead hijau dengan lengkungan pintu dan cahaya kuning yang dipakai bersama.
class AppMasthead extends StatelessWidget {
  const AppMasthead({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.vertical(
      bottom: Radius.circular(26),
    ),
    this.showShadow = true,
    this.topSafe = true,
  });

  final Widget child;
  final BorderRadius borderRadius;
  final bool showShadow;
  final bool topSafe;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final topInset = topSafe ? MediaQuery.paddingOf(context).top : 0.0;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
      ),
      child: Container(
        width: double.infinity,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          borderRadius: borderRadius,
          boxShadow: showShadow
              ? [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.18),
                    offset: const Offset(0, 16),
                    blurRadius: 32,
                    spreadRadius: -24,
                  ),
                ]
              : null,
        ),
        child: Stack(
          clipBehavior: Clip.hardEdge,
          children: [
            Positioned.fill(child: ColoredBox(color: p.hero)),
            Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: RadialGradient(
                    center: const Alignment(-0.72, -0.8),
                    radius: 1,
                    colors: [p.heroGlow1, p.heroGlow1.withValues(alpha: 0)],
                  ),
                ),
              ),
            ),
            Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: RadialGradient(
                    center: const Alignment(0.76, 0.84),
                    radius: 1,
                    colors: [p.heroGlow2, p.heroGlow2.withValues(alpha: 0)],
                  ),
                ),
              ),
            ),
            Positioned(
              top: -44,
              right: -52,
              width: 230,
              height: 280,
              child: _MastheadArch(color: Colors.white.withValues(alpha: 0.09)),
            ),
            Positioned(
              top: 2,
              right: -12,
              width: 160,
              height: 218,
              child: _MastheadArch(color: Colors.white.withValues(alpha: 0.12)),
            ),
            Positioned(
              top: 48,
              right: 28,
              width: 96,
              height: 152,
              child: _MastheadArch(color: Colors.white.withValues(alpha: 0.15)),
            ),
            Positioned(
              top: 58,
              right: 68,
              width: 66,
              height: 66,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: RadialGradient(
                    colors: [
                      p.brandSun.withValues(alpha: 0.42),
                      p.brandSun.withValues(alpha: 0),
                    ],
                  ),
                ),
              ),
            ),
            Padding(
              padding: EdgeInsets.only(top: topInset),
              child: child,
            ),
          ],
        ),
      ),
    );
  }
}

class _MastheadArch extends StatelessWidget {
  const _MastheadArch({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    final side = BorderSide(color: color, width: 1.5);
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: const BorderRadius.vertical(top: Radius.circular(86)),
        border: Border(top: side, left: side, right: side),
      ),
    );
  }
}

class AppTopBar extends StatelessWidget {
  const AppTopBar({
    super.key,
    required this.title,
    this.leadingBack,
    this.leadingLogo = false,
    this.actions = const [],
  });

  final String title;
  final VoidCallback? leadingBack;
  final bool leadingLogo;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final theme = Theme.of(context);
    final hasLeading = leadingBack != null || leadingLogo;
    return SizedBox(
      height: 56,
      child: Padding(
        padding: EdgeInsets.only(left: hasLeading ? 8 : 12, right: 8),
        child: Row(
          children: [
            if (leadingBack != null)
              AppMastheadIconButton(
                icon: Icons.chevron_left_rounded,
                tooltip: 'Kembali',
                onPressed: leadingBack!,
              ),
            if (leadingLogo)
              Padding(
                padding: const EdgeInsets.only(left: 4),
                child: const AppLogo(size: 28),
              ),
            if (leadingLogo) const SizedBox(width: 8),
            Expanded(
              child: Text(
                title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.titleLarge?.copyWith(
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.25,
                  color: p.heroFg,
                ),
              ),
            ),
            ...actions,
          ],
        ),
      ),
    );
  }
}

class AppMastheadIconButton extends StatelessWidget {
  const AppMastheadIconButton({
    super.key,
    this.icon,
    this.iconWidget,
    required this.tooltip,
    required this.onPressed,
  }) : assert(icon != null || iconWidget != null);

  final IconData? icon;
  final Widget? iconWidget;
  final String tooltip;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return IconButton(
      onPressed: onPressed,
      tooltip: tooltip,
      icon: iconWidget ?? Icon(icon, size: 22),
      style: IconButton.styleFrom(
        foregroundColor: p.heroFg,
        disabledForegroundColor: p.heroFg.withValues(alpha: 0.4),
        minimumSize: const Size(48, 48),
        padding: EdgeInsets.zero,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        overlayColor: Colors.white.withValues(alpha: 0.12),
      ),
    );
  }
}

class AppStateCard extends StatelessWidget {
  const AppStateCard({
    super.key,
    required this.icon,
    required this.title,
    this.description,
    this.actionLabel,
    this.onAction,
    this.danger = false,
  });

  final IconData icon;
  final String title;
  final String? description;
  final String? actionLabel;
  final VoidCallback? onAction;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final theme = Theme.of(context);
    return AppSectionCard(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 28),
      child: Column(
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: danger ? p.dangerBg : p.surface2,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Icon(icon, size: 24, color: danger ? p.dangerFg : p.muted),
          ),
          const SizedBox(height: 10),
          Text(
            title,
            textAlign: TextAlign.center,
            style: theme.textTheme.titleMedium?.copyWith(
              color: p.text,
              fontSize: 16,
            ),
          ),
          if (description != null) ...[
            const SizedBox(height: 8),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 280),
              child: Text(
                description!,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13,
                  height: 1.5,
                  color: p.textSecondary,
                ),
              ),
            ),
          ],
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 14),
            FilledButton.icon(
              onPressed: onAction,
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: Text(actionLabel!),
            ),
          ],
        ],
      ),
    );
  }
}

class AppErrorState extends StatelessWidget {
  const AppErrorState({
    super.key,
    required this.message,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return AppStateCard(
      icon: Icons.error_outline_rounded,
      title: message,
      actionLabel: 'Muat ulang',
      onAction: onRetry,
      danger: true,
    );
  }
}

class AppEmptyState extends StatelessWidget {
  const AppEmptyState({super.key, required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return AppStateCard(
      icon: Icons.inbox_outlined,
      title: 'Belum ada ujian',
      description: 'Ujian yang dijadwalkan sekolah akan muncul di sini.',
      actionLabel: 'Muat ulang',
      onAction: onRetry,
    );
  }
}

class AppLoadingState extends StatelessWidget {
  const AppLoadingState({
    super.key,
    this.label = 'Memuat…',
    this.skeletonCount = 3,
  });

  final String label;
  final int skeletonCount;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return Semantics(
      liveRegion: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.sync_rounded, size: 16, color: p.textSecondary),
              const SizedBox(width: 6),
              Text(
                label,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: p.textSecondary,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          for (var i = 0; i < skeletonCount; i++) ...[
            const _SkeletonCard(),
            if (i != skeletonCount - 1) const SizedBox(height: 12),
          ],
        ],
      ),
    );
  }
}

class _SkeletonCard extends StatelessWidget {
  const _SkeletonCard();

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    Widget bar(double height, double widthFactor) {
      return Align(
        alignment: Alignment.centerLeft,
        child: FractionallySizedBox(
          widthFactor: widthFactor,
          child: Container(
            height: height,
            decoration: BoxDecoration(
              color: p.surface2,
              borderRadius: BorderRadius.circular(999),
            ),
          ),
        ),
      );
    }

    Widget block() => Expanded(
      child: Container(
        height: 44,
        decoration: BoxDecoration(
          color: p.surface2,
          borderRadius: BorderRadius.circular(10),
        ),
      ),
    );

    return ExcludeSemantics(
      child: AppSectionCard(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            bar(16, 0.64),
            const SizedBox(height: 10),
            bar(12, 0.46),
            const SizedBox(height: 10),
            bar(12, 0.78),
            const SizedBox(height: 14),
            Row(children: [block(), const SizedBox(width: 8), block()]),
          ],
        ),
      ),
    );
  }
}
