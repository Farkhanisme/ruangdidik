int _hash(String value) {
  var hash = 0x811c9dc5;
  for (final code in value.codeUnits) {
    hash ^= code;
    hash = (hash * 0x01000193) & 0xffffffff;
  }
  return hash == 0 ? 1 : hash;
}

class _Rng {
  _Rng(int seed) : _state = seed;

  int _state;

  int next() {
    var value = _state;
    value ^= (value << 13) & 0xffffffff;
    value ^= value >> 17;
    value ^= (value << 5) & 0xffffffff;
    _state = value & 0xffffffff;
    return _state;
  }
}

/// Fisher-Yates deterministik: urutan sama untuk seed yang sama di perangkat
/// mana pun, tanpa perlu menyimpan hasil acak di server.
List<T> seededShuffle<T>(List<T> input, String seed) {
  final list = [...input];
  final rng = _Rng(_hash(seed));
  for (var i = list.length - 1; i > 0; i -= 1) {
    final j = rng.next() % (i + 1);
    final temp = list[i];
    list[i] = list[j];
    list[j] = temp;
  }
  return list;
}
