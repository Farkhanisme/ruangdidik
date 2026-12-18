import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../session/active_session.dart';
import '../session/session_store.dart';
import '../storage/exam_store.dart';
import '../storage/media_cache.dart';
import '../exams/submission.dart';
import '../storage/local_db.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import 'change_password_screen.dart';
import 'exam_list_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({
    super.key,
    required this.user,
    required this.api,
    required this.store,
    required this.mediaCache,
    required this.sessionStore,
    required this.onLogout,
  });

  final SessionUser user;
  final ApiClient api;
  final ExamStore store;
  final MediaCache mediaCache;
  final SessionStore sessionStore;
  final VoidCallback onLogout;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  ActiveSession? _active;
  bool _submittingPending = false;

  @override
  void initState() {
    super.initState();
    _loadActive();
  }

  Future<void> _loadActive() async {
    final raw = await widget.sessionStore.readActiveSession();
    if (mounted) setState(() => _active = ActiveSession.decode(raw));
  }

  Future<void> _submitPending() async {
    final active = _active;
    if (active == null || _submittingPending) return;
    final token = active.token;
    if (token == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Buka ujian untuk melanjutkan sebelum mengirim.'),
        ),
      );
      return;
    }

    setState(() => _submittingPending = true);
    try {
      final answers = await localDb.loadAnswers(active.examId);
      final result = await widget.api.submitExam(
        examId: active.examId,
        sessionToken: token,
        answers: buildAnswersPayload(answers),
      );
      await widget.sessionStore.clearActiveSession();
      await localDb.clearExam(active.examId);
      if (!mounted) return;
      setState(() => _active = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            result.released
                ? 'Jawaban terkirim. Skor ${result.score.toStringAsFixed(2)} '
                      '(${result.correctCount}/${result.totalCount})'
                : 'Jawaban terkirim. Hasil menunggu rilis.',
          ),
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _submittingPending = false);
    }
  }

  Future<void> _openExams() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ExamListScreen(
          api: widget.api,
          store: widget.store,
          mediaCache: widget.mediaCache,
          sessionStore: widget.sessionStore,
        ),
      ),
    );
    await _loadActive();
  }

  Future<void> _openChangePassword() async {
    final navigator = Navigator.of(context);
    await navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => ChangePasswordScreen(
          api: widget.api,
          onChanged: () => navigator.pop(),
          onBack: () => navigator.pop(),
          onLogout: () {
            navigator.pop();
            widget.onLogout();
          },
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final p = AppPalette.of(context);
    final user = widget.user;
    return Scaffold(
      backgroundColor: p.canvas,
      body: Column(
        children: [
          AppMasthead(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppTopBar(
                  title: 'Ruang Didik',
                  leadingLogo: true,
                  actions: [
                    AppMastheadIconButton(
                      icon: Icons.key_rounded,
                      tooltip: 'Ganti password',
                      onPressed: _openChangePassword,
                    ),
                    AppMastheadIconButton(
                      icon: Icons.logout_rounded,
                      tooltip: 'Keluar',
                      onPressed: widget.onLogout,
                    ),
                  ],
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 8, 18, 24),
                  child: Row(
                    children: [
                      _HeroAvatar(initials: _initials(user.fullName)),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Selamat datang',
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                                height: 1.3,
                                color: p.heroMuted,
                              ),
                            ),
                            const SizedBox(height: 1),
                            Text(
                              user.fullName,
                              style: theme.textTheme.titleLarge?.copyWith(
                                fontSize: 20,
                                color: p.heroFg,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                for (final role in user.roles)
                                  _HeroChip(label: role),
                                Text(
                                  user.username,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 12,
                                    height: 1.4,
                                    color: p.heroMuted,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 12),
                      const AppLogo(size: 58, rotation: 0.07),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (_active != null) ...[
                  _buildSessionCard(theme, p, _active!),
                  const SizedBox(height: 14),
                ],
                _buildExamCard(theme, p),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSessionCard(
    ThemeData theme,
    AppPalette p,
    ActiveSession active,
  ) {
    final pending = active.pendingSubmit;
    return AppSectionCard(
      color: p.warningBg,
      borderColor: Colors.transparent,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: p.warningFg.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(
                  pending
                      ? Icons.cloud_upload_outlined
                      : Icons.schedule_rounded,
                  size: 20,
                  color: p.warningFg,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      pending
                          ? 'Jawaban belum terkirim'
                          : 'Ujian belum selesai',
                      style: theme.textTheme.titleSmall?.copyWith(
                        color: p.warningFg,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      active.title,
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: p.warningFg.withValues(alpha: 0.9),
                        fontSize: 13,
                        height: 1.5,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: AppStatusBadge(
              icon: pending ? Icons.cloud_upload_outlined : Icons.save_outlined,
              label: pending
                  ? 'Menunggu sinkronisasi'
                  : 'Tersimpan di perangkat',
              tone: AppStatusTone.inherit,
              foregroundColor: p.warningFg,
            ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: pending
                ? FilledButton.icon(
                    onPressed: _submittingPending ? null : _submitPending,
                    icon: _submittingPending
                        ? SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: p.onPrimary,
                            ),
                          )
                        : const Icon(Icons.cloud_upload_outlined, size: 18),
                    label: Text(
                      _submittingPending ? 'Mengirim…' : 'Kirim jawaban',
                    ),
                  )
                : FilledButton(
                    onPressed: _openExams,
                    child: const Row(
                      children: [
                        Icon(Icons.play_arrow_rounded, size: 18),
                        SizedBox(width: 8),
                        Text('Lanjutkan'),
                        Spacer(),
                        Icon(Icons.chevron_right_rounded, size: 18),
                      ],
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildExamCard(ThemeData theme, AppPalette p) {
    final tinted = Color.alphaBlend(
      p.primary.withValues(alpha: 0.08),
      p.surface,
    );
    return AppSectionCard(
      gradient: RadialGradient(
        center: const Alignment(1, -1),
        radius: 1.1,
        colors: [tinted, p.surface],
        stops: const [0, 0.55],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Ujian', style: theme.textTheme.titleMedium),
                    const SizedBox(height: 6),
                    Text(
                      'Lihat daftar ujian yang diikuti, unduh paketnya, dan pastikan siap offline.',
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: p.textSecondary,
                        fontSize: 13,
                        height: 1.5,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              SizedBox(
                width: 92,
                height: 92,
                child: CustomPaint(
                  painter: _ExamArtPainter(
                    primary: p.primary,
                    primarySoft: p.primarySoft,
                    surface: p.surface,
                    sun: p.brandSun,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          SizedBox(
            height: 48,
            child: FilledButton(
              onPressed: _openExams,
              child: const Row(
                children: [
                  Text('Lihat ujian'),
                  Spacer(),
                  Icon(Icons.chevron_right_rounded, size: 18),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _HeroAvatar extends StatelessWidget {
  const _HeroAvatar({required this.initials});

  final String initials;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return Container(
      width: 56,
      height: 56,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: Colors.white.withValues(alpha: 0.14),
        border: Border.all(color: Colors.white.withValues(alpha: 0.16)),
      ),
      child: Text(
        initials,
        style: TextStyle(
          fontFamily: AppTheme.fontFamily,
          fontSize: 17,
          fontWeight: FontWeight.w700,
          color: p.heroFg,
        ),
      ),
    );
  }
}

class _HeroChip extends StatelessWidget {
  const _HeroChip({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return Container(
      constraints: const BoxConstraints(minHeight: 24),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: Colors.white.withValues(alpha: 0.2)),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontFamily: AppTheme.fontFamily,
          fontSize: 11,
          fontWeight: FontWeight.w600,
          color: p.heroFg,
        ),
      ),
    );
  }
}

String _initials(String name) {
  final parts = name
      .trim()
      .split(RegExp(r'\s+'))
      .where((part) => part.isNotEmpty)
      .take(2)
      .toList();
  if (parts.isEmpty) return '?';
  return parts.map((part) => part[0].toUpperCase()).join();
}

class _ExamArtPainter extends CustomPainter {
  const _ExamArtPainter({
    required this.primary,
    required this.primarySoft,
    required this.surface,
    required this.sun,
  });

  final Color primary;
  final Color primarySoft;
  final Color surface;
  final Color sun;

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.width / 104;
    canvas.save();
    canvas.scale(scale);

    final stroke = Paint()
      ..color = primary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    final paper = RRect.fromRectAndRadius(
      const Rect.fromLTWH(13, 9, 58, 76),
      const Radius.circular(10),
    );
    canvas.drawRRect(paper, Paint()..color = primarySoft);
    canvas.drawRRect(paper, stroke);

    final lines = Paint()
      ..color = primary.withValues(alpha: 0.55)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(const Offset(27, 31), const Offset(57, 31), lines);
    canvas.drawLine(const Offset(27, 43), const Offset(49, 43), lines);
    canvas.drawLine(const Offset(27, 55), const Offset(53, 55), lines);

    canvas.drawCircle(const Offset(76, 72), 18, Paint()..color = surface);
    canvas.drawCircle(const Offset(76, 72), 18, stroke);

    final check = Paint()
      ..color = primary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.5
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(
      Path()
        ..moveTo(68, 72)
        ..lineTo(74, 78)
        ..lineTo(85, 65),
      check,
    );
    canvas.drawCircle(
      const Offset(81, 20),
      7,
      Paint()..color = sun.withValues(alpha: 0.7),
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _ExamArtPainter oldDelegate) {
    return oldDelegate.primary != primary ||
        oldDelegate.primarySoft != primarySoft ||
        oldDelegate.surface != surface ||
        oldDelegate.sun != sun;
  }
}
