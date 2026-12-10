import 'dart:convert';

import 'package:crypto/crypto.dart';

/// SHA-256 atas teks mentah paket; dicocokkan dengan `contentChecksum` server.
bool verifyPackageChecksum(String raw, String expectedChecksum) {
  final actual = sha256.convert(utf8.encode(raw)).toString();
  return actual == expectedChecksum;
}

String sha256Hex(String raw) => sha256.convert(utf8.encode(raw)).toString();
