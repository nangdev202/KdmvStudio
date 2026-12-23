/// Color filters as 4x5 matrices (rows R, G, B, A; the fifth value of a row is
/// an offset on a 0-255 scale). Both native engines and the filter thumbnails
/// use these, so a filter is defined only here.
const Map<String, ({String label, List<double> matrix})> filters = {
  'none': (
    label: 'Original',
    matrix: [
      1, 0, 0, 0, 0, //
      0, 1, 0, 0, 0, //
      0, 0, 1, 0, 0, //
      0, 0, 0, 1, 0,
    ],
  ),
  'mono': (
    label: 'Mono',
    matrix: [
      .2126, .7152, .0722, 0, 0, //
      .2126, .7152, .0722, 0, 0, //
      .2126, .7152, .0722, 0, 0, //
      0, 0, 0, 1, 0,
    ],
  ),
  'warm': (
    label: 'Warm',
    matrix: [
      1.12, 0, 0, 0, 6, //
      0, 1.02, 0, 0, 2, //
      0, 0, .86, 0, -4, //
      0, 0, 0, 1, 0,
    ],
  ),
  'cool': (
    label: 'Cool',
    matrix: [
      .88, 0, 0, 0, -4, //
      0, 1.0, 0, 0, 0, //
      0, 0, 1.14, 0, 8, //
      0, 0, 0, 1, 0,
    ],
  ),
  'vivid': (
    label: 'Vivid',
    matrix: [
      1.31, -.29, -.02, 0, 0, //
      -.09, 1.11, -.02, 0, 0, //
      -.09, -.29, 1.38, 0, 0, //
      0, 0, 0, 1, 0,
    ],
  ),
  'fade': (
    label: 'Fade',
    matrix: [
      .84, 0, 0, 0, 30, //
      0, .84, 0, 0, 30, //
      0, 0, .84, 0, 30, //
      0, 0, 0, 1, 0,
    ],
  ),
  'sepia': (
    label: 'Sepia',
    matrix: [
      .393, .769, .189, 0, 0, //
      .349, .686, .168, 0, 0, //
      .272, .534, .131, 0, 0, //
      0, 0, 0, 1, 0,
    ],
  ),
};

/// The matrix for a clip: its filter followed by its adjustments, or null when
/// the picture is unchanged.
List<double>? colorMatrix(
  String filter, {
  double brightness = 0,
  double contrast = 0,
  double saturation = 0,
  double warmth = 0,
}) {
  if (filter == 'none' &&
      brightness == 0 &&
      contrast == 0 &&
      saturation == 0 &&
      warmth == 0) {
    return null;
  }
  var m = filters[filter]!.matrix;
  final s = 1 + saturation;
  const luma = [.2126, .7152, .0722];
  m = _then(m, [
    for (var row = 0; row < 3; row++) ...[
      for (var col = 0; col < 3; col++)
        luma[col] * (1 - s) + (row == col ? s : 0),
      0,
      0,
    ],
    0, 0, 0, 1, 0, //
  ]);
  // Contrast pivots on mid grey; brightness and warmth shift.
  final k = 1 + contrast * .5;
  final shift = 127.5 * (1 - k) + brightness * 80;
  return _then(m, [
    k, 0, 0, 0, shift + warmth * 30, //
    0, k, 0, 0, shift, //
    0, 0, k, 0, shift - warmth * 30, //
    0, 0, 0, 1, 0,
  ]);
}

/// Applies matrix [a], then matrix [b].
List<double> _then(List<double> a, List<double> b) => [
  for (var row = 0; row < 4; row++)
    for (var col = 0; col < 5; col++)
      [for (var i = 0; i < 4; i++) b[row * 5 + i] * a[i * 5 + col]]
          .fold(col == 4 ? b[row * 5 + 4] : 0.0, (x, y) => x + y),
];
