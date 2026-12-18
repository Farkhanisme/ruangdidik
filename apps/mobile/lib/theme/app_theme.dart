import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

/// Semantic design tokens from the SIMOS design system.
@immutable
class AppPalette extends ThemeExtension<AppPalette> {
  const AppPalette({
    required this.canvas,
    required this.surface,
    required this.surface2,
    required this.border,
    required this.control,
    required this.text,
    required this.textSecondary,
    required this.muted,
    required this.primary,
    required this.primaryHover,
    required this.onPrimary,
    required this.primarySoft,
    required this.primarySoftFg,
    required this.successBg,
    required this.successFg,
    required this.warningBg,
    required this.warningFg,
    required this.dangerBg,
    required this.dangerFg,
    required this.dangerSolid,
    required this.dangerHover,
    required this.onDanger,
    required this.infoBg,
    required this.infoFg,
    required this.focus,
    required this.hero,
    required this.heroFg,
    required this.heroMuted,
    required this.heroGlow1,
    required this.heroGlow2,
    required this.brandSun,
  });

  final Color canvas;
  final Color surface;
  final Color surface2;
  final Color border;
  final Color control;
  final Color text;
  final Color textSecondary;
  final Color muted;
  final Color primary;
  final Color primaryHover;
  final Color onPrimary;
  final Color primarySoft;
  final Color primarySoftFg;
  final Color successBg;
  final Color successFg;
  final Color warningBg;
  final Color warningFg;
  final Color dangerBg;
  final Color dangerFg;
  final Color dangerSolid;
  final Color dangerHover;
  final Color onDanger;
  final Color infoBg;
  final Color infoFg;
  final Color focus;
  final Color hero;
  final Color heroFg;
  final Color heroMuted;
  final Color heroGlow1;
  final Color heroGlow2;
  final Color brandSun;

  static const light = AppPalette(
    canvas: Color(0xFFF8FAFC),
    surface: Color(0xFFFFFFFF),
    surface2: Color(0xFFF1F5F9),
    border: Color(0xFFE2E8F0),
    control: Color(0xFF7C8AA0),
    text: Color(0xFF0F172A),
    textSecondary: Color(0xFF475569),
    muted: Color(0xFF64748B),
    primary: Color(0xFF047857),
    primaryHover: Color(0xFF065F46),
    onPrimary: Color(0xFFFFFFFF),
    primarySoft: Color(0xFFECFDF5),
    primarySoftFg: Color(0xFF065F46),
    successBg: Color(0xFFDCFCE7),
    successFg: Color(0xFF166534),
    warningBg: Color(0xFFFEF3C7),
    warningFg: Color(0xFF92400E),
    dangerBg: Color(0xFFFEE2E2),
    dangerFg: Color(0xFFB91C1C),
    dangerSolid: Color(0xFFB91C1C),
    dangerHover: Color(0xFF991B1B),
    onDanger: Color(0xFFFFFFFF),
    infoBg: Color(0xFFE0F2FE),
    infoFg: Color(0xFF075985),
    focus: Color(0xFF059669),
    hero: Color(0xFF064E3B),
    heroFg: Color(0xFFECFDF5),
    heroMuted: Color(0xFFA7F3D0),
    heroGlow1: Color(0x3D34D399),
    heroGlow2: Color(0x2910B981),
    brandSun: Color(0xFFFACC15),
  );

