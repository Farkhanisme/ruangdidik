import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Refresh token disimpan di keystore/keychain, bukan SharedPreferences.
class SessionStore {
  static const _key = 'simos.refresh';
  final FlutterSecureStorage _storage = const FlutterSecureStorage();

  Future<String?> readRefreshToken() => _storage.read(key: _key);

  Future<void> saveRefreshToken(String token) =>
      _storage.write(key: _key, value: token);

  static const _activeKey = 'simos.activeExam';

  Future<void> clear() async {
    await _storage.delete(key: _key);
    await _storage.delete(key: _activeKey);
  }

  Future<void> saveActiveSession(String encoded) =>
      _storage.write(key: _activeKey, value: encoded);

  Future<String?> readActiveSession() => _storage.read(key: _activeKey);

  Future<void> clearActiveSession() => _storage.delete(key: _activeKey);
}
