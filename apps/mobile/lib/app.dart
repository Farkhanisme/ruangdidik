import 'package:material_ui/material_ui.dart';

import 'api/api_client.dart';
import 'api/models.dart';
import 'screens/change_password_screen.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';
import 'session/session_store.dart';
import 'storage/exam_store.dart';
import 'storage/media_cache.dart';

enum _Stage { loading, login, changePassword, home }

class SimosApp extends StatefulWidget {
  const SimosApp({super.key});

  @override
  State<SimosApp> createState() => _SimosAppState();
}

class _SimosAppState extends State<SimosApp> {
  final SessionStore _store = SessionStore();
  final ExamStore _examStore = ExamStore();
  final MediaCache _mediaCache = MediaCache();
  late final ApiClient _api = ApiClient(onRefreshToken: _persistToken);
  SessionUser? _user;
  _Stage _stage = _Stage.loading;

  Future<void> _persistToken(String? token) async {
    if (token == null) {
      await _store.clear();
    } else {
      await _store.saveRefreshToken(token);
    }
  }

  @override
  void initState() {
    super.initState();
    _restore();
  }

  Future<void> _restore() async {
    final token = await _store.readRefreshToken();
    if (token == null) {
      if (mounted) setState(() => _stage = _Stage.login);
      return;
    }
    final user = await _api.restore(token);
    if (!mounted) return;
    if (user == null) {
      setState(() => _stage = _Stage.login);
      return;
    }
    _afterAuth(user);
  }

  void _afterAuth(SessionUser user) {
    setState(() {
      _user = user;
      _stage = user.mustChangePassword ? _Stage.changePassword : _Stage.home;
    });
  }

  Future<void> _logout() async {
    await _api.logout();
    if (!mounted) return;
    setState(() {
      _user = null;
      _stage = _Stage.login;
    });
  }

  @override
  Widget build(BuildContext context) {
    const seed = Color(0xFF2563EB);
    return MaterialApp(
      title: 'Ruang Didik',
      debugShowCheckedModeBanner: false,
      themeMode: ThemeMode.system,
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: seed)),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: seed,
          brightness: Brightness.dark,
        ),
      ),
      home: switch (_stage) {
        _Stage.loading => const Scaffold(
          body: Center(child: CircularProgressIndicator()),
        ),
        _Stage.login => LoginScreen(api: _api, onLoggedIn: _afterAuth),
        _Stage.changePassword => ChangePasswordScreen(
          api: _api,
          onChanged: () async {
            final user = await _api.me();
            if (mounted) _afterAuth(user);
          },
          onLogout: _logout,
        ),
        _Stage.home => HomeScreen(
          user: _user!,
          api: _api,
          store: _examStore,
          mediaCache: _mediaCache,
          sessionStore: _store,
          onLogout: _logout,
        ),
      },
    );
  }
}