  static const dark = AppPalette(
    canvas: Color(0xFF081417),
    surface: Color(0xFF0F1C20),
    surface2: Color(0xFF16262B),
    border: Color(0xFF24363C),
    control: Color(0xFF7C9298),
    text: Color(0xFFEFF5F4),
    textSecondary: Color(0xFFCBD5E1),
    muted: Color(0xFF9DB0AD),
    primary: Color(0xFF10B981),
    primaryHover: Color(0xFF34D399),
    onPrimary: Color(0xFF04120E),
    primarySoft: Color(0x2410B981),
    primarySoftFg: Color(0xFF6EE7B7),
    successBg: Color(0xFF10301F),
    successFg: Color(0xFF86EFAC),
    warningBg: Color(0xFF35270A),
    warningFg: Color(0xFFFCD34D),
    dangerBg: Color(0xFF3B1518),
    dangerFg: Color(0xFFFCA5A5),
    dangerSolid: Color(0xFFDC2626),
    dangerHover: Color(0xFFB91C1C),
    onDanger: Color(0xFFFFFFFF),
    infoBg: Color(0xFF0C2A3F),
    infoFg: Color(0xFF7DD3FC),
    focus: Color(0xFF34D399),
    hero: Color(0xFF06110F),
    heroFg: Color(0xFFECFDF5),
    heroMuted: Color(0xFFA7F3D0),
    heroGlow1: Color(0x2E34D399),
    heroGlow2: Color(0x1F10B981),
    brandSun: Color(0xFFFACC15),
  );

  static AppPalette of(BuildContext context) {
    final theme = Theme.of(context);
    return theme.extension<AppPalette>() ??
        (theme.brightness == Brightness.dark ? dark : light);
  }

  @override
  AppPalette copyWith() => this;

  @override
  AppPalette lerp(ThemeExtension<AppPalette>? other, double t) {
    if (other is! AppPalette) return this;
    Color mix(Color a, Color b) => Color.lerp(a, b, t)!;
    return AppPalette(
      canvas: mix(canvas, other.canvas),
      surface: mix(surface, other.surface),
      surface2: mix(surface2, other.surface2),
      border: mix(border, other.border),
      control: mix(control, other.control),
      text: mix(text, other.text),
      textSecondary: mix(textSecondary, other.textSecondary),
      muted: mix(muted, other.muted),
      primary: mix(primary, other.primary),
      primaryHover: mix(primaryHover, other.primaryHover),
      onPrimary: mix(onPrimary, other.onPrimary),
      primarySoft: mix(primarySoft, other.primarySoft),
      primarySoftFg: mix(primarySoftFg, other.primarySoftFg),
      successBg: mix(successBg, other.successBg),
      successFg: mix(successFg, other.successFg),
      warningBg: mix(warningBg, other.warningBg),
      warningFg: mix(warningFg, other.warningFg),
      dangerBg: mix(dangerBg, other.dangerBg),
      dangerFg: mix(dangerFg, other.dangerFg),
      dangerSolid: mix(dangerSolid, other.dangerSolid),
      dangerHover: mix(dangerHover, other.dangerHover),
      onDanger: mix(onDanger, other.onDanger),
      infoBg: mix(infoBg, other.infoBg),
      infoFg: mix(infoFg, other.infoFg),
      focus: mix(focus, other.focus),
      hero: mix(hero, other.hero),
      heroFg: mix(heroFg, other.heroFg),
      heroMuted: mix(heroMuted, other.heroMuted),
      heroGlow1: mix(heroGlow1, other.heroGlow1),
      heroGlow2: mix(heroGlow2, other.heroGlow2),
      brandSun: mix(brandSun, other.brandSun),
    );
  }
}

class AppTheme {
  static const fontFamily = 'PlusJakartaSans';
  static const arabicFontFamily = 'NotoNaskhArabic';

  static ThemeData get light => _build(AppPalette.light, Brightness.light);
  static ThemeData get dark => _build(AppPalette.dark, Brightness.dark);

  static List<BoxShadow> cardShadow(Brightness brightness) {
    if (brightness == Brightness.dark) {
      return const [
        BoxShadow(
          color: Color(0x3D000000),
          offset: Offset(0, 1),
          blurRadius: 2,
        ),
        BoxShadow(
          color: Color(0x99000000),
          offset: Offset(0, 12),
          blurRadius: 28,
          spreadRadius: -18,
        ),
      ];
    }
    return const [
      BoxShadow(color: Color(0x0A0F172A), offset: Offset(0, 1), blurRadius: 2),
      BoxShadow(
        color: Color(0x2E0F172A),
        offset: Offset(0, 8),
        blurRadius: 24,
        spreadRadius: -16,
      ),
    ];
  }

