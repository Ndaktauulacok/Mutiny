import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/models.dart';

class YtApi {
  static const baseUrl = String.fromEnvironment(
    'YT_BASE',
    defaultValue: 'https://mutiny-sbzj.onrender.com',
  );

  // Datang dari --dart-define masa build, bukan tertulis dalam APK.
  static const key = String.fromEnvironment('MUTINY_KEY');

  static Map<String, String> get headers =>
      key.isEmpty ? const {} : {'x-mutiny-key': key};

  static String streamUrl(String id) =>
      key.isEmpty ? '$baseUrl/stream/$id' : '$baseUrl/stream/$id?key=$key';

  Future<List<Track>> search(String query) async {
    final uri = Uri.parse('$baseUrl/search').replace(queryParameters: {'q': query});
    final res = await http
        .get(uri, headers: headers)
        .timeout(const Duration(seconds: 15));
    if (res.statusCode != 200) return const [];
    final body = jsonDecode(res.body);
    final list = body is Map ? body['results'] : null;
    if (list is! List) return const [];
    return [
      for (final r in list.whereType<Map>())
        if (_parse(Map<String, dynamic>.from(r)) case final t?) t,
    ];
  }

  static Track? _parse(Map<String, dynamic> j) {
    final id = j['id'] as String?;
    if (id == null || id.isEmpty) return null;
    final title = cleanTitle('${j['title'] ?? ''}');
    if (title.isEmpty) return null;
    final artist = (j['artist'] as String?)?.trim();
    return Track(
      id: id,
      title: title,
      artist: (artist == null || artist.isEmpty) ? 'Unknown artist' : artist,
      artworkUrl: j['artwork'] as String?,
      artworkLargeUrl: j['artworkLarge'] as String?,
      durationSec: (j['durationSec'] as num?)?.toInt(),
      source: TrackSource.youtube,
      uri: streamUrl(id),
    );
  }

  static final _noise = RegExp(
    r'\s*[\(\[](official|lyric|audio|video|mv|m/v|hd|4k|visuali[sz]er|remaster(ed)?)[^\)\]]*[\)\]]',
    caseSensitive: false,
  );

  // Buang "- Topic" di hujung nama penyanyi/channel.
  static final _topic = RegExp(r'\s*-\s*topic$', caseSensitive: false);

  static String cleanTitle(String s) {
    var out = s.replaceAll(_noise, '');
    out = out.replaceAll(_topic, '');
    return out.replaceAll(RegExp(r'\s+'), ' ').trim();
  }
}
