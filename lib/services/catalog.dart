import '../models/models.dart';
import 'audius_api.dart';
import 'saavn_api.dart';
import 'yt_api.dart';
/// Every remote source, merged into one result list.
///
/// Audius is legal and independent; JioSaavn is the wide catalog. A dead
/// source never empties the screen, and identical songs are dropped.
class Catalog {
  final _audius = AudiusApi();
  final _saavn = SaavnApi();
  final _yt = YtApi();
 Future<List<Track>> searchTracks(String query) async {
    final lists = await Future.wait([
      _yt.search(query).then<List<Track>>((v) => v, onError: (_) => const <Track>[]),
      _saavn.searchTracks(query).then<List<Track>>((v) => v, onError: (_) => const <Track>[]),
      _audius.searchTracks(query).then<List<Track>>((v) => v, onError: (_) => const <Track>[]),
    ]);
    return _merge(lists);
  }

  Future<List<Artist>> searchArtists(String query) async {
    final lists = await Future.wait([
      _saavn.searchArtists(query).then<List<Artist>>((v) => v, onError: (_) => const []),
      _audius.searchArtists(query).then<List<Artist>>((v) => v, onError: (_) => const []),
    ]);
    final seen = <String>{};
    return [
      for (final list in lists)
        for (final a in list)
          if (seen.add(_norm(a.name))) a,
    ];
  }

  Future<List<Collection>> searchPlaylists(String query) async {
    final lists = await Future.wait([
      _saavn.searchPlaylists(query).then<List<Collection>>((v) => v, onError: (_) => const []),
      _audius.searchPlaylists(query).then<List<Collection>>((v) => v, onError: (_) => const []),
    ]);
    final seen = <String>{};
    return [
      for (final list in lists)
        for (final p in list)
          if (seen.add(_norm('${p.title}${p.subtitle}'))) p,
    ];
  }

  /// Genre browsing is Audius-led, then topped up from Saavn by name.
  Future<List<Track>> genreTracks(String genre, {int limit = 40}) async {
    final lists = await Future.wait([
      _audius.trending(genre: genre, limit: limit).then<List<Track>>((v) => v, onError: (_) => const []),
      _saavn.searchTracks(genre).then<List<Track>>((v) => v.take(20).toList(), onError: (_) => const []),
    ]);
    return _merge(lists);
  }

  Future<List<Track>> playlistTracks(String id) async =>
      id.startsWith('saavn:') ? _saavn.playlistTracks(id) : _audius.playlistTracks(id);

  /// Artist songs. Falls back to a name search so a bad id never empties
  /// the page.
  Future<List<Track>> artistTracks(Artist a, {int limit = 50}) async {
    if (a.id.startsWith('saavn:')) {
      try {
        final list = await _saavn.artistTracks(a.id, limit: limit);
        if (list.isNotEmpty) return list;
      } catch (_) {}
      try {
        return await _saavn.searchTracks(a.name);
      } catch (_) {
        return const [];
      }
    }
    try {
      final list = await _audius.artistTracks(a.id);
      if (list.isNotEmpty) return list;
    } catch (_) {}
    return const [];
  }

  static String _norm(String s) => s.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');

  /// Round-robin so no single source owns the top of the list.
  static List<Track> _merge(List<List<Track>> lists) {
    final seen = <String>{};
    final out = <Track>[];
    final longest = lists.fold<int>(0, (m, l) => l.length > m ? l.length : m);
    for (var i = 0; i < longest; i++) {
      for (final list in lists) {
        if (i >= list.length) continue;
        final t = list[i];
        if (!seen.add('${_norm(t.title)}|${_norm(t.artist)}')) continue;
        out.add(t);
      }
    }
    return out;
  }
}