  static ThemeData _build(AppPalette p, Brightness brightness) {
    final base = ThemeData(
      useMaterial3: true,
      brightness: brightness,
      fontFamily: fontFamily,
      fontFamilyFallback: const [arabicFontFamily, 'sans-serif'],
    );
    final scheme =
        (brightness == Brightness.light
                ? ColorScheme.light(
                    primary: p.primary,
                    onPrimary: p.onPrimary,
                    secondary: p.primary,
                    onSecondary: p.onPrimary,
                    error: p.dangerFg,
                    onError: p.onDanger,
                    surface: p.surface,
                    onSurface: p.text,
                  )
                : ColorScheme.dark(
                    primary: p.primary,
                    onPrimary: p.onPrimary,
                    secondary: p.primary,
                    onSecondary: p.onPrimary,
                    error: p.dangerFg,
                    onError: p.onDanger,
                    surface: p.surface,
                    onSurface: p.text,
                  ))
            .copyWith(
              primaryContainer: p.primarySoft,
              onPrimaryContainer: p.primarySoftFg,
              secondaryContainer: p.primarySoft,
              onSecondaryContainer: p.primarySoftFg,
              tertiary: p.warningFg,
              onTertiary: p.warningBg,
              tertiaryContainer: p.warningBg,
              onTertiaryContainer: p.warningFg,
              errorContainer: p.dangerBg,
              onErrorContainer: p.dangerFg,
              onSurfaceVariant: p.textSecondary,
              outline: p.control,
              outlineVariant: p.border,
              surfaceContainerLowest: p.surface,
              surfaceContainerLow: p.surface,
              surfaceContainer: p.surface2,
              surfaceContainerHigh: p.surface2,
              surfaceContainerHighest: p.surface2,
              inverseSurface: p.text,
              onInverseSurface: p.surface,
              inversePrimary: p.primarySoftFg,
              shadow: const Color(0xFF000000),
              scrim: const Color(0x99000000),
              surfaceTint: const Color(0x00000000),
            );

    final textBase = base.textTheme.apply(
      fontFamily: fontFamily,
      fontFamilyFallback: const [arabicFontFamily, 'sans-serif'],
      bodyColor: p.text,
      displayColor: p.text,
    );
    final textTheme = textBase.copyWith(
      headlineSmall: textBase.headlineSmall?.copyWith(
        fontSize: 22,
        height: 1.28,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.4,
      ),
      titleLarge: textBase.titleLarge?.copyWith(
        fontSize: 20,
        height: 1.3,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.3,
      ),
      titleMedium: textBase.titleMedium?.copyWith(
        fontSize: 16,
        height: 1.35,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.16,
      ),
      titleSmall: textBase.titleSmall?.copyWith(
        fontSize: 14,
        height: 1.35,
        fontWeight: FontWeight.w700,
      ),
      bodyLarge: textBase.bodyLarge?.copyWith(fontSize: 16, height: 1.5),
      bodyMedium: textBase.bodyMedium?.copyWith(fontSize: 14, height: 1.45),
      bodySmall: textBase.bodySmall?.copyWith(fontSize: 12, height: 1.45),
      labelLarge: textBase.labelLarge?.copyWith(
        fontSize: 14,
        fontWeight: FontWeight.w600,
      ),
      labelMedium: textBase.labelMedium?.copyWith(
        fontSize: 12,
        height: 1.3,
        fontWeight: FontWeight.w600,
      ),
    );

    final rounded10 = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(10),
    );
    final flatInput = OutlineInputBorder(
      borderRadius: BorderRadius.circular(10),
      borderSide: BorderSide(color: p.control),
    );

