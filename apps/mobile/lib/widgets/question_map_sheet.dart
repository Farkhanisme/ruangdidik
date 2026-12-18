import 'package:material_ui/material_ui.dart';

import '../exams/question_map.dart';
import '../theme/app_theme.dart';
import 'app_ui.dart';

class QuestionMapSheet extends StatefulWidget {
  const QuestionMapSheet({
    super.key,
    required this.statuses,
    required this.currentIndex,
    required this.onSelected,
  });

  final List<QuestionMapStatus> statuses;
  final int currentIndex;
  final ValueChanged<int> onSelected;

  @override
  State<QuestionMapSheet> createState() => _QuestionMapSheetState();
}

class _QuestionMapSheetState extends State<QuestionMapSheet> {
  QuestionMapFilter _filter = QuestionMapFilter.all;

  ({String label, IconData icon}) _filterInfo(QuestionMapFilter filter) {
    return switch (filter) {
      QuestionMapFilter.all => (label: 'Semua', icon: Icons.grid_view_rounded),
      QuestionMapFilter.unanswered => (
        label: 'Belum',
        icon: Icons.circle_outlined,
      ),
      QuestionMapFilter.flagged => (
        label: 'Ragu',
        icon: Icons.bookmark_rounded,
      ),
      QuestionMapFilter.answered => (
        label: 'Terjawab',
        icon: Icons.check_circle_outline_rounded,
      ),
    };
  }

  String _emptyMessage() {
    return switch (_filter) {
      QuestionMapFilter.unanswered => 'Semua soal sudah dijawab.',
      QuestionMapFilter.flagged => 'Belum ada soal yang ditandai ragu-ragu.',
      QuestionMapFilter.answered => 'Belum ada soal yang dijawab.',
      QuestionMapFilter.all => 'Belum ada soal.',
    };
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final p = AppPalette.of(context);
    final answered = countQuestionMapFilter(
      widget.statuses,
      QuestionMapFilter.answered,
    );
    final visible = widget.statuses
        .where((status) => matchesQuestionMapFilter(status, _filter))
        .toList(growable: false);

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 0, 18, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text('Peta soal', style: theme.textTheme.titleLarge),
                  ),
                  AppStatusBadge(
                    icon: Icons.check_circle_outline_rounded,
                    label: '$answered/${widget.statuses.length} terjawab',
                    tone: AppStatusTone.success,
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                'Ketuk nomor untuk membuka soal.',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: p.textSecondary,
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 18),
          child: Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              for (final filter in QuestionMapFilter.values)
                Builder(
                  builder: (context) {
                    final selected = filter == _filter;
                    final info = _filterInfo(filter);
                    final count = countQuestionMapFilter(
                      widget.statuses,
                      filter,
                    );
                    return ChoiceChip(
                      key: ValueKey('question-filter-${filter.name}'),
                      selected: selected,
                      showCheckmark: false,
                      avatar: Icon(
                        info.icon,
                        size: 16,
                        color: selected ? p.primarySoftFg : p.muted,
                      ),
                      label: Text('${info.label} $count'),
                      labelStyle: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: selected ? p.primarySoftFg : p.textSecondary,
                      ),
                      side: BorderSide(color: selected ? p.primary : p.border),
                      onSelected: (_) => setState(() => _filter = filter),
                    );
                  },
                ),
            ],
          ),
        ),
        Flexible(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(18, 10, 18, 18),
            child: visible.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 24),
                    child: Column(
                      children: [
                        Icon(
                          Icons.playlist_add_check_circle_outlined,
                          size: 36,
                          color: p.muted,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          _emptyMessage(),
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: p.textSecondary,
                          ),
                        ),
                        if (_filter != QuestionMapFilter.all)
                          TextButton(
                            onPressed: () =>
                                setState(() => _filter = QuestionMapFilter.all),
                            child: const Text('Tampilkan semua'),
                          ),
                      ],
                    ),
                  )
                : Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final status in visible)
                        _QuestionMapTile(
                          status: status,
                          current: status.index == widget.currentIndex,
                          onPressed: () {
                            widget.onSelected(status.index);
                            Navigator.of(context).pop();
                          },
                        ),
                    ],
                  ),
          ),
        ),
      ],
    );
  }
}

class _QuestionMapTile extends StatelessWidget {
  const _QuestionMapTile({
    required this.status,
    required this.current,
    required this.onPressed,
  });

  final QuestionMapStatus status;
  final bool current;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final background = current
        ? p.primary
        : status.answered
        ? p.primarySoft
        : p.surface2;
    final foreground = current
        ? p.onPrimary
        : status.answered
        ? p.primarySoftFg
        : p.textSecondary;
    final border = current
        ? p.primary
        : status.answered
        ? p.primary
        : p.border;
    final statusLabels = [
      status.answered ? 'terjawab' : 'belum dijawab',
      if (status.flagged) 'ragu-ragu',
      if (current) 'sedang dibuka',
    ].join(', ');
    return Semantics(
      button: true,
      selected: current,
      label: 'Soal ${status.index + 1}, $statusLabels',
      onTap: onPressed,
      child: ExcludeSemantics(
        child: SizedBox(
          width: 48,
          height: 48,
          child: OutlinedButton(
            key: ValueKey('question-tile-${status.index}'),
            onPressed: onPressed,
            style: OutlinedButton.styleFrom(
              padding: EdgeInsets.zero,
              fixedSize: const Size(48, 48),
              backgroundColor: background,
              foregroundColor: foreground,
              side: BorderSide(color: border, width: current ? 2 : 1),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  '${status.index + 1}',
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    height: 1.1,
                    color: foreground,
                  ),
                ),
                const SizedBox(height: 1),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      status.answered
                          ? Icons.check_rounded
                          : Icons.circle_outlined,
                      size: 11,
                      color: foreground,
                    ),
                    if (status.flagged) ...[
                      const SizedBox(width: 1),
                      Icon(
                        Icons.bookmark_rounded,
                        size: 11,
                        color: current ? p.brandSun : p.warningFg,
                      ),
                    ],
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