    return base.copyWith(
      extensions: [p],
      colorScheme: scheme,
      scaffoldBackgroundColor: p.canvas,
      canvasColor: p.canvas,
      textTheme: textTheme,
      appBarTheme: AppBarThemeData(
        backgroundColor: p.hero,
        foregroundColor: p.heroFg,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        iconTheme: IconThemeData(color: p.heroFg, size: 22),
        actionsIconTheme: IconThemeData(color: p.heroFg, size: 22),
        systemOverlayStyle: SystemUiOverlayStyle.light,
        titleTextStyle: textTheme.titleLarge?.copyWith(
          color: p.heroFg,
          fontSize: 17,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.25,
        ),
      ),
      cardTheme: CardThemeData(
        color: p.surface,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: p.border),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: p.primary,
          foregroundColor: p.onPrimary,
          disabledBackgroundColor: p.primary.withValues(alpha: 0.42),
          disabledForegroundColor: p.onPrimary.withValues(alpha: 0.72),
          minimumSize: const Size(64, 48),
          padding: const EdgeInsets.symmetric(horizontal: 14),
          shape: rounded10,
          textStyle: textTheme.labelLarge,
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: p.text,
          backgroundColor: p.surface,
          disabledForegroundColor: p.muted.withValues(alpha: 0.5),
          disabledBackgroundColor: p.surface,
          side: BorderSide(color: p.control),
          minimumSize: const Size(64, 48),
          padding: const EdgeInsets.symmetric(horizontal: 14),
          shape: rounded10,
          textStyle: textTheme.labelLarge,
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: p.textSecondary,
          minimumSize: const Size(64, 48),
          padding: const EdgeInsets.symmetric(horizontal: 12),
          shape: rounded10,
          textStyle: textTheme.labelLarge,
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(
          foregroundColor: p.textSecondary,
          minimumSize: const Size(48, 48),
          shape: rounded10,
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
      ),
      inputDecorationTheme: InputDecorationThemeData(
        filled: true,
        fillColor: p.surface,
        isDense: true,
        constraints: const BoxConstraints(minHeight: 48),
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 12,
          vertical: 14,
        ),
        hintStyle: TextStyle(color: p.muted, fontSize: 14),
        helperStyle: TextStyle(color: p.muted, fontSize: 12, height: 1.45),
        errorStyle: TextStyle(color: p.dangerFg, fontSize: 12, height: 1.4),
        border: flatInput,
        enabledBorder: flatInput,
        focusedBorder: flatInput.copyWith(
          borderSide: BorderSide(color: p.focus, width: 1.8),
        ),
        errorBorder: flatInput.copyWith(
          borderSide: BorderSide(color: p.dangerFg),
        ),
        focusedErrorBorder: flatInput.copyWith(
          borderSide: BorderSide(color: p.dangerFg, width: 1.8),
        ),
        disabledBorder: flatInput.copyWith(
          borderSide: BorderSide(color: p.border),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: p.surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        titleTextStyle: textTheme.titleLarge?.copyWith(
          color: p.text,
          fontSize: 18,
        ),
        contentTextStyle: textTheme.bodyMedium?.copyWith(
          color: p.textSecondary,
          height: 1.5,
        ),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: p.surface,
        modalBackgroundColor: p.surface,
        surfaceTintColor: Colors.transparent,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: p.text,
        contentTextStyle: TextStyle(
          color: p.surface,
          fontFamily: fontFamily,
          fontSize: 14,
          height: 1.4,
        ),
        behavior: SnackBarBehavior.floating,
        shape: rounded10,
      ),
      chipTheme: ChipThemeData(
        backgroundColor: p.surface2,
        selectedColor: p.primarySoft,
        disabledColor: p.surface2,
        side: BorderSide(color: p.border),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
        labelStyle: textTheme.labelMedium?.copyWith(color: p.textSecondary),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      ),
      dividerTheme: DividerThemeData(color: p.border, thickness: 1, space: 1),
      progressIndicatorTheme: ProgressIndicatorThemeData(color: p.primary),
    );
  }
}
